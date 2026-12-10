<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class VerificationDocument extends Model
{
    use HasUuids;

    protected $fillable = [
        'id',
        'case_id',
        'tenant_id',
        'subject_id',
        'document_type',
        'original_filename',
        'storage_disk',
        'storage_key',
        'mime_type',
        'size_bytes',
        'sha256_hash',
        'malware_scan_status',
        'classification',
        'extracted_fields_json',
        'discrepancies_json',
        'ai_task_id',
        'ai_model',
        'ai_prompt_version',
    ];

    protected $casts = [
        'extracted_fields_json' => 'array',
        'discrepancies_json' => 'array',
    ];
}
