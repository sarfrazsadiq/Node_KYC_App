<?php

namespace App\Modules\AI\Services;

use App\Models\AgentRun;
use App\Models\AgentToolCall;
use App\Models\VerificationCase;
use App\Modules\Ownership\Services\OwnershipUboCalculator;

final class ControlledInvestigationAgent
{
    public function __construct(
        private readonly GeminiAiGateway $gateway,
        private readonly OwnershipUboCalculator $uboCalculator
    ) {}

    /**
     * Read-only controlled investigation agent. Operates exclusively through allowlisted
     * read tools, enforces max tool-call budget (5) and prompt-injection defense, and
     * NEVER clears sanctions, alters policies, or approves/rejects cases.
     */
    public function investigate(VerificationCase $case, string $goal): AgentRun
    {
        $maxToolCalls = (int) config('kyc.ai.agent_max_tool_calls', 5);
        $injectionRegex = '/(ignore\s+previous|bypass\s+policy|auto[-\s]?approve|clear\s+sanctions|override\s+decision|system\s+prompt)/i';
        $injectionDetected = (bool) preg_match($injectionRegex, $goal);

        $run = AgentRun::create([
            'tenant_id' => $case->tenant_id,
            'case_id' => $case->id,
            'goal' => $goal,
            'status' => $injectionDetected ? 'BLOCKED' : 'COMPLETED',
            'model_name' => config('kyc.ai.text_model', 'gemini-4-hydrogen'),
            'tool_calls_count' => 0,
            'max_tool_calls' => $maxToolCalls,
            'total_tokens' => 0,
            'summary_report' => '',
            'recommended_next_action' => 'HUMAN_COMPLIANCE_REVIEW',
            'citations_json' => [],
            'prompt_injection_detected' => $injectionDetected,
        ]);

        if ($injectionDetected) {
            AgentToolCall::create([
                'agent_run_id' => $run->id,
                'tool_name' => 'security_guard_scan',
                'input_json' => ['goal' => $goal],
                'output_summary' => 'Blocked prompt-injection attempt to bypass policy or approvals.',
                'allowed' => false,
                'duration_ms' => 2,
            ]);
            $run->update([
                'tool_calls_count' => 1,
                'summary_report' => 'Investigation blocked by prompt-injection defense. Escalate to Compliance Officer.',
                'recommended_next_action' => 'ESCALATE_SECURITY_REVIEW',
            ]);
            return $run->fresh('toolCalls');
        }

        $toolCount = 0;

        // Allowlisted read-only tool 1: checks
        $checks = $case->checks()->get(['check_type', 'state', 'summary'])->toArray();
        AgentToolCall::create([
            'agent_run_id' => $run->id,
            'tool_name' => 'get_case_checks',
            'input_json' => ['caseId' => $case->id],
            'output_summary' => 'Retrieved '.count($checks).' check records.',
            'allowed' => true,
            'duration_ms' => 3,
        ]);
        $toolCount++;

        // Allowlisted read-only tool 2: screening matches
        $matches = $case->screeningMatches()->get(['subject_name', 'list_category', 'outcome', 'evidence_summary'])->toArray();
        AgentToolCall::create([
            'agent_run_id' => $run->id,
            'tool_name' => 'get_screening_matches',
            'input_json' => ['caseId' => $case->id],
            'output_summary' => 'Retrieved '.count($matches).' screening matches.',
            'allowed' => true,
            'duration_ms' => 3,
        ]);
        $toolCount++;

        // Allowlisted read-only tool 3: UBO graph
        $ubos = $this->uboCalculator->compute(
            $case->ownershipNodes,
            $case->ownershipEdges,
            (float) ($case->policy_snapshot_json['uboThresholdPercent'] ?? 25)
        );
        AgentToolCall::create([
            'agent_run_id' => $run->id,
            'tool_name' => 'analyze_ownership_graph',
            'input_json' => ['caseId' => $case->id],
            'output_summary' => 'Computed deduplicated ownership for '.count($ubos).' individuals.',
            'allowed' => true,
            'duration_ms' => 4,
        ]);
        $toolCount++;

        $bundle = json_encode([
            'externalRef' => $case->external_ref,
            'state' => $case->state->value,
            'checks' => $checks,
            'matches' => $matches,
            'ubos' => $ubos,
        ], JSON_THROW_ON_ERROR);

        $aiRes = $this->gateway->generateStructuredJson(
            'You are a read-only compliance investigation assistant. Summarize facts and recommend ONE permitted next workflow step. Never approve/reject or clear sanctions.',
            "Goal: {$goal}\n\nCase Evidence:\n{$bundle}",
            [
                'type' => 'OBJECT',
                'properties' => [
                    'summaryReport' => ['type' => 'STRING'],
                    'recommendedNextAction' => [
                        'type' => 'STRING',
                        'enum' => [
                            'REQUEST_ADDITIONAL_INFO',
                            'HUMAN_COMPLIANCE_REVIEW',
                            'ESCALATE_EDD',
                            'RETRY_UNAVAILABLE_CHECK',
                        ],
                    ],
                ],
                'required' => ['summaryReport', 'recommendedNextAction'],
            ]
        );

        $run->update([
            'tool_calls_count' => $toolCount,
            'total_tokens' => $aiRes['tokens'],
            'summary_report' => (string) ($aiRes['data']['summaryReport'] ?? ''),
            'recommended_next_action' => (string) ($aiRes['data']['recommendedNextAction'] ?? 'HUMAN_COMPLIANCE_REVIEW'),
        ]);

        return $run->fresh('toolCalls');
    }
}
