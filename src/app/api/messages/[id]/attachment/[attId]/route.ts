import { apiError, requireApiUser, withDb } from "@/lib/api";
import * as repo from "@/lib/repository";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; attId: string }> }) {
  return withDb(async ({ db, env }) => {
    const user = await requireApiUser(db);
    const { id, attId } = await params;
    const msg = await repo.getMessage(db, id);
    if (!msg || !(await repo.userMailboxAccess(db, user.id, msg.mailboxId))) {
      return apiError("Message not found", 404);
    }
    const att = await db.first<{ filename: string; content_type: string; r2_key: string }>(
      "SELECT filename, content_type, r2_key FROM attachments WHERE id = ? AND message_id = ?", attId, id,
    );
    if (!att || !env.FILES) return apiError("Attachment not found", 404);
    const obj = await env.FILES.get(att.r2_key);
    if (!obj) return apiError("Attachment missing from storage", 404);
    return new Response(obj.body, {
      headers: {
        "Content-Type": att.content_type,
        "Content-Disposition": `attachment; filename="${att.filename.replace(/"/g, "")}"`,
      },
    });
  });
}
