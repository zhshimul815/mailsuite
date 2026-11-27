/** Test runner: booking + email + core suites. Run: npm test */
import { spawnSync } from "node:child_process";

const suites = ["tests/booking.test.ts", "tests/email.test.ts", "tests/core.test.ts"];
let failed = false;
for (const suite of suites) {
  console.log(`\n=== ${suite} ===`);
  const res = spawnSync("npx", ["tsx", suite], { stdio: "inherit" });
  if (res.status !== 0) {
    failed = true;
    console.error(`FAILED: ${suite}`);
  }
}
process.exit(failed ? 1 : 0);
