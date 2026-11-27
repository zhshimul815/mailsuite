import { json, requireApiUser, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";
import { n, s } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Mailboxes the signed-in user can access, with folder counters + members. */
export async function GET(req: Request) {
  return withDb(async ({ db }) => {
    const user = await requireApiUser(db, req);
    const boxes = await repo.listMailboxesForUser(db, user.id);
    const out = [];
    for (const b of boxes) {
      const counters = await repo.getCounters(db, b.id);
      const members = await repo.listMailboxMembers(db, b.id);
      out.push({
        id: b.id, address: b.address, displayName: b.displayName, domainId: b.domainId,
        access: b.access ?? "full", isShared: b.kind === "shared",
        unread: counters.inbox?.unread ?? 0,
        counters: {
          inboxUnread: counters.inbox?.unread ?? 0,
          inboxTotal: counters.inbox?.total ?? 0,
          draftsTotal: counters.drafts?.total ?? 0,
          spamTotal: counters.spam?.total ?? 0,
          sentTotal: counters.sent?.total ?? 0,
          trashTotal: counters.trash?.total ?? 0,
        },
        signatureHtml: b.signatureHtml,
        members: members.map((m) => ({
          userId: s(m.user_id), access: s(m.access),
          name: (m.name as string | null) ?? (m.email as string),
        })),
      });
    }
    void n;
    return json({ mailboxes: out });
  });
}
