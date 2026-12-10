<?php

return [
    'use_mock_providers' => env('KYC_USE_MOCK_PROVIDERS', true),

    'ai' => [
        'gemini_api_key' => env('GEMINI_API_KEY'),
        'text_model' => env('GEMINI_TEXT_MODEL', 'gemini-4-hydrogen'),
        'embed_model' => env('GEMINI_EMBED_MODEL', 'gemini-embedding-2'),
        'agent_max_tool_calls' => 5,
        'agent_max_tokens' => 8000,
    ],

    'documents' => [
        'disk' => env('FILESYSTEM_DISK', 'local'),
        'max_bytes' => 10 * 1024 * 1024,
        'allowed_mimes' => ['application/pdf', 'image/png', 'image/jpeg', 'text/plain', 'application/json'],
    ],
];
