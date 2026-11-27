/**
 * MIME parsing (postal-mime) and a hand-written raw MIME builder.
 *
 * parseMime is used by the inbound Queue consumer. buildRawMime is used by
 * the SES raw send path and for .eml storage of outbound mail.
 */

import PostalMime from 'postal-mime';
import type { MailAddress, OutboundMail, ParsedMail } from './types';
import { base64ToBytes, bytesToBase64, utf8ToBytes, wrapBase64 } from './util';

/* ------------------------------------------------------------------ */
/* Parsing                                                             */
/* ------------------------------------------------------------------ */

interface PostalAddress {
  name?: string;
  address?: string;
  group?: PostalAddress[];
}

function normaliseAddresses(list: PostalAddress[] | undefined): MailAddress[] {
  if (!list) return [];
  const out: MailAddress[] = [];
  const push = (entry: PostalAddress) => {
    if (entry.group?.length) {
      for (const member of entry.group) push(member);
      return;
    }
    const address = (entry.address ?? '').trim().toLowerCase();
    if (!address) return;
    const name = (entry.name ?? '').trim();
    out.push(name ? { name, address } : { address });
  };
  for (const entry of list) push(entry);
  return out;
}

/** "<a@b> <c@d>" / "a@b, c@d" / string[] → bare ids, oldest first. */
export function splitReferences(raw: string | string[] | undefined | null): string[] {
  if (!raw) return [];
  const text = Array.isArray(raw) ? raw.join(' ') : raw;
  const ids: string[] = [];
  const re = /<([^<>\s]+)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) ids.push(m[1]);
  if (ids.length === 0) {
    for (const token of text.split(/[\s,]+/)) {
      const t = token.trim();
      if (t) ids.push(t);
    }
  }
  return ids;
}

export function stripAngleBrackets(value: string | undefined | null): string {
  if (!value) return '';
  const m = /<([^<>]+)>/.exec(value);
  return (m ? m[1] : value).trim();
}

export async function parseMime(raw: Uint8Array | string): Promise<ParsedMail> {
  const parser = new PostalMime();
  const email = await parser.parse(typeof raw === 'string' ? utf8ToBytes(raw) : raw);

  const attachments = (email.attachments ?? []).map((att) => {
    let content: Uint8Array;
    if (att.content instanceof ArrayBuffer) content = new Uint8Array(att.content);
    else if (att.content instanceof Uint8Array) content = att.content;
    else if (typeof att.content === 'string' && att.encoding === 'base64') content = base64ToBytes(att.content);
    else if (typeof att.content === 'string') content = utf8ToBytes(att.content);
    else content = new Uint8Array(0);
    return {
      filename: att.filename || 'attachment',
      contentType: att.mimeType || 'application/octet-stream',
      size: content.byteLength,
      content,
    };
  });

  const dateMs = email.date ? Date.parse(email.date) : NaN;

  return {
    messageId: stripAngleBrackets(email.messageId),
    inReplyTo: email.inReplyTo ? stripAngleBrackets(email.inReplyTo) || null : null,
    references: splitReferences(email.references as string | string[] | undefined),
    fromName: (email.from?.name ?? '').trim(),
    fromAddress: (email.from?.address ?? '').trim().toLowerCase(),
    to: normaliseAddresses(email.to as PostalAddress[] | undefined),
    cc: normaliseAddresses(email.cc as PostalAddress[] | undefined),
    subject: (email.subject ?? '').trim(),
    dateMs: Number.isNaN(dateMs) ? null : dateMs,
    text: email.text ?? '',
    html: email.html ?? '',
    attachments,
  };
}

/* ------------------------------------------------------------------ */
/* Raw MIME building                                                   */
/* ------------------------------------------------------------------ */

const CRLF = '\r\n';

function isAscii(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 0x7e) return false;
  return true;
}

/**
 * RFC 2047 encoded-word for a header value. ASCII printable values pass
 * through unchanged; anything else is UTF-8 base64, chunked so each
 * encoded-word stays within the 75-char limit.
 */
export function encodeHeaderWord(value: string): string {
  if (isAscii(value) && !value.includes('=?')) return value;
  const bytes = utf8ToBytes(value);
  const words: string[] = [];
  // 45 bytes → 60 base64 chars → word length 72 ≤ 75.
  for (let i = 0; i < bytes.length; i += 45) {
    words.push(`=?UTF-8?B?${bytesToBase64(bytes.subarray(i, i + 45))}?=`);
  }
  return words.join(`${CRLF} `);
}

