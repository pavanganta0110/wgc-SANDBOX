/**
 * One-time repair: create the missing Payment records for recurring charges that succeeded. Dry run by default. Sends
 * no receipts or notices and calls no payment processor. Planning Center, Aplos or other scheduled syncs may pick the
 * new records up afterwards.
 *
 *   npx tsx scripts/backfill-recurring-payments.ts                      # list what would be created
 *   npx tsx scripts/backfill-recurring-payments.ts --church <churchId>
 *   npx tsx scripts/backfill-recurring-payments.ts --only <file>      # one transfer id per line, # for comments
 *   npx tsx scripts/backfill-recurring-payments.ts --only <file> --apply --confirm-host <db-host>
 *
 * Writing needs --only. Covered card gifts are marked so the daily covered-fee job takes no fee for them; pass
 * --allow-fee-collection to let it charge the organization.
 *
 * Keep the printed list of created payment ids (they are "rec_<transfer id>"): it is what to remove to undo.
 */
import { readFileSync } from "fs";
import { backfillRecurringPayments } from "../src/lib/subscriptions/backfillRecurringPayments";

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set.");
  const host = new URL(process.env.DATABASE_URL).host;
  const apply = process.argv.includes("--apply");
  console.log(`Database host: ${host}`);
  if (apply && argValue("--confirm-host") !== host) throw new Error(`Refusing to write. Re-run with --confirm-host ${host} if this is the database you mean to change.`);
  const file = argValue("--only");
  if (process.argv.includes("--only") && !file) throw new Error("--only needs a file of transfer ids.");
  const only = file ? readFileSync(file, "utf8").split("\n").map((line) => line.split("#")[0].trim()).filter(Boolean) : undefined;
  if (apply && !only) throw new Error("Refusing to write without --only <file>: list the transfers you have checked.");
  const rows = await backfillRecurringPayments({ apply, churchId: argValue("--church"), only, allowFeeCollection: process.argv.includes("--allow-fee-collection") });
  for (const r of rows) {
    console.log([r.action, r.finixTransferId, r.chargedAt, r.organization, `$${(r.amountCents / 100).toFixed(2)}`, r.reason ?? `gift $${((r.donationAmountCents ?? 0) / 100).toFixed(2)}, fee covered $${((r.feeCoveredCents ?? 0) / 100).toFixed(2)}`, r.warnings.join("; ")].join(" | "));
  }
  const count = (a: string) => rows.filter((r) => r.action === a).length;
  console.log(`\n${rows.length} charges without a payment: ${count("create")} to create, ${count("created")} created, ${count("skipped")} skipped.${apply ? "" : " Dry run: nothing was written."}`);
}

main().then(() => process.exit(0), (err) => { console.error(err.message ?? err); process.exit(1); });
