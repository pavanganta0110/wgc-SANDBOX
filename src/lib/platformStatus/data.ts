import {
  REQUESTS_PER_ADDRESS,
  WRONG_PER_ACCOUNT_AND_ADDRESS,
  WRONG_PER_ACCOUNT,
  WRONG_PER_ADDRESS,
} from "@/lib/auth/loginThrottle";
import { MAX_GIFTS_PER_ADDRESS, MAX_REFUSALS_PER_ADDRESS } from "@/lib/giving/donationRateLimit";
import { API_RATE_LIMIT_PER_MINUTE } from "@/lib/api/apiRateLimit";

/**
 * What the platform can and cannot do right now, shown to WGC staff at Admin -> Limits & Reports.
 *
 * HOW TO KEEP IT CURRENT: edit this file whenever a test is run, a limit changes or a risk is fixed, bump LAST_UPDATED,
 * and release it like any other change. Limits that exist in code are imported from the code, so those numbers cannot
 * drift; everything else carries a label saying where it came from.
 */
export const LAST_UPDATED = "2026-12-06";

/** Where a statement comes from. Nothing here is a promise unless it says MEASURED. */
export type Evidence = "MEASURED" | "FROM CODE" | "ESTIMATE" | "NOT TESTED" | "UNKNOWN";

export type Headline = { label: string; value: string; detail: string; tone: "good" | "bad" | "unknown"; evidence: Evidence };
export type Row = { name: string; value: string; note?: string; evidence: Evidence };
export type Group = { title: string; intro?: string; rows: Row[] };

export const HEADLINES: Headline[] = [
  {
    label: "Gift speed we have proven",
    value: "About 300 gifts a minute",
    detail: "5 gifts a second for 3 minutes: 0% failed, 95% of gifts finished within 1.5 seconds, and all 905 charges matched a WGC record.",
    tone: "good",
    evidence: "MEASURED",
  },
  {
    label: "Where it broke",
    value: "2,000 gifts a minute",
    detail:
      "One app copy on a laptop. About 1,350 a minute got through, 19% of requests failed and the slowest gift took 36 seconds. Of 7,072 charges at the stand-in Finix, every one had a WGC record: none lost, doubled or wrong.",
    tone: "bad",
    evidence: "MEASURED",
  },
  {
    label: "Busy Sunday mix",
    value: "Fails",
    detail:
      "72.8 requests a second of gifts, dashboards, giving pages and webhooks together: over half the gifts and webhooks failed. Money records were still correct. Not re-run after the last round of fixes.",
    tone: "bad",
    evidence: "MEASURED",
  },
  {
    label: "10,000 gifts a minute",
    value: "Not tested",
    detail: "Needs a different setup (bigger database, queue for slow work, Finix approval). See the cost table below.",
    tone: "unknown",
    evidence: "NOT TESTED",
  },
];