/** Format one address: `Name <addr>` with quoting / encoding as needed. */
export function formatAddress(address: string, name?: string): string {
  const addr = address.trim();
  if (!name) return addr;
  const trimmed = name.trim();
  if (!trimmed) return addr;
  if (!isAscii(trimmed)) return `${encodeHeaderWord(trimmed)} <${addr}>`;
  if (/["\\,;:<>@[\]()]/.test(trimmed)) {
    return `"${trimmed.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}" <${addr}>`;
  }
  return `${trimmed} <${addr}>`;
}

function formatDate(dateMs: number): string {
  // "Thu, 01 Jan 1970 00:00:00 GMT" is valid RFC 5322 date-time.
  return new Date(dateMs).toUTCString().replace('GMT', '+0000');
}

function makeBoundary(seed: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `----=_MailSuite_${seed}_${rand}`;
}

function encodeBodyPart(content: string, contentType: string): { headers: string[]; body: string } {
  const headers = [`Content-Type: ${contentType}; charset=UTF-8`, 'Content-Transfer-Encoding: base64'];
  return { headers, body: wrapBase64(bytesToBase64(utf8ToBytes(content))) };
}

function encodeFilename(name: string): string {
  if (isAscii(name) && !/[";]/.test(name)) return `filename="${name}"`;
  const fallback = name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'");
  const encoded = encodeURIComponent(name).replace(/'/g, '%27').replace(/\(/g, '%28').replace(/\)/g, '%29');
  return `filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export type RawMimeMail = OutboundMail & { messageId: string; dateMs: number };

/**
 * Build a complete RFC 5322 / MIME message (CRLF line endings).
 * Structure: multipart/mixed (when attachments) wrapping a
 * multipart/alternative (when both bodies) or a single body part.
 */
export function buildRawMime(mail: RawMimeMail): string {
  const headers: string[] = [];
  headers.push(`From: ${formatAddress(mail.from, mail.fromName)}`);
  headers.push(`To: ${mail.to.map((a) => formatAddress(a)).join(', ')}`);
  if (mail.cc?.length) headers.push(`Cc: ${mail.cc.map((a) => formatAddress(a)).join(', ')}`);
  headers.push(`Subject: ${encodeHeaderWord(mail.subject)}`);
  headers.push(`Date: ${formatDate(mail.dateMs)}`);
  const messageId = mail.messageId.includes('<') ? mail.messageId : `<${mail.messageId}>`;
  headers.push(`Message-ID: ${messageId}`);
  headers.push('MIME-Version: 1.0');

  // Caller headers (In-Reply-To, References, custom) — never duplicate the
  // structural headers built above.
  const reserved = new Set(['from', 'to', 'cc', 'bcc', 'subject', 'date', 'message-id', 'mime-version', 'content-type', 'content-transfer-encoding']);
  if (mail.headers) {
    for (const [key, value] of Object.entries(mail.headers)) {
      if (reserved.has(key.toLowerCase())) continue;
      headers.push(`${key}: ${encodeHeaderWord(value)}`);
    }
  }

  const text = mail.text ?? '';
  const html = mail.html ?? '';
  const hasText = text.length > 0;
  const hasHtml = html.length > 0;

  let bodyEntity: { headers: string[]; body: string };

  if (hasText && hasHtml) {
    const alt = makeBoundary('alt');
    const textPart = encodeBodyPart(text, 'text/plain');
    const htmlPart = encodeBodyPart(html, 'text/html');
    bodyEntity = {
      headers: [`Content-Type: multipart/alternative; boundary="${alt}"`],
      body: [
        `--${alt}`,
        ...textPart.headers,
        '',
        textPart.body,
        `--${alt}`,
        ...htmlPart.headers,
        '',
        htmlPart.body,
        `--${alt}--`,
      ].join(CRLF),
    };
  } else if (hasHtml) {
    bodyEntity = encodeBodyPart(html, 'text/html');
  } else {
    bodyEntity = encodeBodyPart(text, 'text/plain');
  }

  const attachments = mail.attachments ?? [];
  let entity: { headers: string[]; body: string };
  if (attachments.length > 0) {
    const mixed = makeBoundary('mixed');
    const parts: string[] = [`--${mixed}`, ...bodyEntity.headers, '', bodyEntity.body];
    for (const att of attachments) {
      parts.push(
        `--${mixed}`,
        `Content-Type: ${att.contentType || 'application/octet-stream'}`,
        'Content-Transfer-Encoding: base64',
        `Content-Disposition: attachment; ${encodeFilename(att.filename || 'attachment')}`,
        '',
        wrapBase64(att.contentBase64.replace(/\s+/g, '')),
      );
    }
    parts.push(`--${mixed}--`);
    entity = {
      headers: [`Content-Type: multipart/mixed; boundary="${mixed}"`],
      body: parts.join(CRLF),
    };
  } else {
    entity = bodyEntity;
  }

  return [...headers, ...entity.headers, '', entity.body, ''].join(CRLF);
}
