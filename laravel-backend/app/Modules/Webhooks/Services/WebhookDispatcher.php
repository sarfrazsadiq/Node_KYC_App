<?php

namespace App\Modules\Webhooks\Services;

use App\Models\WebhookDelivery;
use App\Models\WebhookEndpoint;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

final class WebhookDispatcher
{
    public function sign(string $secret, string $timestamp, string $rawBody): string
    {
        $hmac = hash_hmac('sha256', "{$timestamp}.{$rawBody}", $secret);
        return "t={$timestamp},v1={$hmac}";
    }

    public function verifySignature(string $secret, string $signatureHeader, string $rawBody, int $toleranceSeconds = 300): bool
    {
        $parts = [];
        foreach (explode(',', $signatureHeader) as $segment) {
            [$k, $v] = array_pad(explode('=', trim($segment), 2), 2, null);
            if ($k && $v) {
                $parts[$k] = $v;
            }
        }

        if (! isset($parts['t'], $parts['v1'])) {
            return false;
        }

        if (abs(time() - (int) $parts['t']) > $toleranceSeconds) {
            return false;
        }

        $expected = hash_hmac('sha256', "{$parts['t']}.{$rawBody}", $secret);
        return hash_equals($expected, $parts['v1']);
    }

    /** @param array<string, mixed> $safeData */
    public function dispatch(string $tenantId, string $eventType, string $caseId, array $safeData): int
    {
        $endpoints = WebhookEndpoint::query()
            ->where('tenant_id', $tenantId)
            ->where('active', true)
            ->get();

        $count = 0;
        foreach ($endpoints as $ep) {
            $subscribed = $ep->events_json ?? [];
            if (! in_array('*', $subscribed, true) && ! in_array($eventType, $subscribed, true)) {
                continue;
            }

            $eventId = 'evt_'.Str::random(12);
            $timestamp = (string) time();
            $payload = [
                'eventId' => $eventId,
                'eventType' => $eventType,
                'caseId' => $caseId,
                'tenantId' => $tenantId,
                'timestamp' => now()->toIso8601String(),
                'data' => $safeData,
            ];
            $rawBody = json_encode($payload, JSON_THROW_ON_ERROR);
            $secret = Crypt::decryptString($ep->signing_secret_encrypted);
            $signature = $this->sign($secret, $timestamp, $rawBody);

            $status = 'DELIVERED';
            $httpStatus = 200;

            if (! str_contains($ep->url, 'sandbox.') && ! str_contains($ep->url, 'example.')) {
                try {
                    $response = Http::timeout(5)->withHeaders([
                        'X-Aegis-Signature' => $signature,
                        'X-Aegis-Event-Id' => $eventId,
                        'X-Aegis-Timestamp' => $timestamp,
                    ])->withBody($rawBody, 'application/json')->post($ep->url);

                    $httpStatus = $response->status();
                    $status = $response->successful() ? 'DELIVERED' : 'RETRY_SCHEDULED';
                } catch (\Throwable) {
                    $httpStatus = 504;
                    $status = 'RETRY_SCHEDULED';
                }
            }

            WebhookDelivery::create([
                'endpoint_id' => $ep->id,
                'tenant_id' => $tenantId,
                'event_id' => $eventId,
                'event_type' => $eventType,
                'case_id' => $caseId,
                'status' => $status,
                'http_status' => $httpStatus,
                'signature_header' => $signature,
                'payload_json' => $payload,
                'attempts' => 1,
            ]);

            $count++;
        }

        return $count;
    }
}