export const LIMIT_GROUPS: Group[] = [
  {
    title: "Giving",
    intro: "Each limit counts per server copy, so with several copies running the real limit is higher.",
    rows: [
      { name: "Gift requests from one internet address", value: `${MAX_GIFTS_PER_ADDRESS} a minute`, note: "High on purpose: a whole congregation gives from one Wi-Fi.", evidence: "FROM CODE" },
      { name: "Refused gifts from one address (card testing guard)", value: `${MAX_REFUSALS_PER_ADDRESS} in 10 minutes`, evidence: "FROM CODE" },
    ],
  },
  {
    title: "Signing in",
    rows: [
      { name: "Organization sign-in requests from one address", value: `${REQUESTS_PER_ADDRESS} a minute`, evidence: "FROM CODE" },
      { name: "Wrong passwords for one account from one address", value: `${WRONG_PER_ACCOUNT_AND_ADDRESS} in 15 minutes`, evidence: "FROM CODE" },
      { name: "Wrong passwords for one account from anywhere", value: `${WRONG_PER_ACCOUNT} in 15 minutes`, evidence: "FROM CODE" },
      { name: "Wrong passwords from one address, any account", value: `${WRONG_PER_ADDRESS} in 10 minutes`, evidence: "FROM CODE" },
      { name: "Admin sign-in attempts", value: "8 a minute", evidence: "FROM CODE" },
      { name: "Text or email codes per account", value: "5 an hour, 10 a day", note: "Also 10 a day per phone number and 15 an hour per address.", evidence: "FROM CODE" },
      { name: "Donor portal wrong codes", value: "5 failed tries; 3 new codes per 10 minutes", evidence: "FROM CODE" },
    ],
  },
  {
    title: "Partner and API access",
    rows: [
      { name: "API requests per key", value: `${API_RATE_LIMIT_PER_MINUTE} a minute`, evidence: "FROM CODE" },
      { name: "Partner ledger", value: "1,000 rows a page; 366 days a request", evidence: "FROM CODE" },
    ],
  },
  {
    title: "Files and bulk jobs",
    rows: [
      { name: "Uploaded documents", value: "10 MB each", evidence: "FROM CODE" },
      { name: "Images (logos, auctions, events, campaigns)", value: "5 MB each", evidence: "FROM CODE" },
      { name: "Dispute evidence", value: "1 MB a file, 8 files, 10 MB together", evidence: "FROM CODE" },
      { name: "Event video", value: "150 MB", evidence: "FROM CODE" },
      { name: "Gift import file", value: "5 MB", evidence: "FROM CODE" },
      { name: "Donor portal invites", value: "200 per request", evidence: "FROM CODE" },
      { name: "Donor export", value: "Read in batches of 2,000 rows; up to 5 minutes", evidence: "FROM CODE" },
      { name: "Scheduled jobs", value: "Run once a day (some monthly); up to 5 minutes each", note: "Hosting region: Portland (pdx1).", evidence: "FROM CODE" },
    ],
  },
  {
    title: "Outside services we depend on",
    intro: "These set the real ceiling. None has been confirmed with the provider yet.",
    rows: [
      { name: "Finix: charges a second we may send", value: "Unknown", note: "Ask Finix in writing. Needed before any higher-volume test or launch.", evidence: "UNKNOWN" },
      { name: "Resend: emails a second", value: "Unknown", note: "Receipts failed at the stand-in's 10 a second limit in testing; the real limit is not known.", evidence: "UNKNOWN" },
      { name: "Vercel: load testing", value: "Only allowed on Enterprise plans", note: "So all load tests so far ran on a private copy, not on Vercel.", evidence: "UNKNOWN" },
      { name: "Sandbox database plan and size", value: "Not checked", evidence: "UNKNOWN" },
    ],
  },
];

export type EnvRow = { name: string; sandbox: string; live: string };
export const ENVIRONMENTS: EnvRow[] = [
  { name: "Money-safety and recovery fixes from the 2026-12-05 break test", sandbox: "Released 2026-12-05", live: "Not released" },
  { name: "Package security upgrades (Next.js 16.5.0, zod 4.6.7)", sandbox: "Released 2026-12-05 (copied from live)", live: "Has them" },
  { name: "Giving health check and first-error email", sandbox: "Released 2026-12-05 (copied from live)", live: "Has them" },
  { name: "\"View as\" and role access rules (email logs, drawers, Events, scope on pages)", sandbox: "Released 2026-12-06 (copied from live); not yet clicked through by a person", live: "Has them" },
  { name: "Donor login (donor portal)", sandbox: "Has it", live: "Not yet: a pull request is open and not merged" },
  { name: "Fee changes, admin Transactions page, privacy-gated analytics (still to copy from live)", sandbox: "Not yet", live: "Has them" },
  { name: "Backups", sandbox: "None set up. Backup scripts exist but have never been run.", live: "None: free database plan, no point-in-time recovery" },
  { name: "Load tested", sandbox: "No (private copy only)", live: "No" },
  { name: "Tested with the real Finix test mode", sandbox: "Not yet (stand-in only)", live: "Never" },
  { name: "Ready for 2,000 gifts a minute", sandbox: "No", live: "No" },
];

export type TestRow = { when: string; what: string; result: string; pass: boolean };
export const TEST_HISTORY: TestRow[] = [
  { when: "2026-12-05", what: "Gifts at expected load (5 a second, 3 minutes)", result: "0% failed; 95% within 1.5 s; 905 charges, all matched", pass: true },
  { when: "2026-12-05", what: "Giving page at expected load (20 a second)", result: "0% failed; 95% within 14 ms", pass: true },
  { when: "2026-12-05", what: "Webhooks at expected load (5 a second)", result: "0% failed; 95% within 0.95 s", pass: true },
  { when: "2026-12-05", what: "Everything together at expected load (31.7 a second)", result: "0% failed; gifts 1.6 s, dashboards 1.2 s", pass: true },
  { when: "2026-12-05", what: "Busy Sunday mix (72.8 a second)", result: "Gifts 54%, dashboards 37%, pages 30%, webhooks 51% failed. 1,959 charges: none lost, wrong or doubled", pass: false },
  { when: "2026-12-05", what: "2,000 gifts a minute for 5 minutes", result: "19% failed; best minute 1,900, last full minute 993; 7,072 charges all recorded; normal again 29 s after", pass: false },
  { when: "2026-12-05", what: "Organization with 500,000 payments: donors, insights, reports", result: "Donors 2.0 to 2.2 s (at the 2-second limit); insights 1.1 to 1.4 s; reports 1.4 to 1.7 s", pass: true },
];

