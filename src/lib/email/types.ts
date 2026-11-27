/**
 * Core email types for MailSuite.
 *
 * Everything in src/lib/email is Workers-safe: no Node-only APIs, only
 * Web Crypto / fetch / standard Web platform globals.
 */

export interface MailAddress {
  name?: string;
  address: string;
}

export interface ParsedAttachment {
  filename: string;
  contentType: string;
  size: number;
  content: Uint8Array;
}

export interface ParsedMail {
  /** Message-ID without angle brackets, '' when absent. */
  messageId: string;
  /** In-Reply-To Message-ID without angle brackets, null when absent. */
  inReplyTo: string | null;
  /** References Message-IDs (no angle brackets), oldest first. */
  references: string[];
  fromName: string;
  fromAddress: string;
  to: MailAddress[];
  cc: MailAddress[];
  subject: string;
  /** Epoch milliseconds parsed from the Date header, or null. */
  dateMs: number | null;
  text: string;
  html: string;
  attachments: ParsedAttachment[];
}

export interface OutboundAttachment {
  filename: string;
  contentType: string;
  contentBase64: string;
}

export interface OutboundMail {
  /** Bare sender address, e.g. "alice@example.com". */
  from: string;
  fromName?: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  html?: string;
  text?: string;
  /** Extra headers, e.g. Message-ID, In-Reply-To, References. */
  headers?: Record<string, string>;
  attachments?: OutboundAttachment[];
}

export interface ProviderSendResult {
  providerMessageId: string;
}

/**
 * Error thrown by sending providers. `userMessage` is safe to show in the
 * UI; `raw` keeps the provider's own detail for the send log (never secrets).
 */
export class ProviderError extends Error {
  readonly userMessage: string;
  readonly raw: string;
  readonly status?: number;

  constructor(userMessage: string, raw?: unknown, status?: number) {
    const rawText =
      raw === undefined || raw === null
        ? ''
        : typeof raw === 'string'
          ? raw
          : safeStringify(raw);
    super(rawText ? `${userMessage}: ${rawText}` : userMessage);
    this.name = 'ProviderError';
    this.userMessage = userMessage;
    this.raw = rawText;
    this.status = status;
  }
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** DNS record the setup wizard must create / verify for a provider. */
export interface DnsRecord {
  type: 'TXT' | 'CNAME' | 'MX';
  /** Host name (relative to the domain, or the fully qualified name). */
  name: string;
  value: string;
  priority?: number;
  note?: string;
}

export interface ProviderLimits {
  daily?: number;
  monthly?: number;
  note: string;
}

export interface ProviderValidation {
  ok: boolean;
  errors: string[];
}

/** Minimal shape of the Cloudflare `send_email` binding we depend on. */
export interface SendEmailBinding {
  send(message: Record<string, unknown>): Promise<{ messageId: string }>;
}

export type FetchFn = typeof fetch;

/** Per-call context: injectable fetch / clock / bindings for tests. */
export interface SendContext {
  fetchFn?: FetchFn;
  nowMs?: number;
  /** Generated Message-ID to use (SES raw path); generated when absent. */
  messageId?: string;
  sendEmailBinding?: SendEmailBinding;
}
