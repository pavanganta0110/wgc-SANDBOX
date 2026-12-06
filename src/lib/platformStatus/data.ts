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

/**
 * Where a statement comes from. Nothing here is a promise unless it says MEASURED.
 *  MEASURED   observed in a test we ran (on a private copy, not on Vercel or the real Finix)
 *  CHECKED    read from the real system on the date above (a setting, a plan, a count)
 *  FROM CODE  the code enforces it, read straight from the code
 *  FROM DOCS  published by the provider (Finix, Resend, Supabase, Vercel); we have not tested it
 *  ESTIMATE   our own arithmetic or guess
 *  NOT TESTED / UNKNOWN  nobody has looked yet
 */
export type Evidence = "MEASURED" | "CHECKED" | "FROM CODE" | "FROM DOCS" | "ESTIMATE" | "NOT TESTED" | "UNKNOWN";

export const EVIDENCE_MEANING: { tag: Evidence; meaning: string }[] = [
  { tag: "MEASURED", meaning: "We saw it in a test on a private copy (one laptop, stand-in Finix and email). Not tested on Vercel or the real Finix." },
  { tag: "CHECKED", meaning: "We read it from the real system on the date above, for example a plan or a setting." },
  { tag: "FROM CODE", meaning: "The code enforces it. Read straight from the code, so it always matches." },
  { tag: "FROM DOCS", meaning: "The provider publishes it. We have not tested it ourselves." },
  { tag: "ESTIMATE", meaning: "Our own arithmetic or guess. Treat it as a rough idea." },
  { tag: "NOT TESTED", meaning: "Nobody has tried it yet." },
  { tag: "UNKNOWN", meaning: "We do not know." },
];

export type Headline = { label: string; value: string; detail: string; tone: "good" | "bad" | "unknown"; evidence: Evidence };
export type Row = { name: string; value: string; note?: string; evidence: Evidence };
export type Group = { title: string; intro?: string; rows: Row[] };

/** The short version: the few things most people need. Keep each to a number and one plain sentence. */
export const HEADLINES: Headline[] = [
  {
    label: "Gifts a minute",
    value: "300 safely",
    detail: "Slows down past about 1,200. A gift is never lost or charged twice, even when it is slow.",
    tone: "good",
    evidence: "MEASURED",
  },
  {
    label: "Merchants",
    value: "About 600 using it at once",
    detail:
      "No limit on how many merchants we host (tested with 1,002). About 600 can use their dashboards at the same moment. About 100 can be taking gifts at a Sunday peak (estimate).",
    tone: "good",
    evidence: "MEASURED",
  },
  {
    label: "Onboarding applications",
    value: "180 a minute",
    detail: "Each takes about 1.3 seconds. Faster still works but slower, and none were lost (970 of 970 saved). Real applications arrive a few a day.",
    tone: "good",
    evidence: "MEASURED",
  },
  {
    label: "Our API",
    value: "12,000 requests a minute",
    detail: "Answers in under 5 milliseconds with no errors. A key that sends too many gets a polite 'too many requests', not a crash.",
    tone: "good",
    evidence: "MEASURED",
  },
  {
    label: "Breaks first",
    value: "Receipt emails",
    detail: "From about 300 gifts a minute some receipts arrive late. They are never lost.",
    tone: "bad",
    evidence: "MEASURED",
  },
  {
    label: "Not ready for",
    value: "200,000 at once",
    detail: "At today's speed that would take about 11 hours.",
    tone: "bad",
    evidence: "ESTIMATE",
  },
];

export type CapacityStatus = "ok" | "watch" | "first" | "unknown";
export type CapacityRow = { part: string; perMinute: string; limitedBy: string; status: CapacityStatus; evidence: Evidence };

