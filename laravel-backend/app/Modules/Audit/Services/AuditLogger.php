<?php

namespace App\Modules\Audit\Services;

use App\Models\AuditEvent;

final class AuditLogger
{
    /** @param array<string, mixed> $metadata */
    public function log(
        string $tenantId,
        string $actorId,
        string $actorRole,
        string $eventCategory,
        string $action,
        string $targetType,
        string $targetId,
        string $correlationId,
        ?string $caseId = null,
        array $metadata = []
    ): AuditEvent {
        return AuditEvent::create([
            'tenant_id' => $tenantId,
            'case_id' => $caseId,
            'actor_id' => $actorId,
            'actor_role' => $actorRole,
            'event_category' => $eventCategory,
            'action' => $action,
            'target_type' => $targetType,
            'target_id' => $targetId,
            'correlation_id' => $correlationId,
            'metadata_json' => $metadata,
        ]);
    }
}
