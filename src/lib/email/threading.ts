/**
 * Thread resolution + inbound spam scoring. Pure functions, no I/O:
 * the caller supplies the lookups (D1 in production, maps in tests).
 */

/* ------------------------------------------------------------------ */
/* Subject normalisation                                               */
/* ------------------------------------------------------------------ */

/**
 * Normalise a subject for thread fallback matching:
 *  - strip leading list tags like "[dev-list]"
 *  - strip chains of Re:/Fw:/Fwd: prefixes (also "Re[2]:" style)
 *  - collapse whitespace, lowercase
 */
export function normalizeSubject(subject: string): string {
  let s = (subject ?? '').trim();
  // Repeatedly strip list tags and reply/forward prefixes in any order.
  let changed = true;
  while (changed) {
    changed = false;
    const tag = /^\[[^\]]*\]\s*/.exec(s);
    if (tag) {
      s = s.slice(tag[0].length);
      changed = true;
      continue;
    }
    const prefix = /^(re|fw|fwd)(\[\d+\])?\s*:\s*/i.exec(s);
    if (prefix) {
      s = s.slice(prefix[0].length);
      changed = true;
    }
  }
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

/* ------------------------------------------------------------------ */
/* Thread key resolution                                               */
/* ------------------------------------------------------------------ */

export type ThreadResolutionSource = 'references' | 'in-reply-to' | 'subject' | 'new';

export interface ThreadResolution {
  /** Existing thread id, or null when a new thread must be created. */
  threadId: string | null;
  source: ThreadResolutionSource;
  /** The Message-ID that matched, when source is references/in-reply-to. */
  matchedMessageId?: string;
}

export interface ResolveThreadKeyInput {
  references: string[];
  inReplyTo: string | null;
  /** Already-normalised subject (see normalizeSubject). */
  subjectNorm: string;
  mailboxId: string;
  /** Returns the thread id owning this Message-ID in this mailbox, or null. */
  lookup: (messageId: string) => string | null;
  /** Weak fallback: find a thread by normalised subject in this mailbox. */
  subjectFallback: () => string | null;
}

/**
 * Plan §5.2 resolution order:
 *  1. Last (most recent) References id that exists in this mailbox.
 *  2. In-Reply-To match.
 *  3. Normalised-subject fallback (weak; caller scopes it, e.g. 90 days).
 *  4. New thread (threadId: null).
 *
 * `mailboxId` is part of the contract: both lookups must be scoped to it.
 * References are walked newest → oldest because the tail of the chain is
 * the immediate parent — its thread is the right one even if an older
 * ancestor was imported into a different thread.
 */
export function resolveThreadKey(input: ResolveThreadKeyInput): ThreadResolution {
  void input.mailboxId; // scoping is the lookups' job; kept for the contract
  void input.subjectNorm;

  for (let i = input.references.length - 1; i >= 0; i--) {
    const ref = input.references[i];
    if (!ref) continue;
    const threadId = input.lookup(ref);
    if (threadId) return { threadId, source: 'references', matchedMessageId: ref };
  }

  if (input.inReplyTo) {
    const threadId = input.lookup(input.inReplyTo);
    if (threadId) return { threadId, source: 'in-reply-to', matchedMessageId: input.inReplyTo };
  }

  const bySubject = input.subjectFallback();
  if (bySubject) return { threadId: bySubject, source: 'subject' };

  return { threadId: null, source: 'new' };
}

/* ------------------------------------------------------------------ */
/* Spam scoring                                                        */
/* ------------------------------------------------------------------ */

export interface SpamScoreInput {
  fromAddress: string;
  text: string;
  html: string;
  /** Addresses or "@domain" entries. */
  blocklist: string[];
  allowlist: string[];
}

export interface SpamScore {
  score: number;
  folder: 'inbox' | 'spam';
  reasons: string[];
}

/** Score at/above this goes to spam. */
export const SPAM_THRESHOLD = 50;

