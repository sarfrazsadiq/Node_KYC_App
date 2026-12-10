<?php

namespace App\Jobs;

use App\Models\VerificationDocument;
use App\Modules\AI\Services\DocumentIntelligenceService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;

final class RunDocumentAiExtractionJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;
    public int $backoff = 10;

    public function __construct(public readonly string $documentId) {}

    public function handle(DocumentIntelligenceService $service): void
    {
        $doc = VerificationDocument::findOrFail($this->documentId);
        $entity = $doc->case_id
            ? \App\Models\BusinessEntity::where('case_id', $doc->case_id)->first()
            : null;

        $service->processDocument($doc, $entity);
    }
}
