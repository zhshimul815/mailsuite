/**
 * Provider delivery-event ingestion (plan §5.7.1).
 *
 *  - Resend webhooks are Svix-signed: HMAC-SHA256 over
 *    "{svix-id}.{svix-timestamp}.{raw-body}" with the base64 key after
 *    the "whsec_" prefix.
 *  - SES notifications arrive via SNS. SNS SignatureVersion 1 uses
 *    RSA-SHA1 (RSASSA-PKCS1-v1_5) — legacy, but that is what SNS sends.
 *
 * Limits of the SNS verifier (best-effort, structurally correct):
 *  - The signing certificate is fetched from SigningCertURL at verify
 *    time (injectable for tests / caching by the caller). Only https
 *    URLs on *.amazonaws.com hosts are accepted, per AWS guidance.
 *  - The X.509 certificate is parsed with a minimal DER walker that
 *    extracts the SubjectPublicKeyInfo; full chain validation against
 *    a trust store is NOT performed (Web Crypto has no X.509 path
 *    validation). Host pinning + signature check is the practical
 *    control here, matching how most SNS consumers verify.
 *  - SignatureVersion 2 (RSA-SHA256) is rejected explicitly rather
 *    than silently mis-verified.
 */

import { base64ToBytes, bytesToBase64, hmacSha256, safeEqual, utf8ToBytes } from './util';

export type DeliveryEventType = 'delivered' | 'bounced' | 'complained' | 'delayed' | 'sent';

export interface DeliveryEvent {
  provider: 'resend' | 'ses';
  providerMessageId: string;
  type: DeliveryEventType;
  detail: string;
  recipients?: string[];
  bounceKind?: 'permanent' | 'transient';
  diagnosticCode?: string;
}

/* ------------------------------------------------------------------ */
/* Resend / Svix                                                       */
/* ------------------------------------------------------------------ */

export interface VerifyResendWebhookInput {
  /** Raw request body (string). Objects are JSON.stringified as a fallback. */
  payload: string | unknown;
  headers: {
    'svix-id'?: string;
    'svix-timestamp'?: string;
    'svix-signature'?: string;
  };
  secret: string;
  nowMs: number;
  /** Max clock skew for the svix timestamp. Default 5 minutes. */
  toleranceMs?: number;
}

export async function verifyResendWebhook(input: VerifyResendWebhookInput): Promise<boolean> {
  const id = input.headers['svix-id'];
  const timestamp = input.headers['svix-timestamp'];
  const signatureHeader = input.headers['svix-signature'];
  if (!id || !timestamp || !signatureHeader || !input.secret) return false;

  const tsSeconds = Number(timestamp);
  if (!Number.isFinite(tsSeconds)) return false;
  const tolerance = input.toleranceMs ?? 5 * 60 * 1000;
  if (Math.abs(input.nowMs - tsSeconds * 1000) > tolerance) return false;

  const secretB64 = input.secret.startsWith('whsec_') ? input.secret.slice('whsec_'.length) : input.secret;
  let key: Uint8Array;
  try {
    key = base64ToBytes(secretB64);
  } catch {
    return false;
  }

  const body = typeof input.payload === 'string' ? input.payload : JSON.stringify(input.payload ?? '');
  const signedContent = `${id}.${timestamp}.${body}`;
  const expected = bytesToBase64(await hmacSha256(key, signedContent));

  // Header format: "v1,<base64> v1,<base64> ..." (multiple during key rotation).
  for (const entry of signatureHeader.split(' ')) {
    const [version, sig] = entry.split(',', 2);
    if (version === 'v1' && sig && safeEqual(sig, expected)) return true;
  }
  return false;
}

const RESEND_EVENT_MAP: Record<string, DeliveryEventType> = {
  'email.sent': 'sent',
  'email.delivered': 'delivered',
  'email.bounced': 'bounced',
  'email.complained': 'complained',
  'email.delivery_delayed': 'delayed',
};

