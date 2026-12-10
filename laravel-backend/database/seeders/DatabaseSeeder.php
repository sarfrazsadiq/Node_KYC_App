<?php

namespace Database\Seeders;

use App\Domain\Enums\CaseState;
use App\Domain\Enums\CheckState;
use App\Domain\Enums\RiskLevel;
use App\Domain\Enums\ScreeningOutcome;
use App\Models\ApiKey;
use App\Models\BusinessEntity;
use App\Models\KnowledgeChunk;
use App\Models\KnowledgeDocument;
use App\Models\OwnershipEdge;
use App\Models\OwnershipNode;
use App\Models\PolicyPack;
use App\Models\RiskAssessment;
use App\Models\ScreeningMatch;
use App\Models\Tenant;
use App\Models\User;
use App\Models\VerificationCase;
use App\Models\VerificationCheck;
use App\Models\VerificationSubject;
use App\Models\WebhookEndpoint;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        // 1. Tenants
        $finflow = Tenant::create([
            'id' => '11111111-1111-4111-8111-111111111111',
            'name' => 'FinFlow Payments EU',
            'slug' => 'finflow-payments-eu',
            'plan' => 'ENTERPRISE',
            'status' => 'ACTIVE',
            'primary_jurisdiction' => 'EU',
            'data_residency_region' => 'eu-central-1',
            'settings_json' => [
                'stricterUboThresholdPercent' => 25,
                'disableAutomatedApproval' => false,
            ],
        ]);

        $nordic = Tenant::create([
            'id' => '22222222-2222-4222-8222-222222222222',
            'name' => 'Nordic Treasury Labs',
            'slug' => 'nordic-treasury-labs',
            'plan' => 'GROWTH',
            'status' => 'ACTIVE',
            'primary_jurisdiction' => 'UK',
            'data_residency_region' => 'eu-west-2',
            'settings_json' => [
                'stricterUboThresholdPercent' => 10,
                'disableAutomatedApproval' => true,
            ],
        ]);

        $vanguard = Tenant::create([
            'id' => '33333333-3333-4333-8333-333333333333',
            'name' => 'Vanguard Trade Ops',
            'slug' => 'vanguard-trade-ops',
            'plan' => 'ENTERPRISE',
            'status' => 'ACTIVE',
            'primary_jurisdiction' => 'SG',
            'data_residency_region' => 'ap-southeast-1',
            'settings_json' => [],
        ]);

        // 2. Users (Platform Operator, Tenant Admins, Compliance Operators)
        User::create([
            'id' => 'aaaa0000-0000-4000-8000-000000000001',
            'tenant_id' => null,
            'email' => 'platform.ops@aegisverify.internal',
            'full_name' => 'Elena Vance (Platform Operator)',
            'role' => 'PLATFORM_OPERATOR',
            'password' => Hash::make('ChangeMe!Platform1'),
            'active' => true,
        ]);

        User::create([
            'id' => 'aaaa0000-0000-4000-8000-000000000002',
            'tenant_id' => $finflow->id,
            'email' => 'compliance@finflow.eu',
            'full_name' => 'Marcus Weber (FinFlow Compliance)',
            'role' => 'COMPLIANCE_OPERATOR',
            'password' => Hash::make('ChangeMe!Compliance1'),
            'active' => true,
        ]);

        User::create([
            'id' => 'aaaa0000-0000-4000-8000-000000000003',
            'tenant_id' => $finflow->id,
            'email' => 'admin@finflow.eu',
            'full_name' => 'Clara Lindqvist (FinFlow Admin)',
            'role' => 'TENANT_ADMIN',
            'password' => Hash::make('ChangeMe!Admin1'),
            'active' => true,
        ]);

        User::create([
            'id' => 'aaaa0000-0000-4000-8000-000000000004',
            'tenant_id' => $nordic->id,
            'email' => 'compliance@nordictreasury.co.uk',
            'full_name' => 'Henrik Solberg (Nordic Compliance)',
            'role' => 'COMPLIANCE_OPERATOR',
            'password' => Hash::make('ChangeMe!Nordic1'),
            'active' => true,
        ]);

        // 3. Example Prototype Policy Packs (Explicitly labeled as example baselines)
        $euPolicy = PolicyPack::create([
            'code' => 'POLICY_EU_KYB_EXAMPLE',
            'name' => 'EU KYB Prototype Baseline (Example Pack)',
            'jurisdiction' => 'EU',
            'entity_type' => 'BUSINESS',
            'version' => '2026.1.0',
            'is_example_prototype' => true,
            'effective_date' => '2026-01-01',
            'ubo_threshold_percent' => 25.00,
            'allow_automated_approval' => true,
            'retention_days' => 1825,
            'required_checks_json' => ['BUSINESS_REGISTRY', 'OWNERSHIP_UBO', 'SANCTIONS_SCREENING', 'IDENTITY_VERIFICATION'],
            'required_documents_json' => ['INCORPORATION_CERTIFICATE', 'SHAREHOLDER_REGISTER'],
            'rules_json' => [
                ['id' => 'EU_EX_01', 'description' => 'Beneficial ownership threshold > 25% or senior managing official fallback'],
                ['id' => 'EU_EX_02', 'description' => 'Mandatory EU/UN/OFAC sanctions screening before approval'],
            ],
            'status' => 'ACTIVE',
        ]);

        PolicyPack::create([
            'code' => 'POLICY_UK_KYB_EXAMPLE',
            'name' => 'UK Companies House KYB Prototype (Example Pack)',
            'jurisdiction' => 'UK',
            'entity_type' => 'BUSINESS',
            'version' => '2026.1.0',
            'is_example_prototype' => true,
            'effective_date' => '2026-01-01',
            'ubo_threshold_percent' => 25.00,
            'allow_automated_approval' => false,
            'retention_days' => 1825,
            'required_checks_json' => ['BUSINESS_REGISTRY', 'OWNERSHIP_UBO', 'SANCTIONS_SCREENING'],
            'required_documents_json' => ['INCORPORATION_CERTIFICATE'],
            'rules_json' => [
                ['id' => 'UK_EX_01', 'description' => 'PSC / UBO threshold > 25% or significant influence/control'],
            ],
            'status' => 'ACTIVE',
        ]);

        PolicyPack::create([
            'code' => 'POLICY_GLOBAL_KYC_EXAMPLE',
            'name' => 'Global Individual KYC Prototype (Example Pack)',
            'jurisdiction' => 'GLOBAL',
            'entity_type' => 'INDIVIDUAL',
            'version' => '2026.1.0',
            'is_example_prototype' => true,
            'effective_date' => '2026-01-01',
            'ubo_threshold_percent' => 25.00,
            'allow_automated_approval' => true,
            'retention_days' => 1825,
            'required_checks_json' => ['IDENTITY_VERIFICATION', 'SANCTIONS_SCREENING'],
            'required_documents_json' => ['PASSPORT_OR_ID'],
            'rules_json' => [
                ['id' => 'GLB_KYC_01', 'description' => 'Government ID authenticity + PEP/sanctions screening'],
            ],
            'status' => 'ACTIVE',
        ]);

        // 4. Tenant API Key & Webhook Endpoint for FinFlow
        $demoRawKey = 'ak_live_finflow_demo_secret_token_001';
        ApiKey::create([
            'tenant_id' => $finflow->id,
            'name' => 'FinFlow Primary Server Key',
            'key_prefix' => substr($demoRawKey, 0, 14),
            'key_hash' => hash('sha256', $demoRawKey),
            'scopes_json' => ['cases:read', 'cases:write', 'documents:write'],
            'revoked' => false,
        ]);

        WebhookEndpoint::create([
            'tenant_id' => $finflow->id,
            'url' => 'https://webhook.example.com/aegis-kyc',
            'events_json' => ['*'],
            'secret_prefix' => 'whsec_demo',
            'signing_secret_encrypted' => Crypt::encryptString('whsec_demo_finflow_hmac_secret_2026'),
            'active' => true,
        ]);

        // 5. Multi-Layer Converging UBO KYB Case (Pending Review with Watchlist Hit)
        $case = VerificationCase::create([
            'id' => 'bbbb1111-1111-4111-8111-111111111111',
            'tenant_id' => $finflow->id,
            'external_ref' => 'KYB-EU-2026-0041',
            'case_type' => 'KYB',
            'state' => CaseState::PENDING_REVIEW,
            'jurisdiction' => 'EU',
            'subject_title' => 'Helios Clearing GmbH',
            'policy_pack_id' => $euPolicy->id,
            'policy_pack_code' => $euPolicy->code,
            'policy_version' => $euPolicy->version,
            'policy_snapshot_json' => [
                'id' => $euPolicy->id,
                'code' => $euPolicy->code,
                'version' => $euPolicy->version,
                'uboThresholdPercent' => 25,
                'allowAutomatedApproval' => true,
                'requiredChecks' => $euPolicy->required_checks_json,
                'requiredDocuments' => $euPolicy->required_documents_json,
            ],
        ]);

        BusinessEntity::create([
            'case_id' => $case->id,
            'tenant_id' => $finflow->id,
            'legal_name' => 'Helios Clearing GmbH',
            'registration_number' => 'HRB-209441',
            'incorporation_country' => 'DE',
            'legal_form' => 'GmbH',
            'registered_address' => 'Taunusanlage 18, 60325 Frankfurt am Main, Germany',
            'operating_countries_json' => ['DE', 'FR', 'NL'],
            'business_activity' => 'Cross-border B2B treasury clearing',
            'industry_risk_code' => 'FINTECH_PAYMENTS',
            'registry_identifier' => 'DE-HRB-209441',
            'registry_verified_status' => 'ACTIVE',
        ]);

        VerificationSubject::create([
            'case_id' => $case->id,
            'tenant_id' => $finflow->id,
            'subject_type' => 'AUTHORIZED_REPRESENTATIVE',
            'full_name' => 'Katrin Hoffmann',
            'nationality' => 'DE',
            'id_document_type' => 'PASSPORT',
            'id_document_number_masked' => 'C01****89',
            'is_authorized_representative' => true,
            'authority_verified' => true,
        ]);

        // Converging Ownership Graph:
        // Katrin Hoffmann holds 30% of Alpha Holdings (50% of Helios) => 15%
        // AND 40% of Beta Capital (40% of Helios) => 16% -> Combined = 31% (>= 25% UBO!)
        $targetNode = OwnershipNode::create([
            'case_id' => $case->id,
            'tenant_id' => $finflow->id,
            'node_type' => 'TARGET_COMPANY',
            'name' => 'Helios Clearing GmbH',
            'jurisdiction' => 'DE',
        ]);
        $holdA = OwnershipNode::create([
            'case_id' => $case->id,
            'tenant_id' => $finflow->id,
            'node_type' => 'INTERMEDIATE_ENTITY',
            'name' => 'Alpha Holdings S.à r.l.',
            'jurisdiction' => 'LU',
        ]);
        $holdB = OwnershipNode::create([
            'case_id' => $case->id,
            'tenant_id' => $finflow->id,
            'node_type' => 'INTERMEDIATE_ENTITY',
            'name' => 'Beta Capital BV',
            'jurisdiction' => 'NL',
        ]);
        $katrinNode = OwnershipNode::create([
            'case_id' => $case->id,
            'tenant_id' => $finflow->id,
            'node_type' => 'INDIVIDUAL',
            'name' => 'Katrin Hoffmann',
            'jurisdiction' => 'DE',
            'is_director' => true,
            'is_authorized_rep' => true,
        ]);

        foreach ([
            [$holdA->id, $targetNode->id, 50.0, 50.0, 'EQUITY'],
            [$holdB->id, $targetNode->id, 40.0, 40.0, 'EQUITY'],
            [$katrinNode->id, $holdA->id, 30.0, 30.0, 'EQUITY'],
            [$katrinNode->id, $holdB->id, 40.0, 40.0, 'EQUITY'],
        ] as [$src, $tgt, $own, $vote, $ctrl]) {
            OwnershipEdge::create([
                'case_id' => $case->id,
                'tenant_id' => $finflow->id,
                'source_node_id' => $src,
                'target_node_id' => $tgt,
                'ownership_percent' => $own,
                'voting_rights_percent' => $vote,
                'control_type' => $ctrl,
                'valid_from' => '2025-01-01',
            ]);
        }

        VerificationCheck::create([
            'case_id' => $case->id,
            'tenant_id' => $finflow->id,
            'check_type' => 'BUSINESS_REGISTRY',
            'provider_id' => 'mock-registry-adapter',
            'provider_name' => 'Mock Business Registry Adapter (Simulated)',
            'is_simulated_provider' => true,
            'state' => CheckState::PASSED,
            'mandatory' => true,
            'attempt_count' => 1,
            'summary' => 'Verified active company record in simulated registry.',
        ]);

        VerificationCheck::create([
            'case_id' => $case->id,
            'tenant_id' => $finflow->id,
            'check_type' => 'SANCTIONS_SCREENING',
            'provider_id' => 'mock-sanctions-adapter',
            'provider_name' => 'Mock Sanctions & PEP Adapter (Simulated)',
            'is_simulated_provider' => true,
            'state' => CheckState::REVIEW_REQUIRED,
            'mandatory' => true,
            'attempt_count' => 1,
            'summary' => '1 potential PEP fuzzy match requires Compliance Officer resolution.',
        ]);

        ScreeningMatch::create([
            'case_id' => $case->id,
            'tenant_id' => $finflow->id,
            'subject_name' => 'Katrin Hoffmann',
            'subject_type' => 'INDIVIDUAL',
            'list_category' => 'PEP',
            'source_name' => 'Simulated EU PEP Watchlist',
            'matched_name' => 'Katarina Hofmann',
            'match_score' => 0.810,
            'outcome' => ScreeningOutcome::POTENTIAL_MATCH,
            'matching_attributes_json' => ['SurnamePhoneticMatch', 'Country:DE'],
            'conflicting_attributes_json' => ['GivenNameVariant', 'DOBYearDiff:6yrs'],
            'evidence_summary' => 'Fuzzy name similarity requires human analyst verification.',
            'provider_id' => 'mock-sanctions-adapter',
            'is_simulated_provider' => true,
        ]);

        RiskAssessment::create([
            'case_id' => $case->id,
            'tenant_id' => $finflow->id,
            'score' => 56,
            'level' => RiskLevel::MEDIUM,
            'factors_json' => [['code' => 'SCREENING_OUTCOMES', 'points' => 22]],
            'calculated_at' => now(),
        ]);

        // 6. Approved Compliance Knowledge Documents for RAG
        $euDoc = KnowledgeDocument::create([
            'title' => 'EU 6AMLD Beneficial Ownership & Converging Equity Guidance (Prototype)',
            'jurisdiction' => 'EU',
            'source_type' => 'REGULATORY_GUIDANCE',
            'version' => '2026.1',
            'effective_date' => '2026-01-01',
            'approval_status' => 'APPROVED',
            'source_ref' => 'EU-AMLD6-ART3',
            'content' => 'Under EU AML rules, beneficial owners include any natural person owning or controlling more than 25% of shares or voting rights, including aggregated indirect holdings across multiple intermediate entities. If no natural person qualifies via equity, senior managing officials must be verified and recorded.',
        ]);

        KnowledgeChunk::create([
            'document_id' => $euDoc->id,
            'chunk_index' => 0,
            'content' => $euDoc->content,
            'embedding_json' => null,
        ]);

        $draftDoc = KnowledgeDocument::create([
            'title' => 'UNAPPROVED DRAFT Internal Note (Must Be Excluded From RAG)',
            'jurisdiction' => 'EU',
            'source_type' => 'INTERNAL_DRAFT',
            'version' => '0.1-draft',
            'effective_date' => '2026-01-01',
            'approval_status' => 'DRAFT',
            'source_ref' => 'DRAFT-ONLY',
            'content' => 'This draft document must never be cited by ComplianceRagService.',
        ]);

        KnowledgeChunk::create([
            'document_id' => $draftDoc->id,
            'chunk_index' => 0,
            'content' => $draftDoc->content,
            'embedding_json' => null,
        ]);
    }
}
