<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Api\V1\Concerns\AuthorizesTenantAccess;
use App\Models\KnowledgeChunk;
use App\Models\KnowledgeDocument;
use App\Modules\AI\Services\ComplianceRagService;
use App\Modules\AI\Services\GeminiAiGateway;
use App\Modules\Audit\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class RagController
{
    use AuthorizesTenantAccess;

    public function index(): JsonResponse
    {
        $docs = KnowledgeDocument::query()->orderBy('jurisdiction')->orderByDesc('effective_date')->get();
        return response()->json(['data' => $docs]);
    }

    public function query(Request $request, ComplianceRagService $rag, AuditLogger $audit): JsonResponse
    {
        $validated = $request->validate([
            'question' => ['required', 'string', 'min:4', 'max:1000'],
            'jurisdiction' => ['nullable', 'string', 'max:16'],
        ]);

        $result = $rag->query($validated['question'], $validated['jurisdiction'] ?? null);

        $audit->log(
            $this->authTenantId($request) ?? 'platform',
            $this->actorId($request),
            $this->actorRole($request),
            'AUDIT',
            'COMPLIANCE_RAG_QUERY',
            'knowledge_base',
            $validated['jurisdiction'] ?? 'GLOBAL',
            $this->correlationId($request),
            null,
            ['citationCount' => count($result['citations']), 'uncertainOrMissing' => $result['uncertainOrMissing']]
        );

        return response()->json(['data' => $result]);
    }

    public function storeDocument(Request $request, GeminiAiGateway $gateway, AuditLogger $audit): JsonResponse
    {
        if ($this->actorRole($request) !== 'PLATFORM_OPERATOR') {
            return response()->json([
                'error' => ['code' => 'FORBIDDEN_ROLE', 'message' => 'Only Platform Operators may ingest approved compliance knowledge.'],
            ], 403);
        }

        $validated = $request->validate([
            'title' => ['required', 'string', 'max:255'],
            'jurisdiction' => ['required', 'string', 'max:16'],
            'sourceType' => ['required', 'string', 'max:48'],
            'version' => ['required', 'string', 'max:24'],
            'effectiveDate' => ['required', 'date'],
            'approvalStatus' => ['required', 'in:DRAFT,APPROVED,ARCHIVED'],
            'sourceRef' => ['required', 'string', 'max:64'],
            'content' => ['required', 'string', 'min:20'],
        ]);

        $doc = KnowledgeDocument::create([
            'title' => $validated['title'],
            'jurisdiction' => strtoupper($validated['jurisdiction']),
            'source_type' => $validated['sourceType'],
            'version' => $validated['version'],
            'effective_date' => $validated['effectiveDate'],
            'approval_status' => $validated['approvalStatus'],
            'source_ref' => $validated['sourceRef'],
            'content' => $validated['content'],
        ]);

        $chunks = str_split($validated['content'], 900);
        foreach ($chunks as $idx => $chunkText) {
            KnowledgeChunk::create([
                'document_id' => $doc->id,
                'chunk_index' => $idx,
                'content' => trim($chunkText),
                'embedding_json' => $gateway->embedText($chunkText),
            ]);
        }

        $audit->log(
            'platform',
            $this->actorId($request),
            $this->actorRole($request),
            'AUDIT',
            'KNOWLEDGE_DOCUMENT_INGESTED',
            'knowledge_document',
            $doc->id,
            $this->correlationId($request),
            null,
            ['approvalStatus' => $doc->approval_status, 'chunks' => count($chunks)]
        );

        return response()->json(['data' => $doc->load('chunks')], 201);
    }
}
