<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Api\V1\Concerns\AuthorizesTenantAccess;
use App\Jobs\RunDocumentAiExtractionJob;
use App\Models\VerificationCase;
use App\Models\VerificationDocument;
use App\Modules\AI\Services\DocumentIntelligenceService;
use App\Modules\Audit\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;

final class DocumentController
{
    use AuthorizesTenantAccess;

    public function uploadSession(Request $request, string $caseId, AuditLogger $audit): JsonResponse
    {
        $case = VerificationCase::findOrFail($caseId);
        if ($denied = $this->ensureTenantAccess($request, $case->tenant_id, 'verification_case', $case->id, $audit, $case->id)) {
            return $denied;
        }

        $validated = $request->validate([
            'documentType' => ['required', 'string', 'max:64'],
            'filename' => ['required', 'string', 'max:255'],
            'mimeType' => ['required', 'string', 'max:96'],
            'sizeBytes' => ['required', 'integer', 'min:1', 'max:'.config('kyc.documents.max_bytes', 10485760)],
        ]);

        if (! in_array($validated['mimeType'], config('kyc.documents.allowed_mimes', []), true)) {
            return response()->json(['error' => ['code' => 'UNSUPPORTED_MEDIA_TYPE', 'message' => 'Disallowed MIME type.']], 422);
        }

        $sessionId = (string) Str::uuid();
        $safeExt = pathinfo($validated['filename'], PATHINFO_EXTENSION) ?: 'bin';
        $storageKey = "tenants/{$case->tenant_id}/cases/{$case->id}/{$sessionId}.{$safeExt}";

        return response()->json([
            'data' => [
                'uploadSessionId' => $sessionId,
                'storageKey' => $storageKey,
                'uploadEndpoint' => "/api/v1/cases/{$case->id}/documents",
                'expiresAt' => now()->addMinutes(15)->toIso8601String(),
                'visibility' => 'PRIVATE_ENCRYPTED_BUCKET',
            ],
        ], 201);
    }

