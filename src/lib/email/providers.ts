/**
 * Outbound sending providers (plan §5.7): Resend, Amazon SES, Cloudflare
 * Email Sending — behind one interface, plus a registry.
 *
 * All network calls go through an injectable fetch (SendContext.fetchFn,
 * defaulting to global fetch) so tests never touch the network.
 */

import { buildRawMime, formatAddress } from './parse';
import type {
  DnsRecord,
  OutboundMail,
  ProviderLimits,
  ProviderSendResult,
  ProviderValidation,
  SendContext,
} from './types';
import { ProviderError } from './types';
import { bytesToBase64, hmacSha256, sha256Hex, utf8ToBytes } from './util';

export interface SendingProvider<Config = never> {
  id: string;
  validateConfig(cfg: Config, ctx?: SendContext): Promise<ProviderValidation>;
  send(cfg: Config, mail: OutboundMail, ctx?: SendContext): Promise<ProviderSendResult>;
  requiredDns(domain: string, cfg: Config): DnsRecord[];
  limits(): ProviderLimits;
}

function fetchOf(ctx?: SendContext): typeof fetch {
  return ctx?.fetchFn ?? fetch;
}

async function responseDetail(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 2000);
  } catch {
    return `HTTP ${res.status}`;
  }
}

/* ------------------------------------------------------------------ */
/* Resend                                                              */
/* ------------------------------------------------------------------ */

export interface ResendConfig {
  apiKey: string;
  /** Domain the key sends from (informational; Resend verifies server-side). */
  domain?: string;
  /** DKIM TXT value issued by Resend for the domain, when known. */
  dkimValue?: string;
}

