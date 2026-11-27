import { apiError, json, requireApiUser, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";

export const dynamic = "force-dynamic";

/**
 * FTS5 search (PLAN §5.6) with Gmail-style operators:
 * from:addr, has:attachment, before:YYYY-MM-DD, after:YYYY-MM-DD, plain terms → FTS.
 */
export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db, req);
    const url = new URL(req.url);
    const mailboxId = url.searchParams.get("mailboxId");
    const q = url.searchParams.get("q") ?? "";
    if (!mailboxId || !q.trim()) return apiError("mailboxId and q required");
    if (!(await repo.userMailboxAccess(db, user.id, mailboxId))) return apiError("Mailbox access denied", 403);
    let from: string | undefined;
    let hasAttachment = false;
    let before: number | undefined;
    let after: number | undefined;
    const terms: string[] = [];
    for (const token of q.split(/\s+/)) {
      if (token.startsWith("from:")) from = token.slice(5);
      else if (token === "has:attachment") hasAttachment = true;
      else if (token.startsWith("before:")) before = Date.parse(token.slice(7)) || undefined;
      else if (token.startsWith("after:")) after = Date.parse(token.slice(6)) || undefined;
      else if (token) terms.push(token);
    }
    const results = await repo.searchMessagesFts(db, {
      mailboxId, query: terms.join(" "), from, hasAttachment, before, after, limit: 50,
    });
    return json({ results });
  });
}
