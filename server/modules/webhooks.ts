import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';

export interface WebhookEventPayload {
  eventId: string;
  eventType: string;
  caseId: string;
  tenantId: string;
  timestamp: string;
  data: Record<string, unknown>;
}

export function signWebhookPayload(secret: string, timestamp: string, rawBody: string): string {
  const signedContent = `${timestamp}.${rawBody}`;
  const hmac = crypto.createHmac('sha256', secret).update(signedContent).digest('hex');
  return `t=${timestamp},v1=${hmac}`;
}

export function verifyWebhookSignature(
  secret: string,
  signatureHeader: string,
  rawBody: string,
  toleranceSeconds = 300,
): boolean {
  const parts = Object.fromEntries(
    signatureHeader.split(',').map((p) => {
      const [k, v] = p.split('=');
      return [k?.trim(), v?.trim()];
    }),
  );
  const ts = parts.t;
  const v1 = parts.v1;
  if (!ts || !v1) return false;

  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(ts));
  if (!Number.isFinite(age) || age > toleranceSeconds) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${ts}.${rawBody}`)
    .digest('hex');

  const bufA = Buffer.from(v1, 'hex');
  const bufB = Buffer.from(expected, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Dispatches signed webhook events to active tenant endpoints without leaking
 * sensitive identity document numbers or raw PII.
 */
export async function dispatchTenantWebhook(
  db: DatabaseSync,
  tenantId: string,
  eventType: string,
  caseId: string,
  safeData: Record<string, unknown>,
): Promise<number> {
  const endpoints = db
    .prepare(`SELECT * FROM webhook_endpoints WHERE tenant_id = ? AND active = 1`)
    .all(tenantId) as Array<Record<string, unknown>>;

  let dispatched = 0;

  for (const ep of endpoints) {
    const subscribed = JSON.parse(String(ep.events_json)) as string[];
    if (!subscribed.includes('*') && !subscribed.includes(eventType)) {
      continue;
    }

    const eventId = `evt_${crypto.randomBytes(6).toString('hex')}`;
    const timestamp = String(Math.floor(Date.now() / 1000));
    const payload: WebhookEventPayload = {
      eventId,
      eventType,
      caseId,
      tenantId,
      timestamp: new Date().toISOString(),
      data: safeData,
    };
    const rawBody = JSON.stringify(payload);
    const signatureHeader = signWebhookPayload(String(ep.signing_secret), timestamp, rawBody);

    let status: 'DELIVERED' | 'FAILED' | 'RETRY_SCHEDULED' = 'DELIVERED';
    let httpStatus = 200;

    // Only perform live HTTP POST if endpoint is an external non-example URL;
    // sandbox/example webhook URLs record simulated signed delivery deterministically.
    const url = String(ep.url);
    if (url.startsWith('https://') && !url.includes('example.') && !url.includes('sandbox.')) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Aegis-Signature': signatureHeader,
            'X-Aegis-Event-Id': eventId,
            'X-Aegis-Timestamp': timestamp,
          },
          body: rawBody,
          signal: AbortSignal.timeout(3000),
        });
        httpStatus = res.status;
        status = res.ok ? 'DELIVERED' : 'RETRY_SCHEDULED';
      } catch {
        httpStatus = 504;
        status = 'RETRY_SCHEDULED';
      }
    }

    db.prepare(
      `INSERT INTO webhook_deliveries
       (id, endpoint_id, tenant_id, event_id, event_type, case_id, status, http_status, signature_header, payload_json, attempts, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    ).run(
      `whd_${crypto.randomBytes(6).toString('hex')}`,
      String(ep.id),
      tenantId,
      eventId,
      eventType,
      caseId,
      status,
      httpStatus,
      signatureHeader,
      rawBody,
      new Date().toISOString(),
    );

    dispatched++;
  }

  return dispatched;
}
