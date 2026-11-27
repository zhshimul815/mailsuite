/**
 * Workers-safe allowlist HTML sanitizer for incoming mail (plan §5.9).
 *
 * Hand-written tokenizer — no DOM, no DOMParser, no dependencies.
 * Strategy: tokenize into tags/text, rebuild the document from an
 * allowlist of tags + attributes, drop dangerous elements together with
 * their contents, escape stray "<" in text, filter style attributes to
 * a safe property subset, and harden links.
 */

/** Elements removed together with everything inside them. */
const DROP_WITH_CONTENT = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button',
  'textarea', 'select', 'option', 'svg', 'math', 'video', 'audio', 'source',
  'track', 'link', 'meta', 'title', 'head', 'noscript', 'template', 'frame',
  'frameset', 'applet', 'base', 'xmp', 'noembed', 'noframes',
]);

/** Void elements among the drop list (no content to skip). */
const VOID_DROP = new Set(['input', 'embed', 'link', 'meta', 'source', 'track', 'frame', 'base']);

const ALLOWED_TAGS = new Set([
  'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'center', 'cite', 'code',
  'dd', 'del', 'div', 'dl', 'dt', 'em', 'font', 'h1', 'h2', 'h3', 'h4', 'h5',
  'h6', 'hr', 'i', 'img', 'ins', 'li', 'ol', 'p', 'pre', 'q', 's', 'small',
  'span', 'strike', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot',
  'th', 'thead', 'tr', 'tt', 'u', 'ul',
]);

const VOID_ALLOWED = new Set(['br', 'hr', 'img']);

/** Attributes allowed on any allowed tag. */
const GLOBAL_ATTRS = new Set(['align', 'valign', 'dir', 'lang', 'title']);

const TAG_ATTRS: Record<string, Set<string>> = {
  a: new Set(['href', 'name']),
  img: new Set(['src', 'alt', 'width', 'height', 'border']),
  td: new Set(['colspan', 'rowspan', 'width', 'bgcolor']),
  th: new Set(['colspan', 'rowspan', 'width', 'bgcolor']),
  table: new Set(['cellpadding', 'cellspacing', 'border', 'width', 'bgcolor']),
  font: new Set(['color', 'size', 'face']),
  blockquote: new Set(['cite']),
  body: new Set(['bgcolor']),
  div: new Set(['bgcolor']),
  p: new Set(['bgcolor']),
  span: new Set(['bgcolor']),
  tr: new Set(['bgcolor']),
  ol: new Set(['start', 'type']),
  li: new Set(['value']),
};

/** The only style properties that survive (plan/task spec). */
const SAFE_STYLE_PROPS = new Set([
  'color', 'font-weight', 'font-style', 'text-decoration', 'text-align',
]);

const SAFE_DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=\s]+$/i;

interface TagToken {
  kind: 'open' | 'close' | 'selfclose';
  name: string;
  attrs: [string, string][];
  raw: string;
}

type Token = TagToken | { kind: 'text'; raw: string };

const TAG_RE = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)\s*>/g;

function parseAttrs(attrText: string): [string, string][] {
  const attrs: [string, string][] = [];
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText)) !== null) {
    const name = m[1].toLowerCase();
    const value = m[2] ?? m[3] ?? m[4] ?? '';
    attrs.push([name, value]);
  }
  return attrs;
}

function tokenize(html: string): Token[] {
  const tokens: Token[] = [];
  let last = 0;
  TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TAG_RE.exec(html)) !== null) {
    if (m.index > last) tokens.push({ kind: 'text', raw: html.slice(last, m.index) });
    const closing = m[1] === '/';
    const selfClose = m[4] === '/';
    tokens.push({
      kind: closing ? 'close' : selfClose ? 'selfclose' : 'open',
      name: m[2].toLowerCase(),
      attrs: closing ? [] : parseAttrs(m[3] ?? ''),
      raw: m[0],
    });
    last = m.index + m[0].length;
  }
  if (last < html.length) tokens.push({ kind: 'text', raw: html.slice(last) });
  return tokens;
}

function escapeText(text: string): string {
  // Text nodes: escape bare < > that were not parsed as tags. Existing
  // entities (&amp; etc.) are left intact — they are inert in text.
  return text.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function decodeEntitiesForCheck(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_s, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);?/g, (_s, dec: string) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&colon;/gi, ':')
    .replace(/&tab;/gi, '\t')
    .replace(/&newline;/gi, '\n');
}

/** Returns the URL if it uses an allowed scheme, else null. */
function safeUrl(rawValue: string, kind: 'href' | 'src'): string | null {
  const value = decodeEntitiesForCheck(rawValue).replace(/[\s\u0000-\u0020]+/g, '');
  const lower = value.toLowerCase();
  if (kind === 'src' && SAFE_DATA_IMAGE.test(value)) return rawValue.trim();
  if (lower.startsWith('http://') || lower.startsWith('https://')) return rawValue.trim();
  if (kind === 'href' && (lower.startsWith('mailto:') || lower.startsWith('tel:'))) return rawValue.trim();
  if (kind === 'href' && value.startsWith('#')) return rawValue.trim();
  // Relative src/href inside mail is meaningless and can smuggle schemes
  // after entity decoding — drop anything not explicitly allowed above.
  return null;
}

