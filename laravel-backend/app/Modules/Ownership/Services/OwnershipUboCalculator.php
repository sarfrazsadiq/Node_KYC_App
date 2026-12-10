<?php

namespace App\Modules\Ownership\Services;

use App\Models\OwnershipEdge;
use App\Models\OwnershipNode;
use Illuminate\Support\Collection;

final class OwnershipUboCalculator
{
    /**
     * Traverses ownership DAG from TARGET_COMPANY upwards, deduplicating converging
     * indirect paths and keeping economic equity separate from legal control.
     *
     * @param  Collection<int, OwnershipNode>  $nodes
     * @param  Collection<int, OwnershipEdge>  $edges
     * @return list<array<string, mixed>>
     */
    public function compute(Collection $nodes, Collection $edges, float $uboThresholdPercent): array
    {
        /** @var OwnershipNode|null $target */
        $target = $nodes->firstWhere('node_type', 'TARGET_COMPANY');
        if (! $target) {
            return [];
        }

        $nodeMap = $nodes->keyBy('id');
        $incomingByTarget = $edges->groupBy('target_node_id');

        $accumulated = [];

        $ensure = function (string $nodeId) use (&$accumulated): void {
            if (! isset($accumulated[$nodeId])) {
                $accumulated[$nodeId] = [
                    'totalFraction' => 0.0,
                    'maxVotingControl' => 0.0,
                    'hasLegalControl' => false,
                    'controlReasons' => [],
                    'paths' => [],
                ];
            }
        };

        $dfs = function (
            string $currentId,
            float $cumulativeFraction,
            array $pathNames,
            array $visited
        ) use (&$dfs, $incomingByTarget, $nodeMap, &$accumulated, $ensure, $uboThresholdPercent): void {
            /** @var Collection<int, OwnershipEdge> $incoming */
            $incoming = $incomingByTarget->get($currentId, collect());

            foreach ($incoming as $edge) {
                if (isset($visited[$edge->source_node_id])) {
                    continue; // Cycle guard
                }

                /** @var OwnershipNode|null $source */
                $source = $nodeMap->get($edge->source_node_id);
                if (! $source) {
                    continue;
                }

                $edgeFraction = max(0.0, min(1.0, ((float) $edge->ownership_percent) / 100.0));
                $nextFraction = $cumulativeFraction * $edgeFraction;
                $nextPath = [$source->name, ...$pathNames];

                $ensure($source->id);

                if ($source->node_type === 'INDIVIDUAL') {
                    $accumulated[$source->id]['totalFraction'] += $nextFraction;
                    $accumulated[$source->id]['paths'][] = [
                        'pathNames' => $nextPath,
                        'pathPercent' => round($nextFraction * 100, 2),
                    ];
                }

                if ((float) $edge->voting_rights_percent >= $uboThresholdPercent) {
                    $accumulated[$source->id]['maxVotingControl'] = max(
                        $accumulated[$source->id]['maxVotingControl'],
                        (float) $edge->voting_rights_percent
                    );
                    $accumulated[$source->id]['hasLegalControl'] = true;
                    $accumulated[$source->id]['controlReasons']["voting:{$edge->id}"] =
                        "Voting rights {$edge->voting_rights_percent}% via {$edge->control_type}";
                }

                if (in_array($edge->control_type, ['BOARD_APPOINTMENT', 'SENIOR_MANAGING_OFFICIAL', 'VOTING_CONTROL'], true)) {
                    $accumulated[$source->id]['hasLegalControl'] = true;
                    $accumulated[$source->id]['controlReasons']["ctrl:{$edge->id}"] =
                        "Legal control ({$edge->control_type})";
                }

                $nextVisited = $visited;
                $nextVisited[$source->id] = true;
                $dfs($source->id, $nextFraction, $nextPath, $nextVisited);
            }
        };

        $dfs($target->id, 1.0, [$target->name], [$target->id => true]);

        $results = [];
        foreach ($nodes as $node) {
            if ($node->node_type !== 'INDIVIDUAL') {
                continue;
            }
            $entry = $accumulated[$node->id] ?? null;
            if (! $entry) {
                continue;
            }

            $effectivePercent = round(min(100.0, $entry['totalFraction'] * 100), 2);
            $qualifiesByOwnership = $effectivePercent >= $uboThresholdPercent;
            $qualifiesAsUbo = $qualifiesByOwnership || $entry['hasLegalControl'];

            $basis = array_values($entry['controlReasons']);
            if ($qualifiesByOwnership) {
                array_unshift($basis, "Economic ownership {$effectivePercent}% (>= {$uboThresholdPercent}% threshold)");
            }
            if ($node->is_director) {
                $basis[] = 'Registered Director';
            }

            $results[] = [
                'nodeId' => $node->id,
                'name' => $node->name,
                'jurisdiction' => $node->jurisdiction,
                'effectiveEconomicOwnershipPercent' => $effectivePercent,
                'maxVotingControlPercent' => $entry['maxVotingControl'],
                'hasLegalControl' => $entry['hasLegalControl'],
                'qualifiesAsUbo' => $qualifiesAsUbo,
                'qualificationBasis' => $basis,
                'paths' => $entry['paths'],
            ];
        }

        usort($results, fn (array $a, array $b) => $b['effectiveEconomicOwnershipPercent'] <=> $a['effectiveEconomicOwnershipPercent']);

        return $results;
    }
}
