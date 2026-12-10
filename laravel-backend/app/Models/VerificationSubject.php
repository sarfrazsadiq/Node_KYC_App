<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class VerificationSubject extends Model
{
    use HasUuids;

    protected $fillable = [
        'case_id',
        'tenant_id',
        'subject_type',
        'full_name',
        'date_of_birth',
        'nationality',
        'residential_address',
        'id_document_type',
        'id_document_number_masked',
        'id_expiry_date',
        'email',
        'is_authorized_representative',
        'authority_verified',
    ];

    protected $casts = [
        'is_authorized_representative' => 'boolean',
        'authority_verified' => 'boolean',
    ];
}