export function parseResendEvent(json: unknown): DeliveryEvent | null {
  if (!json || typeof json !== 'object') return null;
  const obj = json as { type?: string; data?: Record<string, unknown> };
  const type = obj.type ? RESEND_EVENT_MAP[obj.type] : undefined;
  if (!type) return null;
  const data = obj.data ?? {};
  const providerMessageId = typeof data.email_id === 'string' ? data.email_id : '';
  const to = Array.isArray(data.to) ? data.to.filter((x): x is string => typeof x === 'string') : undefined;
  let detail = obj.type ?? type;
  if (type === 'bounced' && data.bounce && typeof data.bounce === 'object') {
    const bounce = data.bounce as { message?: string; type?: string };
    if (bounce.message) detail = bounce.message;
  }
  return {
    provider: 'resend',
    providerMessageId,
    type,
    detail,
    ...(to?.length ? { recipients: to } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* SNS signature verification                                          */
/* ------------------------------------------------------------------ */

interface DerElement {
  tag: number;
  /** Offset of the element content. */
  contentStart: number;
  /** Offset one past the element end. */
  end: number;
}

function readDerElement(buf: Uint8Array, offset: number): DerElement {
  if (offset + 2 > buf.length) throw new Error('DER: truncated');
  const tag = buf[offset];
  let pos = offset + 1;
  // Multi-byte tags are not expected in the structures we walk.
  let length = buf[pos++];
  if (length & 0x80) {
    const numBytes = length & 0x7f;
    if (numBytes === 0 || numBytes > 4) throw new Error('DER: bad length');
    length = 0;
    for (let i = 0; i < numBytes; i++) length = length * 256 + buf[pos++];
  }
  const end = pos + length;
  if (end > buf.length) throw new Error('DER: length overrun');
  return { tag, contentStart: pos, end };
}

function derChildren(buf: Uint8Array, parent: DerElement): DerElement[] {
  const children: DerElement[] = [];
  let pos = parent.contentStart;
  while (pos < parent.end) {
    const child = readDerElement(buf, pos);
    children.push(child);
    pos = child.end;
  }
  return children;
}

/** Extract the SubjectPublicKeyInfo DER bytes from an X.509 certificate. */
export function extractSpkiFromCertificate(certDer: Uint8Array): Uint8Array {
  const cert = readDerElement(certDer, 0); // Certificate SEQUENCE
  const certChildren = derChildren(certDer, cert);
  if (certChildren.length < 1) throw new Error('X.509: empty certificate');
  const tbs = certChildren[0]; // TBSCertificate SEQUENCE
  const fields = derChildren(certDer, tbs);
  // [0] version (optional), serial, signature, issuer, validity, subject, SPKI…
  let idx = 0;
  if (fields[idx]?.tag === 0xa0) idx++; // version [0] EXPLICIT
  idx += 5; // serial, signature alg, issuer, validity, subject
  const spki = fields[idx];
  if (!spki) throw new Error('X.509: SPKI not found');
  // Element start = end of the previous sibling (or the parent's content start).
  const headerStart = idx === 0 ? tbs.contentStart : fields[idx - 1].end;
  return certDer.slice(headerStart, spki.end);
}

function pemToDer(pem: string): Uint8Array {
  const b64 = pem.replace(/-----BEGIN [^-]+-----/g, '').replace(/-----END [^-]+-----/g, '').replace(/\s+/g, '');
  return base64ToBytes(b64);
}

export interface SnsMessage {
  Type: string;
  MessageId: string;
  TopicArn: string;
  Message: string;
  Timestamp: string;
  SignatureVersion: string;
  Signature: string;
  SigningCertURL: string;
  Subject?: string;
  Token?: string;
  SubscribeURL?: string;
  [key: string]: unknown;
}

export interface VerifySnsOptions {
  /** Injectable certificate fetcher (returns PEM text) for tests/caching. */
  certFetch?: (url: string) => Promise<string>;
  fetchFn?: typeof fetch;
}

const SNS_SIGNABLE_KEYS = ['Message', 'MessageId', 'Subject', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'];

export function snsStringToSign(msg: SnsMessage): string {
  const keys = SNS_SIGNABLE_KEYS.filter((k) => msg[k] !== undefined && msg[k] !== null).sort();
  let out = '';
  for (const key of keys) out += `${key}\n${String(msg[key])}\n`;
  return out;
}

export async function verifySnsMessage(
  json: unknown,
  opts: VerifySnsOptions = {},
): Promise<{ ok: boolean; error?: string }> {
  if (!json || typeof json !== 'object') return { ok: false, error: 'not an object' };
  const msg = json as SnsMessage;
  if (msg.SignatureVersion !== '1') {
    return { ok: false, error: `unsupported SignatureVersion ${String(msg.SignatureVersion)} (only "1" / RSA-SHA1)` };
  }
  if (!msg.Signature || !msg.SigningCertURL) return { ok: false, error: 'missing Signature or SigningCertURL' };

  let certUrl: URL;
  try {
    certUrl = new URL(msg.SigningCertURL);
  } catch {
    return { ok: false, error: 'SigningCertURL is not a URL' };
  }
  if (certUrl.protocol !== 'https:' || !certUrl.hostname.endsWith('.amazonaws.com')) {
    return { ok: false, error: 'SigningCertURL must be https on an amazonaws.com host' };
  }

  try {
    const certFetch =
      opts.certFetch ??
      (async (url: string) => {
        const res = await (opts.fetchFn ?? fetch)(url);
        if (!res.ok) throw new Error(`cert fetch HTTP ${res.status}`);
        return res.text();
      });
    const pem = await certFetch(msg.SigningCertURL);
    const spki = extractSpkiFromCertificate(pemToDer(pem));
    const publicKey = await crypto.subtle.importKey(
      'spki',
      spki as BufferSource,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-1' },
      false,
      ['verify'],
    );
    const signature = base64ToBytes(msg.Signature);
    const ok = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      publicKey,
      signature as BufferSource,
      utf8ToBytes(snsStringToSign(msg)) as BufferSource,
    );
    return ok ? { ok: true } : { ok: false, error: 'signature mismatch' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/* ------------------------------------------------------------------ */
/* SES notification parsing                                            */
/* ------------------------------------------------------------------ */

interface SesRecipient {
  emailAddress: string;
  status?: string;
  action?: string;
  diagnosticCode?: string;
}

/**
 * Parse an SES notification. Accepts either the SNS envelope
 * ({ Message: "<json string>", ... }) or the SES event object directly.
 * Returns one event per notification (recipients grouped).
 */
export function parseSesNotification(json: unknown): DeliveryEvent[] {
  if (!json || typeof json !== 'object') return [];
  let event: Record<string, unknown> = json as Record<string, unknown>;

  if (typeof event.Message === 'string' && !event.notificationType && !event.eventType) {
    try {
      event = JSON.parse(event.Message) as Record<string, unknown>;
    } catch {
      return [];
    }
  }

  const kind = (event.notificationType ?? event.eventType) as string | undefined;
  const mail = (event.mail ?? {}) as { messageId?: string };
  const providerMessageId = mail.messageId ?? '';

  const recipientAddresses = (list: SesRecipient[] | undefined): string[] =>
    (list ?? []).map((r) => r.emailAddress).filter(Boolean);

  switch (kind) {
    case 'Bounce': {
      const bounce = (event.bounce ?? {}) as {
        bounceType?: string;
        bounceSubType?: string;
        bouncedRecipients?: SesRecipient[];
      };
      const permanent = bounce.bounceType === 'Permanent';
      return [
        {
          provider: 'ses',
          providerMessageId,
          type: 'bounced',
          bounceKind: permanent ? 'permanent' : 'transient',
          detail: `Bounce (${bounce.bounceType ?? 'unknown'}${bounce.bounceSubType ? `/${bounce.bounceSubType}` : ''})`,
          recipients: recipientAddresses(bounce.bouncedRecipients),
          diagnosticCode: bounce.bouncedRecipients?.find((r) => r.diagnosticCode)?.diagnosticCode,
        },
      ];
    }
    case 'Complaint': {
      const complaint = (event.complaint ?? {}) as {
        complaintFeedbackType?: string;
        complainedRecipients?: SesRecipient[];
      };
      return [
        {
          provider: 'ses',
          providerMessageId,
          type: 'complained',
          detail: `Complaint${complaint.complaintFeedbackType ? ` (${complaint.complaintFeedbackType})` : ''}`,
          recipients: recipientAddresses(complaint.complainedRecipients),
        },
      ];
    }
    case 'Delivery': {
      const delivery = (event.delivery ?? {}) as { recipients?: string[]; smtpResponse?: string };
      return [
        {
          provider: 'ses',
          providerMessageId,
          type: 'delivered',
          detail: delivery.smtpResponse ?? 'Delivered',
          recipients: delivery.recipients ?? [],
        },
      ];
    }
    case 'DeliveryDelay': {
      const delay = (event.deliveryDelay ?? {}) as {
        delayType?: string;
        delayedRecipients?: SesRecipient[];
      };
      return [
        {
          provider: 'ses',
          providerMessageId,
          type: 'delayed',
          detail: `Delivery delay${delay.delayType ? ` (${delay.delayType})` : ''}`,
          recipients: recipientAddresses(delay.delayedRecipients),
          diagnosticCode: delay.delayedRecipients?.find((r) => r.diagnosticCode)?.diagnosticCode,
        },
      ];
    }
    default:
      return [];
  }
}