function listMatch(list: string[], address: string): boolean {
  const addr = address.trim().toLowerCase();
  const domain = addr.includes('@') ? addr.slice(addr.lastIndexOf('@') + 1) : '';
  for (const raw of list) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === addr) return true;
    if (entry.startsWith('@') && entry.slice(1) === domain) return true;
    if (!entry.includes('@') && entry === domain) return true;
  }
  return false;
}

const SPAM_PHRASES = [
  'free money',
  'make money fast',
  'you have won',
  "you've won",
  'lottery winner',
  'claim your prize',
  'viagra',
  'cialis',
  'crypto giveaway',
  'double your bitcoin',
  'urgent wire transfer',
  'nigerian prince',
  'risk-free investment',
  'guaranteed income',
  'act now!!!',
  'limited time offer',
  'dear beneficiary',
  'inheritance fund',
];

const SHORTENER_HOSTS = ['bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'rb.gy', 'is.gd', 'cutt.ly'];

/**
 * Lightweight heuristic scorer (plan §5.8 — explicitly NOT a trained
 * classifier; Cloudflare Email Routing does the upstream filtering).
 *
 * Rules:
 *  - Allowlist match short-circuits: score 0, inbox.
 *  - Blocklist match: +100 (spam on its own).
 *  - Each known spam phrase in subject-less body text: +15 (max +45).
 *  - Links: >5 links +10, >10 links +20 more; link shortener +15 each (max +30).
 *  - HTML present but (almost) no plain text: +15.
 *  - ALL-CAPS run: ≥20 consecutive caps chars in text: +10.
 *  - Excessive exclamation marks (≥4): +10.
 *  - Text shorter than 20 chars with an image-only HTML body: +10.
 * Folder is 'spam' when score ≥ 50.
 */
export function spamScore(input: SpamScoreInput): SpamScore {
  const reasons: string[] = [];
  const from = (input.fromAddress ?? '').toLowerCase();

  if (listMatch(input.allowlist, from)) {
    return { score: 0, folder: 'inbox', reasons: ['sender-allowlisted'] };
  }

  let score = 0;
  if (listMatch(input.blocklist, from)) {
    score += 100;
    reasons.push('sender-blocklisted');
  }

  const text = input.text ?? '';
  const html = input.html ?? '';
  const lower = `${text}\n${html}`.toLowerCase();

  let phraseHits = 0;
  for (const phrase of SPAM_PHRASES) {
    if (lower.includes(phrase)) phraseHits++;
  }
  if (phraseHits > 0) {
    const pts = Math.min(45, phraseHits * 15);
    score += pts;
    reasons.push(`spam-phrases:${phraseHits}`);
  }

  const linkCount = (html.match(/<a\s[^>]*href=/gi) ?? []).length + (text.match(/https?:\/\//gi) ?? []).length;
  if (linkCount > 10) {
    score += 30;
    reasons.push(`many-links:${linkCount}`);
  } else if (linkCount > 5) {
    score += 10;
    reasons.push(`many-links:${linkCount}`);
  }

  let shortenerHits = 0;
  for (const host of SHORTENER_HOSTS) if (lower.includes(host)) shortenerHits++;
  if (shortenerHits > 0) {
    score += Math.min(30, shortenerHits * 15);
    reasons.push(`link-shortener:${shortenerHits}`);
  }

  const plainFromHtml = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (html && text.trim().length < 20 && plainFromHtml.length < 20) {
    score += 15;
    reasons.push('html-with-almost-no-text');
    if (/<img\b/i.test(html)) {
      score += 10;
      reasons.push('image-only-body');
    }
  }

  if (/[A-Z]{20,}/.test(text)) {
    score += 10;
    reasons.push('all-caps-run');
  }

  const bangs = (text.match(/!/g) ?? []).length;
  if (bangs >= 4) {
    score += 10;
    reasons.push(`excessive-exclamation:${bangs}`);
  }

  return { score, folder: score >= SPAM_THRESHOLD ? 'spam' : 'inbox', reasons };
}