    public function store(Request $request, string $caseId, AuditLogger $audit): JsonResponse
    {
        $case = VerificationCase::with('businessEntity')->findOrFail($caseId);
        if ($denied = $this->ensureTenantAccess($request, $case->tenant_id, 'verification_case', $case->id, $audit, $case->id)) {
            return $denied;
        }

        $validated = $request->validate([
            'documentType' => ['required', 'string', 'max:64'],
            'subjectId' => ['nullable', 'uuid'],
            'file' => ['nullable', 'file', 'max:10240'],
            'filename' => ['nullable', 'string', 'max:255'],
            'mimeType' => ['nullable', 'string', 'max:96'],
            'contentText' => ['nullable', 'string', 'max:500000'],
            'runSyncExtraction' => ['nullable', 'boolean'],
        ]);

        if ($request->hasFile('file')) {
            $uploaded = $request->file('file');
            $rawContent = $uploaded->getContent();
            $mime = $uploaded->getMimeType() ?: 'application/octet-stream';
            $filename = $uploaded->getClientOriginalName();
        } elseif (! empty($validated['contentText'])) {
            $rawContent = $validated['contentText'];
            $mime = $validated['mimeType'] ?? 'text/plain';
            $filename = $validated['filename'] ?? strtolower($validated['documentType']).'.txt';
        } else {
            return response()->json(['error' => ['code' => 'EMPTY_UPLOAD', 'message' => 'Provide either a file upload or contentText.']], 422);
        }

        if (! in_array($mime, config('kyc.documents.allowed_mimes', []), true)) {
            return response()->json(['error' => ['code' => 'UNSUPPORTED_MEDIA_TYPE', 'message' => "MIME type {$mime} is not permitted."]], 422);
        }

        if (strlen($rawContent) > (int) config('kyc.documents.max_bytes', 10485760)) {
            return response()->json(['error' => ['code' => 'PAYLOAD_TOO_LARGE', 'message' => 'Document exceeds 10 MB limit.']], 422);
        }

        // Simulated malware scan signature check (EICAR test string)
        if (str_contains($rawContent, 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE')) {
            $audit->log(
                $case->tenant_id,
                $this->actorId($request),
                $this->actorRole($request),
                'SECURITY',
                'MALWARE_UPLOAD_BLOCKED',
                'verification_case',
                $case->id,
                $this->correlationId($request),
                $case->id,
                ['filename' => $filename]
            );
            return response()->json(['error' => ['code' => 'MALWARE_DETECTED', 'message' => 'Upload rejected by malware scanner.']], 422);
        }

        $disk = (string) config('kyc.documents.disk', 'local');
        $docId = (string) Str::uuid();
        $ext = pathinfo($filename, PATHINFO_EXTENSION) ?: 'txt';
        $storageKey = "tenants/{$case->tenant_id}/cases/{$case->id}/{$docId}.{$ext}";

        // Private object write (never public visibility)
        Storage::disk($disk)->put($storageKey, $rawContent, ['visibility' => 'private']);

        $document = VerificationDocument::create([
            'id' => $docId,
            'case_id' => $case->id,
            'tenant_id' => $case->tenant_id,
            'subject_id' => $validated['subjectId'] ?? null,
            'document_type' => $validated['documentType'],
            'original_filename' => $filename,
            'storage_disk' => $disk,
            'storage_key' => $storageKey,
            'mime_type' => $mime,
            'size_bytes' => strlen($rawContent),
            'sha256_hash' => hash('sha256', $rawContent),
            'malware_scan_status' => 'CLEAN',
            'classification' => $validated['documentType'],
        ]);

        $audit->log(
            $case->tenant_id,
            $this->actorId($request),
            $this->actorRole($request),
            'AUDIT',
            'DOCUMENT_UPLOADED_PRIVATE',
            'verification_document',
            $document->id,
            $this->correlationId($request),
            $case->id,
            ['sha256' => $document->sha256_hash, 'disk' => $disk]
        );

        if ($request->boolean('runSyncExtraction', false)) {
            RunDocumentAiExtractionJob::dispatchSync($document->id);
            $document->refresh();
        } else {
            RunDocumentAiExtractionJob::dispatch($document->id);
        }

        return response()->json(['data' => $document], 201);
    }

    public function content(Request $request, string $docId, AuditLogger $audit): StreamedResponse|JsonResponse
    {
        $doc = VerificationDocument::findOrFail($docId);
        if ($denied = $this->ensureTenantAccess($request, $doc->tenant_id, 'verification_document', $doc->id, $audit, $doc->case_id)) {
            return $denied;
        }

        if (! Storage::disk($doc->storage_disk)->exists($doc->storage_key)) {
            return response()->json(['error' => ['code' => 'DOCUMENT_OBJECT_MISSING', 'message' => 'Stored document object not found.']], 404);
        }

        $audit->log(
            $doc->tenant_id,
            $this->actorId($request),
            $this->actorRole($request),
            'DATA_ACCESS',
            'PRIVATE_DOCUMENT_STREAMED',
            'verification_document',
            $doc->id,
            $this->correlationId($request),
            $doc->case_id
        );

        return Storage::disk($doc->storage_disk)->download($doc->storage_key, $doc->original_filename, [
            'Content-Type' => $doc->mime_type,
            'Cache-Control' => 'no-store, private',
        ]);
    }

    public function extract(
        Request $request,
        string $docId,
        DocumentIntelligenceService $aiService,
        AuditLogger $audit
    ): JsonResponse {
        $doc = VerificationDocument::findOrFail($docId);
        if ($denied = $this->ensureTenantAccess($request, $doc->tenant_id, 'verification_document', $doc->id, $audit, $doc->case_id)) {
            return $denied;
        }

        $case = VerificationCase::with('businessEntity')->findOrFail($doc->case_id);
        $result = $aiService->processDocument($doc, $case->businessEntity);

        $audit->log(
            $doc->tenant_id,
            $this->actorId($request),
            $this->actorRole($request),
            'AUDIT',
            'DOCUMENT_AI_EXTRACTION_EXECUTED',
            'verification_document',
            $doc->id,
            $this->correlationId($request),
            $doc->case_id,
            ['taskId' => $result['taskId'], 'discrepancyCount' => count($result['discrepancies'])]
        );

        return response()->json(['data' => ['document' => $doc->fresh(), 'extraction' => $result]]);
    }
}