export const ResendProvider: SendingProvider<ResendConfig> = {
  id: 'resend',

  async validateConfig(cfg, ctx) {
    const errors: string[] = [];
    if (!cfg?.apiKey?.trim()) errors.push('Resend API key is missing.');
    if (errors.length) return { ok: false, errors };
    try {
      const res = await fetchOf(ctx)('https://api.resend.com/domains', {
        headers: { Authorization: `Bearer ${cfg.apiKey}` },
      });
      if (!res.ok) {
        errors.push(
          res.status === 401
            ? 'Resend rejected the API key (401). Check the key and try again.'
            : `Resend domain check failed (HTTP ${res.status}): ${await responseDetail(res)}`,
        );
      }
    } catch (err) {
      errors.push(`Could not reach Resend: ${err instanceof Error ? err.message : String(err)}`);
    }
    return { ok: errors.length === 0, errors };
  },

  async send(cfg, mail, ctx) {
    if (!cfg?.apiKey?.trim()) throw new ProviderError('Resend is not configured.', 'missing apiKey');
    const body: Record<string, unknown> = {
      from: formatAddress(mail.from, mail.fromName),
      to: [...mail.to],
      subject: mail.subject,
    };
    if (mail.cc?.length) body.cc = [...mail.cc];
    if (mail.bcc?.length) body.bcc = [...mail.bcc];
    if (mail.html) body.html = mail.html;
    if (mail.text) body.text = mail.text;
    if (mail.headers && Object.keys(mail.headers).length) body.headers = mail.headers;
    if (mail.attachments?.length) {
      body.attachments = mail.attachments.map((a) => ({ filename: a.filename, content: a.contentBase64 }));
    }
    let res: Response;
    try {
      res = await fetchOf(ctx)('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    } catch (err) {
      throw new ProviderError('Could not reach Resend.', err instanceof Error ? err.message : String(err));
    }
    if (!res.ok) {
      const detail = await responseDetail(res);
      throw new ProviderError(`Resend could not send this message (HTTP ${res.status}).`, detail, res.status);
    }
    const json = (await res.json().catch(() => null)) as { id?: string } | null;
    if (!json?.id) throw new ProviderError('Resend accepted the request but returned no message id.', json);
    return { providerMessageId: json.id };
  },

  requiredDns(domain, cfg) {
    return [
      {
        type: 'TXT',
        name: 'resend._domainkey',
        value: cfg?.dkimValue ?? '<provided by Resend>',
        note: 'DKIM key issued by Resend for this domain (Domains → DNS Records in Resend).',
      },
      {
        type: 'TXT',
        name: '@',
        value: 'v=spf1 include:_spf.resend.com ~all',
        note: `SPF for ${domain} — merge the include into the single existing SPF record if one exists.`,
      },
      {
        type: 'MX',
        name: 'send',
        value: 'feedback-smtp.us-east-1.amazonses.com',
        priority: 10,
        note: 'Return-path / bounce handling for the send subdomain (Resend pattern).',
      },
      {
        type: 'TXT',
        name: 'send',
        value: 'v=spf1 include:amazonses.com ~all',
        note: 'SPF for the send subdomain used as the Resend return path.',
      },
    ];
  },

  limits() {
    return { daily: 100, monthly: 3000, note: 'Resend free tier: 100 emails/day, 3,000/month. Paid plans raise both.' };
  },
};

/* ------------------------------------------------------------------ */
/* Amazon SES (SigV4 signed by hand)                                   */
/* ------------------------------------------------------------------ */

export interface SesConfig {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  fromArn?: string;
  sessionToken?: string;
  /** The 3 Easy DKIM tokens issued by SES for the domain, when known. */
  dkimTokens?: string[];
}

const textEncoder = new TextEncoder();

function amzDate(nowMs: number): { amz: string; day: string } {
  const d = new Date(nowMs);
  const p = (n: number) => String(n).padStart(2, '0');
  const day = `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
  const amz = `${day}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  return { amz, day };
}

export interface SigV4Input {
  method: string;
  url: string;
  body?: string;
  region: string;
  service: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  nowMs: number;
  extraHeaders?: Record<string, string>;
}

export interface SigV4Output {
  headers: Record<string, string>;
  canonicalRequest: string;
  stringToSign: string;
  signature: string;
}

/**
 * AWS Signature Version 4 signing, implemented on Web Crypto.
 * Exported for tests: a fixed input + fixed clock must always produce
 * the same canonical request / signature.
 */
export async function signSigV4(input: SigV4Input): Promise<SigV4Output> {
  const url = new URL(input.url);
  const body = input.body ?? '';
  const payloadHash = await sha256Hex(body);
  const { amz, day } = amzDate(input.nowMs);

  const headers = new Map<string, string>();
  headers.set('host', url.host);
  headers.set('x-amz-date', amz);
  if (input.sessionToken) headers.set('x-amz-security-token', input.sessionToken);
  for (const [k, v] of Object.entries(input.extraHeaders ?? {})) headers.set(k.toLowerCase(), v.trim());

  const sortedKeys = [...headers.keys()].sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headers.get(k)}`).join('\n') + '\n';
  const signedHeaders = sortedKeys.join(';');

  const queryPairs = [...url.searchParams.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const canonicalQuery = queryPairs
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const canonicalRequest = [
    input.method.toUpperCase(),
    url.pathname || '/',
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const scope = `${day}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amz, scope, await sha256Hex(canonicalRequest)].join('\n');

  const kDate = await hmacSha256(utf8ToBytes(`AWS4${input.secretAccessKey}`), day);
  const kRegion = await hmacSha256(kDate, input.region);
  const kService = await hmacSha256(kRegion, input.service);
  const kSigning = await hmacSha256(kService, 'aws4_request');
  const signatureBytes = await hmacSha256(kSigning, stringToSign);
  const signature = [...signatureBytes].map((b) => b.toString(16).padStart(2, '0')).join('');

  const outHeaders: Record<string, string> = {};
  for (const k of sortedKeys) outHeaders[k] = headers.get(k)!;
  outHeaders['Authorization'] =
    `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return { headers: outHeaders, canonicalRequest, stringToSign, signature };
}

function sesEndpoint(cfg: SesConfig): string {
  return `https://email.${cfg.region}.amazonaws.com`;
}

async function sesSignedFetch(
  cfg: SesConfig,
  method: string,
  path: string,
  body: string | undefined,
  ctx?: SendContext,
): Promise<Response> {
  const { headers } = await signSigV4({
    method,
    url: `${sesEndpoint(cfg)}${path}`,
    body,
    region: cfg.region,
    service: 'ses',
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    sessionToken: cfg.sessionToken,
    nowMs: ctx?.nowMs ?? Date.now(),
    extraHeaders: body ? { 'content-type': 'application/json' } : undefined,
  });
  return fetchOf(ctx)(`${sesEndpoint(cfg)}${path}`, { method, headers, body });
}

