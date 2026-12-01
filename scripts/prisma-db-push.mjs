/**
 * Runs `prisma db push` as part of `npm run build`, with two safeguards.
 *
 * Why: Vercel preview builds and production builds share one database. A
 * preview/CLI build of a branch with a different schema once ran
 * `prisma db push --accept-data-loss` against the live database and dropped
 * columns and tables, which broke the giving form and deleted data.
 *
 *  1. Non-production Vercel builds (previews) never touch the database.
 *  2. Destructive changes (dropped tables/columns) are no longer accepted
 *     automatically: the build fails instead and nothing is changed. If a
 *     drop is intended, run it by hand with ALLOW_DB_DATA_LOSS=1.
 */
import { spawnSync } from "node:child_process";

const vercelEnv = process.env.VERCEL_ENV;
if (vercelEnv && vercelEnv !== "production") {
  console.log(`[db push] Skipped: Vercel environment is "${vercelEnv}", only production builds change the database.`);
  process.exit(0);
}

const args = ["prisma", "db", "push"];
if (process.env.ALLOW_DB_DATA_LOSS === "1") args.push("--accept-data-loss");

const res = spawnSync("npx", args, { stdio: "inherit" });
if (res.status !== 0) {
  console.error("[db push] Failed or refused a destructive change. Nothing was applied. Review the schema diff; if the drop is intended, run with ALLOW_DB_DATA_LOSS=1.");
}
process.exit(res.status ?? 1);
