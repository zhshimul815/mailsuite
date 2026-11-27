import { json, withDb } from "@/lib/api";
import { canUseSetupToken, isSetupComplete } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withDb(async ({ db, env }) => {
    const token = new URL(req.url).searchParams.get("token");
    const setupComplete = await isSetupComplete(db);
    const tokenValid = token ? await canUseSetupToken(db, env, token) : false;
    return json({ setupComplete, tokenValid });
  });
}
