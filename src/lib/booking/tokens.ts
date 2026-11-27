/**
 * Signed manage tokens for booking cancel/reschedule links.
 *
 * Format: `<bookingId>.<expiresAtMs>.<signature>` where the signature is
 * HMAC-SHA256 (Web Crypto) over `<bookingId>.<expiresAtMs>`, encoded
 * base64url. Booking IDs must not contain `.` (UUIDs are fine).
 * Workers- and browser-safe: no Node APIs.
 */

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  try {
    const binary = atob(padded + "=".repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

async function signPayload(payload: string, secret: string): Promise<string> {
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payload),
  );
  return base64UrlEncode(new Uint8Array(sig));
}

/** Constant-time string comparison (for equal-length inputs). */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function signManageToken(
  bookingId: string,
  secret: string,
  ttlMs: number,
): Promise<string> {
  if (!bookingId || bookingId.includes(".")) {
    throw new Error("bookingId must be non-empty and must not contain '.'");
  }
  const expiresAt = Date.now() + ttlMs;
  const payload = `${bookingId}.${expiresAt}`;
  const signature = await signPayload(payload, secret);
  return `${payload}.${signature}`;
}

export async function verifyManageToken(
  token: string,
  secret: string,
): Promise<{ bookingId: string } | null> {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [bookingId, expiresRaw, signature] = parts as [string, string, string];
  if (!bookingId || !signature) return null;
  // Reject malformed signatures before doing crypto work.
  if (base64UrlDecode(signature) === null) return null;

  const expiresAt = Number(expiresRaw);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;

  const expected = await signPayload(`${bookingId}.${expiresRaw}`, secret);
  if (!timingSafeEqual(expected, signature)) return null;
  return { bookingId };
}