export type Problem = { title: string; detail: string; severity: "High" | "Medium" | "Low" };
export const OPEN_PROBLEMS: Problem[] = [
  { title: "No backups", severity: "High", detail: "Live is on the free database plan with no point-in-time recovery. Sandbox has none set up either." },
  { title: "Sandbox is missing live's fee changes, admin tools and privacy work", severity: "Medium", detail: "Three batches still to copy from live: the fee and webhook fixes, the admin Transactions page and card logos, and analytics that wait for Accept. The two repos have separate histories, so each is copied by hand." },
  { title: "New access rules not checked by a person", severity: "Medium", detail: "The tests pass, but nobody has signed in as a fundraiser or used \"view as\" on the sandbox dashboards since the rules were copied in." },
  { title: "Sandbox settings not set", severity: "Low", detail: "No error tracking (Sentry), text-message codes (Twilio), reCAPTCHA, forced admin two-step sign-in or Google/Apple sign-in. Finix test mode has never been run." },
  { title: "Busy Sunday load fails", severity: "High", detail: "Gifts, dashboards and pages all slow down and fail together. Needs more app copies, a bigger database and a queue for slow work." },
  { title: "Finix and Resend limits not confirmed", severity: "High", detail: "We do not know how many charges or emails a second they allow us." },
  { title: "Recovery depends on Finix behaving as documented", severity: "Medium", detail: "Looking up a charge by its key and refusing duplicates were read from Finix's docs but never tested against Finix." },
  { title: "Receipts fail at high volume", severity: "Medium", detail: "At 2,000 a minute most receipt emails failed at the stand-in's send limit. The daily retry has not been tested at that size." },
  { title: "Old sandbox recurring gifts without a record", severity: "Low", detail: "27 charges ($4,180.95) found; 15 were recorded. 12 ($755.68) remain; their original gift and fee details were never saved." },
  { title: "Weekly gift charged $24.72, not $23.00", severity: "Medium", detail: "Four sandbox charges on one weekly gift were $24.72 while Finix shows $23.00. Cause unknown. WGC staff are now emailed when a recurring charge differs." },
  { title: "25 automated tests fail", severity: "Low", detail: "The same 25 fail on the unchanged code before our fixes, so they are not caused by them." },
];

export type CostRow = { item: string; at2000: string; at10000: string };
export const COST_TABLE: CostRow[] = [
  { item: "Database (Supabase Pro plan + compute)", at2000: "$135 to $235", at10000: "$435 to $985" },
  { item: "Point-in-time recovery backups", at2000: "$100 to $200", at10000: "$100 to $200" },
  { item: "Vercel hosting", at2000: "$20 to $100", at10000: "$50 to $300+, custom Enterprise price" },
  { item: "Email (Resend)", at2000: "$35 to $90", at10000: "$90 to $400, or custom" },
  { item: "Shared rate limits (Upstash Redis)", at2000: "$10 to $20", at10000: "$20 to $100" },
  { item: "Total a month", at2000: "about $300 to $550", at10000: "about $700 to $1,900" },
];
export const COST_NOTES =
  "Estimates from public prices checked on 2026-12-05 and our own sizing, assuming about 100,000 gifts and receipts a month. They leave out Finix, monitoring and a staging copy of the database. The biggest database sizes (2XL, 4XL) are from memory and need checking.";

export const REPORT_FILES = [
  "docs/load-testing/2026-12-05-results.md: full break-test report and the fix list",
  "docs/load-testing/2026-12-05-build-plan-200k.md: plan for a 200,000-gift spike",
  "docs/load-testing/2026-12-05-backfill-preview.md: the unrecorded recurring charges",
  "docs/load-testing/harness/: the test tools, safe to re-run on a private copy",
];
