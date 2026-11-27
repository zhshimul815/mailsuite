import { canUseSetupToken, getCurrentUser } from "@/lib/auth";
import type { SqlDb } from "@/lib/db";
import type { MailSuiteEnv } from "@/lib/bindings";
import { ApiAuthError } from "@/lib/api";

/** Setup endpoints accept either the SETUP_TOKEN (pre-setup / recovery) or a signed-in owner/admin. */
export async function authorizeSetup(db: SqlDb, env: MailSuiteEnv, token?: string | null): Promise<{ via: "token" | "session" }> {
  if (token && (await canUseSetupToken(db, env, token))) return { via: "token" };
  const user = await getCurrentUser();
  if (user && (user.role === "owner" || user.role === "admin")) return { via: "session" };
  throw new ApiAuthError("Setup access denied. Use the setup token URL from your deployment secrets.", 403);
}
