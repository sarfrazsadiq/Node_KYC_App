<?php

namespace App\Modules\AI\Services;

use Illuminate\Support\Facades\Http;
use RuntimeException;

final class GeminiAiGateway
{
    public function redactPii(string $input): string
    {
        $out = preg_replace('/\b[A-Z]{1,2}\d{6,9}\b/', '[REDACTED_ID]', $input) ?? $input;
        $out = preg_replace('/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/', '[REDACTED_EMAIL]', $out) ?? $out;
        return $out;
    }

    /**
     * Calls Gemini REST API with strict JSON schema output.
     *
     * @param  array<string, mixed>  $responseSchema
     * @return array{data: array<string, mixed>, tokens: int}
     */
    public function generateStructuredJson(
        string $systemInstruction,
        string $prompt,
        array $responseSchema
    ): array {
        $apiKey = config('kyc.ai.gemini_api_key');
        if (! $apiKey) {
            throw new RuntimeException('GEMINI_API_KEY is not configured.');
        }

        $model = config('kyc.ai.text_model', 'gemini-4-hydrogen');
        $url = "https://generativelanguage.googleapis.com/v1beta/models/{$model}:generateContent";

        $response = Http::timeout(25)
            ->withHeaders(['x-goog-api-key' => $apiKey])
            ->post($url, [
                'systemInstruction' => [
                    'parts' => [['text' => $systemInstruction]],
                ],
                'contents' => [
                    ['role' => 'user', 'parts' => [['text' => $prompt]]],
                ],
                'generationConfig' => [
                    'responseMimeType' => 'application/json',
                    'responseSchema' => $responseSchema,
                ],
            ]);

        if ($response->failed()) {
            throw new RuntimeException('Gemini API error: '.$response->body());
        }

        $body = $response->json();
        $rawText = $body['candidates'][0]['content']['parts'][0]['text'] ?? '{}';
        $decoded = json_decode((string) $rawText, true);
        if (! is_array($decoded)) {
            throw new RuntimeException('AI output was not valid JSON.');
        }

        $tokens = (int) ($body['usageMetadata']['totalTokenCount'] ?? 0);

        return ['data' => $decoded, 'tokens' => $tokens];
    }

    /** @return list<float>|null */
    public function embedText(string $text): ?array
    {
        $apiKey = config('kyc.ai.gemini_api_key');
        if (! $apiKey) {
            return null;
        }

        $model = config('kyc.ai.embed_model', 'gemini-embedding-2');
        $url = "https://generativelanguage.googleapis.com/v1beta/models/{$model}:embedContent";

        $response = Http::timeout(15)
            ->withHeaders(['x-goog-api-key' => $apiKey])
            ->post($url, [
                'model' => "models/{$model}",
                'content' => ['parts' => [['text' => $text]]],
            ]);

        if ($response->failed()) {
            return null;
        }

        return $response->json('embedding.values');
    }
}