function messageIdFor(mail: OutboundMail, ctx?: SendContext): string {
  const fromHeaders = mail.headers?.['Message-ID'] ?? mail.headers?.['Message-Id'];
  if (fromHeaders) return fromHeaders.replace(/[<>]/g, '');
  if (ctx?.messageId) return ctx.messageId.replace(/[<>]/g, '');
  const domain = mail.from.includes('@') ? mail.from.slice(mail.from.lastIndexOf('@') + 1) : 'localhost';
  const rand = bytesToBase64(crypto.getRandomValues(new Uint8Array(12))).replace(/[^a-zA-Z0-9]/g, '');
  return `${Date.now().toString(36)}.${rand}@${domain}`;
}

export const SesProvider: SendingProvider<SesConfig> = {
  id: 'ses',

  async validateConfig(cfg, ctx) {
    const errors: string[] = [];
    if (!cfg?.accessKeyId?.trim()) errors.push('SES access key ID is missing.');
    if (!cfg?.secretAccessKey?.trim()) errors.push('SES secret access key is missing.');
    if (!cfg?.region?.trim()) errors.push('SES region is missing.');
    if (errors.length) return { ok: false, errors };
    try {
      const res = await sesSignedFetch(cfg, 'GET', '/v2/email/account', undefined, ctx);
      if (!res.ok) {
        errors.push(`SES account check failed (HTTP ${res.status}): ${await responseDetail(res)}`);
      }
    } catch (err) {
      errors.push(`Could not reach SES: ${err instanceof Error ? err.message : String(err)}`);
    }
    return { ok: errors.length === 0, errors };
  },

  async send(cfg, mail, ctx) {
    if (!cfg?.accessKeyId || !cfg?.secretAccessKey || !cfg?.region) {
      throw new ProviderError('Amazon SES is not configured.', 'missing accessKeyId/secretAccessKey/region');
    }
    const useRaw = (mail.attachments?.length ?? 0) > 0;
    let payload: Record<string, unknown>;
    if (useRaw) {
      const raw = buildRawMime({
        ...mail,
        messageId: messageIdFor(mail, ctx),
        dateMs: ctx?.nowMs ?? Date.now(),
      });
      payload = {
        FromEmailAddress: mail.from,
        Destination: {
          ToAddresses: mail.to,
          ...(mail.cc?.length ? { CcAddresses: mail.cc } : {}),
          ...(mail.bcc?.length ? { BccAddresses: mail.bcc } : {}),
        },
        Content: { Raw: { Data: bytesToBase64(textEncoder.encode(raw)) } },
      };
      if (cfg.fromArn) payload.FromEmailAddressIdentityArn = cfg.fromArn;
    } else {
      const body: Record<string, unknown> = {};
      if (mail.html) body.Html = { Data: mail.html, Charset: 'UTF-8' };
      if (mail.text) body.Text = { Data: mail.text, Charset: 'UTF-8' };
      if (!body.Html && !body.Text) body.Text = { Data: '', Charset: 'UTF-8' };
      payload = {
        FromEmailAddress: cfg.fromArn ?? mail.from,
        Destination: {
          ToAddresses: mail.to,
          ...(mail.cc?.length ? { CcAddresses: mail.cc } : {}),
          ...(mail.bcc?.length ? { BccAddresses: mail.bcc } : {}),
        },
        Content: {
          Simple: {
            Subject: { Data: mail.subject, Charset: 'UTF-8' },
            Body: body,
          },
        },
      };
      // SESv2 Simple content supports a Headers array (Message-ID etc.).
      const extra = Object.entries(mail.headers ?? {}).map(([Name, Value]) => ({ Name, Value }));
      if (extra.length) {
        (payload.Content as { Simple: Record<string, unknown> }).Simple.Headers = extra;
      }
    }

    let res: Response;
    try {
      res = await sesSignedFetch(cfg, 'POST', '/v2/email/outbound-emails', JSON.stringify(payload), ctx);
    } catch (err) {
      throw new ProviderError('Could not reach Amazon SES.', err instanceof Error ? err.message : String(err));
    }
    if (!res.ok) {
      const detail = await responseDetail(res);
      throw new ProviderError(`Amazon SES could not send this message (HTTP ${res.status}).`, detail, res.status);
    }
    const json = (await res.json().catch(() => null)) as { MessageId?: string } | null;
    return { providerMessageId: json?.MessageId ?? '' };
  },

  requiredDns(domain, cfg) {
    const tokens = cfg?.dkimTokens?.length === 3 ? cfg.dkimTokens : ['<token1>', '<token2>', '<token3>'];
    const records: DnsRecord[] = tokens.map((token) => ({
      type: 'CNAME' as const,
      name: `${token}._domainkey`,
      value: `${token}.dkim.amazonses.com`,
      note: 'SES Easy DKIM — one of the 3 CNAMEs SES issues for the domain identity.',
    }));
    records.push(
      {
        type: 'TXT',
        name: '@',
        value: 'v=spf1 include:amazonses.com ~all',
        note: `SPF for ${domain} — merge the include into the single existing SPF record if one exists.`,
      },
      {
        type: 'MX',
        name: 'mail',
        value: `feedback-smtp.${cfg?.region || '<region>'}.amazonses.com`,
        priority: 10,
        note: 'Custom MAIL FROM subdomain (mail.<domain>): bounce handling + SPF alignment.',
      },
      {
        type: 'TXT',
        name: 'mail',
        value: 'v=spf1 include:amazonses.com ~all',
        note: 'SPF for the custom MAIL FROM subdomain.',
      },
    );
    return records;
  },

  limits() {
    return {
      daily: 200,
      note: 'SES sandbox by default: 200/day and verified recipients only. Request production access in the SES console to lift both.',
    };
  },
};