function sanitizeStyle(rawStyle: string): string {
  const kept: string[] = [];
  for (const decl of rawStyle.split(';')) {
    const idx = decl.indexOf(':');
    if (idx < 0) continue;
    const prop = decl.slice(0, idx).trim().toLowerCase();
    const value = decl.slice(idx + 1).trim();
    if (!SAFE_STYLE_PROPS.has(prop)) continue;
    if (!value || /url\s*\(|expression|javascript|[<>{}\\]/.test(value.toLowerCase())) continue;
    if (value.length > 64) continue;
    kept.push(`${prop}: ${value}`);
  }
  return kept.join('; ');
}

function buildAttrs(tag: string, attrs: [string, string][]): string {
  const allowed = new Set([...GLOBAL_ATTRS, ...(TAG_ATTRS[tag] ?? [])]);
  const out: string[] = [];
  const seen = new Set<string>();
  let href: string | null = null;

  for (const [name, value] of attrs) {
    if (seen.has(name)) continue;
    if (name.startsWith('on')) continue; // event handlers — always dropped
    if (name === 'style') {
      const clean = sanitizeStyle(value);
      if (clean) {
        out.push(`style="${escapeAttr(clean)}"`);
        seen.add(name);
      }
      continue;
    }
    if (!allowed.has(name)) continue;
    seen.add(name);
    if (name === 'href' && tag === 'a') {
      href = safeUrl(value, 'href');
      if (href === null) continue;
      out.push(`href="${escapeAttr(href)}"`);
      continue;
    }
    if (name === 'src' && tag === 'img') {
      const src = safeUrl(value, 'src');
      if (src === null) continue;
      out.push(`src="${escapeAttr(src)}"`);
      continue;
    }
    out.push(`${name}="${escapeAttr(value)}"`);
  }

  if (tag === 'a' && href && /^https?:\/\//i.test(href)) {
    out.push('rel="noopener noreferrer"', 'target="_blank"');
  }
  return out.length ? ' ' + out.join(' ') : '';
}

/**
 * Sanitize an HTML email body against the allowlist.
 * Unknown tags are unwrapped (tag removed, contents kept); dangerous
 * tags are removed with their contents.
 */
export function sanitizeHtml(html: string): string {
  if (!html) return '';
  // Strip comments and doctype up front — the tokenizer treats them as text.
  const noComments = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<!doctype[^>]*>/gi, '');
  const tokens = tokenize(noComments);
  const out: string[] = [];
  const openStack: string[] = [];

  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];

    if (token.kind === 'text') {
      out.push(escapeText(token.raw));
      i++;
      continue;
    }

    const { name } = token;

    if (DROP_WITH_CONTENT.has(name)) {
      if (token.kind === 'open' && !VOID_DROP.has(name)) {
        // Skip until the matching close tag (depth-aware for nesting).
        let depth = 1;
        i++;
        while (i < tokens.length && depth > 0) {
          const t = tokens[i];
          if (t.kind !== 'text' && t.name === name) {
            if (t.kind === 'open') depth++;
            else if (t.kind === 'close') depth--;
          }
          i++;
        }
      } else {
        i++;
      }
      continue;
    }

    if (!ALLOWED_TAGS.has(name)) {
      // Unwrap: drop the tag, keep contents.
      i++;
      continue;
    }

    if (token.kind === 'close') {
      // Close the nearest matching open tag (and anything opened inside it).
      const idx = openStack.lastIndexOf(name);
      if (idx >= 0) {
        while (openStack.length > idx) out.push(`</${openStack.pop()}>`);
      }
      i++;
      continue;
    }

    const attrs = buildAttrs(name, token.attrs);
    if (VOID_ALLOWED.has(name) || token.kind === 'selfclose') {
      out.push(`<${name}${attrs}>`);
    } else {
      out.push(`<${name}${attrs}>`);
      openStack.push(name);
    }
    i++;
  }

  while (openStack.length) out.push(`</${openStack.pop()}>`);
  return out.join('');
}

/* ------------------------------------------------------------------ */
/* Remote image blocking                                               */
/* ------------------------------------------------------------------ */

export interface BlockedImagesResult {
  html: string;
  blockedCount: number;
}

/**
 * Replace remote (http/https) <img> sources with a placeholder: the src
 * is removed and the original URL kept in data-blocked-src so the UI can
 * offer "Show images" and rehydrate per-message / per-sender.
 */
export function blockRemoteImages(html: string): BlockedImagesResult {
  let blockedCount = 0;
  const out = html.replace(
    /<img\b((?:[^>"']|"[^"]*"|'[^']*')*?)>/gi,
    (whole, attrText: string) => {
      const srcMatch = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrText);
      if (!srcMatch) return whole;
      const src = srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? '';
      if (!/^https?:\/\//i.test(src.trim())) return whole;
      blockedCount++;
      const cleanedAttrs = attrText.replace(/\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, '').trim();
      const placeholder = `data-blocked-src="${escapeAttr(src.trim())}" data-remote-image="blocked"`;
      return `<img ${placeholder}${cleanedAttrs ? ' ' + cleanedAttrs : ''}>`;
    },
  );
  return { html: out, blockedCount };
}
