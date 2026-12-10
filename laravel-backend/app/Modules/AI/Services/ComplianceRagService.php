<?php

namespace App\Modules\AI\Services;

use App\Models\KnowledgeChunk;

final class ComplianceRagService
{
    public function __construct(private readonly GeminiAiGateway $gateway) {}

    /**
     * Queries only APPROVED, effective-dated shared compliance knowledge.
     *
     * @return array{answer: string, citations: list<array<string, mixed>>, uncertainOrMissing: bool}
     */
    public function query(string $question, ?string $jurisdiction = null): array
    {
        $today = now()->toDateString();

        $chunks = KnowledgeChunk::query()
            ->with('document')
            ->whereHas('document', function ($q) use ($today, $jurisdiction) {
                $q->where('approval_status', 'APPROVED')
                    ->where('effective_date', '<=', $today);
                if ($jurisdiction) {
                    $q->whereIn('jurisdiction', [strtoupper($jurisdiction), 'GLOBAL']);
                }
            })
            ->get();

        $terms = array_values(array_filter(preg_split('/[^a-z0-9]+/i', strtolower($question)) ?: [], fn ($t) => strlen($t) > 2));
        $scored = [];

        foreach ($chunks as $chunk) {
            $haystack = strtolower($chunk->document->title.' '.$chunk->content);
            $hits = 0;
            foreach ($terms as $t) {
                if (str_contains($haystack, $t)) {
                    $hits++;
                }
            }
            $score = count($terms) > 0 ? $hits / count($terms) : 0.0;
            if ($score > 0.08) {
                $scored[] = [
                    'documentId' => $chunk->document->id,
                    'title' => $chunk->document->title,
                    'jurisdiction' => $chunk->document->jurisdiction,
                    'version' => $chunk->document->version,
                    'sourceRef' => $chunk->document->source_ref,
                    'excerpt' => $chunk->content,
                    'score' => round($score, 3),
                ];
            }
        }

        usort($scored, fn ($a, $b) => $b['score'] <=> $a['score']);
        $top = array_slice($scored, 0, 4);

        if ($top === []) {
            return [
                'answer' => 'No approved compliance guidance matched this query for the selected jurisdiction and effective date.',
                'citations' => [],
                'uncertainOrMissing' => true,
            ];
        }

        $context = '';
        foreach ($top as $i => $c) {
            $num = $i + 1;
            $context .= "[Source {$num}: {$c['title']} | v{$c['version']} | {$c['sourceRef']}]\n{$c['excerpt']}\n\n";
        }

        $aiResult = $this->gateway->generateStructuredJson(
            'Answer ONLY using the provided approved sources. Cite sources inline as [Source N]. RAG guidance never overrides executable policy rules.',
            "Question: {$question}\n\nSources:\n{$context}",
            [
                'type' => 'OBJECT',
                'properties' => [
                    'answer' => ['type' => 'STRING'],
                    'uncertainOrMissing' => ['type' => 'BOOLEAN'],
                ],
                'required' => ['answer', 'uncertainOrMissing'],
            ]
        );

        return [
            'answer' => (string) ($aiResult['data']['answer'] ?? ''),
            'citations' => $top,
            'uncertainOrMissing' => (bool) ($aiResult['data']['uncertainOrMissing'] ?? false),
        ];
    }
}