/** One row per part of the system: how many gifts a minute it can take, and why. Keep the wording plain. */
export const CAPACITY: CapacityRow[] = [
  {
    part: "Finix (takes the card payment)",
    perMinute: "About 2,000",
    limitedBy: "Finix's published limit is 100 write requests a second. A gift makes about 5 calls to Finix. We have not asked Finix for more.",
    status: "ok",
    evidence: "FROM DOCS",
  },
  {
    part: "Our app (one server copy)",
    perMinute: "About 1,200",
    limitedBy: "The processor of one copy. Slower past that (3 to 6 seconds per gift). On Vercel many copies run at once, so the real number is unknown.",
    status: "ok",
    evidence: "MEASURED",
  },
  {
    part: "Database (Supabase, Micro size)",
    perMinute: "Not measured",
    limitedBy:
      "Only 60 connections in total, and the app uses a pool of about 15. Each gift makes about 54 database requests. In the laptop test it was not the limit, but a laptop database is faster than the real one.",
    status: "watch",
    evidence: "CHECKED",
  },
  {
    part: "Vercel (runs the website)",
    perMinute: "Not the limit",
    limitedBy:
      "It can run thousands of copies at once. The sandbox is on the free Hobby plan, which includes about 1 million requests a month, roughly 200,000 to 300,000 gifts.",
    status: "ok",
    evidence: "FROM DOCS",
  },
  {
    part: "Receipt emails (Resend)",
    perMinute: "About 300 to 600",
    limitedBy:
      "Resend allows 10 requests a second, the same on every plan. Each receipt carries a PDF, which cannot be sent in a group, so it is one request per receipt. Failed receipts wait for the daily retry.",
    status: "first",
    evidence: "MEASURED",
  },
  {
    part: "Other emails (org notices, reminders, campaigns)",
    perMinute: "Thousands, once grouping is on",
    limitedBy: "Emails without an attachment can go 100 to a request. Built and tested on a laptop, not released yet, and off until switched on.",
    status: "ok",
    evidence: "MEASURED",
  },
  {
    part: "Merchant dashboards (one server copy)",
    perMinute: "About 2,700 page loads, about 600 merchants at once",
    limitedBy: "Tested with 1,002 merchants of about 100 payments each; bigger merchants are slower. Dashboards and gifts were not tested at the same time.",
    status: "ok",
    evidence: "MEASURED",
  },
  {
    part: "Onboarding applications",
    perMinute: "About 180",
    limitedBy: "Each makes about 3 calls to Finix and sends 2 emails. Past about 300 a minute the email limit would be reached first.",
    status: "ok",
    evidence: "MEASURED",
  },
  {
    part: "Our API (/api/v1)",
    perMinute: "About 12,000 requests",
    limitedBy: "Tested with small data. One key may send 120 requests a minute per server copy, then gets 'too many requests'.",
    status: "ok",
    evidence: "MEASURED",
  },
  {
    part: "The whole system today",
    perMinute: "About 300 clean, 600 with late receipts",
    limitedBy: "Receipts first, then the database. A big rush slows things down and delays receipts, but does not lose or double a gift.",
    status: "first",
    evidence: "MEASURED",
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
    intro: "These set the real ceiling. None has been confirmed with the provider for our own account.",
    rows: [
      { name: "Finix: calls a second we may send", value: "100 writes and 100 reads a second", note: "From Finix's documentation for live accounts; they can raise it. We have not asked, and have not checked the sandbox's limit.", evidence: "FROM DOCS" },
      { name: "Finix: calls per gift", value: "About 5", note: "Counted at the stand-in Finix in testing. Used for the 2,000 gifts a minute estimate.", evidence: "MEASURED" },
      { name: "Resend: requests a second", value: "10 (some pages still say 2)", note: "Same on every plan, so upgrading does not raise it. Our account's own limit is not confirmed.", evidence: "FROM DOCS" },
      { name: "Resend: emails in one request", value: "Up to 100, with no attachments", note: "Receipts carry a PDF, so they cannot be grouped.", evidence: "FROM DOCS" },
      { name: "Resend: how many emails a month our plan allows", value: "Not checked", evidence: "UNKNOWN" },
      { name: "Vercel: load testing", value: "Only allowed on Enterprise plans", note: "So all load tests so far ran on a private copy, not on Vercel.", evidence: "FROM DOCS" },
      { name: "Vercel: sandbox plan", value: "Hobby (free). Live plan not checked.", note: "About 1 million requests a month included. The sandbox site runs in Portland (pdx1), next to its database.", evidence: "CHECKED" },
      { name: "Supabase: sandbox size", value: "Micro: 60 connections, pool of about 15 for the app", note: "In us-west-2. Next sizes up: Small 90, Large 160, XL 240 connections.", evidence: "CHECKED" },
      { name: "Supabase: live size", value: "Not checked", note: "Live is on the free plan with no backups, in us-east-1.", evidence: "UNKNOWN" },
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
  { name: "Email grouping (100 per request)", sandbox: "Built and tested on a laptop; not released, and off until switched on", live: "Not released" },
  { name: "Load tested", sandbox: "No (private copy only)", live: "No" },
  { name: "Tested with the real Finix test mode", sandbox: "Not yet (stand-in only)", live: "Never" },
  { name: "Ready for 2,000 gifts a minute", sandbox: "No", live: "No" },
];

export type TestRow = { when: string; what: string; result: string; pass: boolean };
export const TEST_HISTORY: TestRow[] = [
  { when: "2026-12-06", what: "Dashboards for 1,002 different merchants (private copy)", result: "45 page loads a second: 95% within 0.16 s, no failures. At 100 a second one server copy overloaded", pass: true },
  { when: "2026-12-06", what: "Onboarding applications (stand-in Finix and email)", result: "3 a second: 1.3 s each, none failed. At 6 to 8 a second 4 to 10 s each; all 970 applications saved", pass: true },
  { when: "2026-12-06", what: "API: 200 keys, 200 requests a second", result: "95% within 4 ms, no errors. One key over its limit got 429, never a server error. 9,000 invalid-key requests a minute rejected in about 4 ms", pass: true },
  { when: "2026-12-06", what: "Gifts at 300 a minute, 1 minute (database limited to 15 connections, stand-in Finix and email)", result: "0% failed; 95% within 1.6 s; 304 charges all matched; receipts failed 17 of 304 before email grouping, 0 of 305 after", pass: true },
  { when: "2026-12-06", what: "Gifts at 600 a minute, 1 minute", result: "0% failed; 95% within 1.5 s; 579 charges all matched; receipts failed 248 of 579 before email grouping, 42 of 579 after", pass: false },
  { when: "2026-12-06", what: "Gifts at 1,200 a minute, 1 minute", result: "0% failed; 95% within 2.7 s (3.7 s after grouping); 1,122 charges all matched; receipts failed 763 of 1,122 before, 522 of 1,101 after", pass: false },
  { when: "2026-12-06", what: "Gifts at 2,000 a minute, 1 minute", result: "About 1,560 a minute got through, 124 never started, 95% within 6 s; 1,724 charges all matched; receipts failed 1,380 of 1,724 before email grouping, 1,190 of 1,806 after", pass: false },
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
  { title: "Finix and Resend limits not confirmed for our accounts", severity: "Medium", detail: "Their published limits are 100 writes a second (Finix) and 10 requests a second (Resend). We have not asked either for more, and we do not need to until we get close to 2,000 gifts a minute." },
  { title: "Database is the smallest size", severity: "Medium", detail: "Supabase Micro has 60 connections in total and the app uses about 15. It was not the limit on a laptop, but it has not been tested on the real Supabase. A bigger size (XL, about $210 a month) is the first upgrade in the plan." },
  { title: "Login and account emails share the same email limit", severity: "Medium", detail: "A rush of gifts can use up the email limit that login codes and password resets also need. We have not yet checked how those are sent, or put them ahead of receipts." },
  { title: "Free Vercel plan on the sandbox", severity: "Low", detail: "Hobby includes about 1 million requests a month, roughly 200,000 to 300,000 gifts. Live's plan has not been checked." },
  { title: "Recovery depends on Finix behaving as documented", severity: "Medium", detail: "Looking up a charge by its key and refusing duplicates were read from Finix's docs but never tested against Finix." },
  { title: "Receipts fail above about 300 to 600 gifts a minute", severity: "High", detail: "Each receipt has a PDF, so it cannot be sent in a group and uses one of the 10 requests a second. Failed receipts are not lost but wait for the daily retry, which has not been tested at that size. Planned: a receipt waiting list, retry every few minutes, an alarm; optionally a download link instead of the PDF." },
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
  "docs/load-testing/2026-12-05-upgrade-plan-2000-per-minute.md: Supabase, Vercel and Resend upgrade steps for 2,000 gifts a minute",
  "docs/load-testing/2026-12-05-backfill-preview.md: the unrecorded recurring charges",
  "docs/load-testing/harness/: the test tools, safe to re-run on a private copy",
];