/* ------------------------------------------------------------------ */
/* Cloudflare Email Sending                                            */
/* ------------------------------------------------------------------ */

export interface CloudflareConfig {
  /** Informational only — the binding does the work. */
  domain?: string;
}

export const CloudflareProvider: SendingProvider<CloudflareConfig> = {
  id: 'cloudflare',

  async validateConfig(_cfg, ctx) {
    const errors: string[] = [];
    if (!ctx?.sendEmailBinding) {
      errors.push('The send_email binding is not available on this Worker. Add the binding and use a Workers Paid plan.');
    }
    return { ok: errors.length === 0, errors };
  },

  async send(_cfg, mail, ctx) {
    const binding = ctx?.sendEmailBinding;
    if (!binding) {
      throw new ProviderError(
        'Cloudflare Email Sending is not available (no send_email binding).',
        'sendEmailBinding missing in send context',
      );
    }
    const message: Record<string, unknown> = {
      from: mail.fromName ? { email: mail.from, name: mail.fromName } : { email: mail.from },
      to: [...mail.to],
      subject: mail.subject,
    };
    if (mail.cc?.length) message.cc = [...mail.cc];
    if (mail.bcc?.length) message.bcc = [...mail.bcc];
    if (mail.html) message.html = mail.html;
    if (mail.text) message.text = mail.text;
    if (mail.headers && Object.keys(mail.headers).length) message.headers = mail.headers;
    // Note: the Workers Email Sending binding has no attachment support in
    // this message format; attachments require the SES/Resend providers.
    if (mail.attachments?.length) {
      throw new ProviderError(
        'Cloudflare Email Sending does not support attachments here. Switch this domain to Resend or SES for attachments.',
        'attachments present for cloudflare provider',
      );
    }
    try {
      const result = await binding.send(message);
      return { providerMessageId: result.messageId };
    } catch (err) {
      throw new ProviderError('Cloudflare Email Sending failed.', err instanceof Error ? err.message : String(err));
    }
  },

  requiredDns(domain) {
    return [
      {
        type: 'TXT',
        name: '@',
        value: '<provided by Cloudflare>',
        note: `SPF/DKIM records for ${domain} are issued when the domain is onboarded to Cloudflare Email Sending; the wizard writes exactly what Cloudflare returns.`,
      },
    ];
  },

  limits() {
    return { note: 'Requires a Workers Paid plan ($5/mo). Message limits follow the Email Sending quota on the account.' };
  },
};

/* ------------------------------------------------------------------ */
/* Registry                                                            */
/* ------------------------------------------------------------------ */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const REGISTRY = new Map<string, SendingProvider<any>>([
  [ResendProvider.id, ResendProvider],
  [SesProvider.id, SesProvider],
  [CloudflareProvider.id, CloudflareProvider],
]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getProvider(id: string): SendingProvider<any> | undefined {
  return REGISTRY.get(id);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function listProviders(): SendingProvider<any>[] {
  return [...REGISTRY.values()];
}
