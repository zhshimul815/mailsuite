import { apiError, requireApiUser, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";

export const dynamic = "force-dynamic";

/** Download the original .eml from R2. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withDb(async ({ db, env }) => {
    const user = await requireApiUser(db);
    const { id } = await params;
    const msg = await repo.getMessage(db, id);
    if (!msg || !(await repo.userMailboxAccess(db, user.id, msg.mailboxId))) {
      return apiError("Message not found", 404);
    }
    if (!msg.r2RawKey || !env.FILES) return apiError("Raw message not stored for this message", 404);
    const obj = await env.FILES.get(msg.r2RawKey);
    if (!obj) return apiError("Raw message missing from storage", 404);
    return new Response(obj.body, {
      headers: {
        "Content-Type": "message/rfc822",
        "Content-Disposition": `attachment; filename="${id}.eml"`,
      },
    });
  });
}
