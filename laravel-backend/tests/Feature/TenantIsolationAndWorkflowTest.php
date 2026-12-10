<?php

namespace Tests\Feature;

use App\Modules\AI\Services\ComplianceRagService;
use App\Modules\Webhooks\Services\WebhookDispatcher;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

final class TenantIsolationAndWorkflowTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(DatabaseSeeder::class);
    }

    public function test_health_endpoint_returns_ok(): void
    {
        $this->getJson('/api/v1/health')
            ->assertOk()
            ->assertJsonPath('status', 'ok')
            ->assertJsonPath('runtime', 'laravel-12')
            ->assertJsonPath('usingMockProviders', true);
    }

    public function test_enforces_strict_cross_tenant_isolation_with_403_and_security_audit(): void
    {
        $nordicComplianceId = 'aaaa0000-0000-4000-8000-000000000004';
        $finflowCaseId = 'bbbb1111-1111-4111-8111-111111111111';

        $this->withHeaders(['X-User-Id' => $nordicComplianceId])
            ->getJson("/api/v1/cases/{$finflowCaseId}")
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'FORBIDDEN_TENANT_SCOPE');

        $this->assertDatabaseHas('audit_events', [
            'event_category' => 'SECURITY',
            'action' => 'CROSS_TENANT_ACCESS_DENIED',
            'target_id' => $finflowCaseId,
        ]);
    }

    public function test_idempotency_key_replays_case_creation_without_duplicate_records(): void
    {
        $finflowApiToken = 'ak_live_finflow_demo_secret_token_001';
        $payload = [
            'externalRef' => 'IDEM-KYB-100',
            'caseType' => 'KYB',
            'jurisdiction' => 'EU',
            'subjectTitle' => 'Idempotent Ventures GmbH',
            'businessEntity' => [
                'legalName' => 'Idempotent Ventures GmbH',
                'registrationNumber' => 'HRB-771100',
                'incorporationCountry' => 'DE',
                'registeredAddress' => 'Friedrichstrasse 100, Berlin',
            ],
        ];

        $headers = [
            'Authorization' => "Bearer {$finflowApiToken}",
            'Idempotency-Key' => 'idem-create-case-001',
        ];

        $first = $this->withHeaders($headers)->postJson('/api/v1/cases', $payload)->assertStatus(201);
        $second = $this->withHeaders($headers)->postJson('/api/v1/cases', $payload)->assertStatus(201);

        $this->assertSame($first->json('data.id'), $second->json('data.id'));
        $this->assertDatabaseCount('verification_cases', 2); // 1 seeded + 1 created
    }

    public function test_private_document_upload_blocks_eicar_malware_and_streams_clean_file(): void
    {
        $finflowAdminId = 'aaaa0000-0000-4000-8000-000000000003';
        $finflowCaseId = 'bbbb1111-1111-4111-8111-111111111111';

        // Malware signature must be blocked
        $this->withHeaders(['X-User-Id' => $finflowAdminId])
            ->postJson("/api/v1/cases/{$finflowCaseId}/documents", [
                'documentType' => 'INCORPORATION_CERTIFICATE',
                'filename' => 'bad.txt',
                'mimeType' => 'text/plain',
                'contentText' => 'X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'MALWARE_DETECTED');

        // Clean document upload stores privately and streams back via authenticated endpoint
        $upload = $this->withHeaders(['X-User-Id' => $finflowAdminId])
            ->postJson("/api/v1/cases/{$finflowCaseId}/documents", [
                'documentType' => 'INCORPORATION_CERTIFICATE',
                'filename' => 'cert.txt',
                'mimeType' => 'text/plain',
                'contentText' => 'Certificate of Incorporation: Helios Clearing GmbH HRB-209441',
            ])
            ->assertStatus(201);

        $docId = $upload->json('data.id');
        $this->withHeaders(['X-User-Id' => $finflowAdminId])
            ->get("/api/v1/documents/{$docId}/content")
            ->assertOk()
            ->assertHeader('Cache-Control', 'no-store, private');
    }

    public function test_webhook_hmac_signature_verification_roundtrip(): void
    {
        $dispatcher = app(WebhookDispatcher::class);
        $secret = 'whsec_test_secret_123';
        $body = json_encode(['event' => 'case.approved'], JSON_THROW_ON_ERROR);
        $header = $dispatcher->sign($secret, (string) time(), $body);

        $this->assertTrue($dispatcher->verifySignature($secret, $header, $body));
        $this->assertFalse($dispatcher->verifySignature($secret, $header, '{"tampered":true}'));
    }

    public function test_rag_never_retrieves_unapproved_draft_documents(): void
    {
        $rag = app(ComplianceRagService::class);
        $res = $rag->query('ComplianceRagService internal draft note', 'EU');
        $this->assertTrue($res['uncertainOrMissing']);
        $this->assertCount(0, $res['citations']);
    }
}
