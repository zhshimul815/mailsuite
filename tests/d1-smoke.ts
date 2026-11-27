/**
 * D1 migration smoke: applies migrations to a throwaway local D1 via
 * Wrangler (miniflare) and runs a sanity query. The full behavioural suite
 * (tests/core.test.ts) applies the same SQL on node:sqlite.
 * Run: npm run smoke:d1  (requires wrangler; uses --local state in .wrangler-smoke)
 */
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";

rmSync(".wrangler-smoke", { recursive: true, force: true });
const args = ["wrangler", "d1", "execute", "mailsuite-db", "--local", "--persist-to", ".wrangler-smoke"];
const migrate = spawnSync("npx", [...args, "--file", "migrations/0001_initial.sql"], { stdio: "inherit" });
if (migrate.status !== 0) {
  console.error("migration failed");
  process.exit(1);
}
const query = spawnSync("npx", [...args, "--command", "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"], {
  encoding: "utf8",
});
console.log(query.stdout);
if (!query.stdout.includes("messages_fts") || !query.stdout.includes("bookings")) {
  console.error("expected tables missing after migration");
  process.exit(1);
}
console.log("d1-smoke: migration applied, FTS + bookings tables present");
