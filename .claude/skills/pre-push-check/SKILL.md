---
name: pre-push-check
description: "Run before ANY git push, deploy or merge in the WGC repos (live, sandbox, branches). Checks what the change touches — database, Finix, money paths, env, build script — and what the push will trigger on Vercel, so nothing breaks live. Use whenever the user says push, deploy, ship, merge, or 'push to live/sandbox'."
---

# Pre-push check (WGC)

Never push first and look afterwards. Before every `git push`, deploy or merge, work through this list and
report the answers in a few lines. If any answer is "yes" or "unsure", say so and stop for the user's OK.

Why this exists: on 2026-12-01 pushing a feature branch to the live repo built a Vercel *preview* that ran
`prisma db push --accept-data-loss` against the shared **live** database. It dropped a column the giving form
reads (giving form down 10:04–16:12 CST) and dropped tables with data (scorecard leads, inbox, partner tables).
Live Supabase is on the free plan: **there are no backups**.

## 1. Know exactly where the push goes
- Name the exact repo URL and branch (`git remote -v`, `git branch --show-current`). "Live" = GitHub
  `pavanganta0110/wgc-payments-finix-first` `main`; "sandbox" = GitHub `pavanganta0110/wgc-SANDBOX` `main`
  (not the local `sandbox` remote). Pushing ANY branch to a repo makes Vercel build a preview of it.
- `git fetch`, then check the branch is not behind `origin/main` (`git rev-list --count HEAD..origin/main`).
  Never force-push.
- Commit only the files this task changed; the worktree usually has unrelated uncommitted work.
  No AI co-author trailer (author is pavan@wgcpayments.com).

## 2. Database — the thing that has hurt us
- Does the branch's `package.json` `build` use `scripts/prisma-db-push.mjs`? If it still says
  `prisma db push --accept-data-loss`, **do not push**: fix the build script first.
- Diff `prisma/schema.prisma` against the target (`git diff origin/main -- prisma/`). Any removed model,
  removed/renamed column or type change is destructive. Adding columns/tables is additive but the new column
  must exist in the DB before code that reads it ships (production builds apply it; previews do not).
- If the branch's schema is not a superset of `origin/main`'s schema, never let it build against a shared DB.
- Before any production push that changes the schema, read the target DB (read-only SELECT) to confirm
  what exists, and ask the user before any write.

## 3. What will the push trigger?
- Branch push → Vercel preview build (shares the live DB env). Production deploy → only pushes to `main`.
- The after-push check (below) is part of the job: a push is not finished until it has been verified.

## 3b. After pushing — verify it did not break anything (always do this, then report)
Do not say "done" until every line below is checked and reported. Poll `vercel ls <project>` until the build is
Ready (or Error), without sleeping in the foreground.
1. **Build:** `vercel inspect <url> --logs` — the build reached Ready; the db-push step says "Skipped"
   (preview) or "already in sync" (production). Any "dropped"/data-loss line, or a failed build, is an incident.
2. **Pages:** curl and expect 200 — the site root, a giving page (`/g/<slug>`), `/api/embed/giving-pages/<slug>`,
   login and the merchant dashboard routes the change could touch. Use the live domain for production.
3. **Errors:** `vercel logs --project <project> --environment production --level error --since 30m` — no new
   errors since the deploy (especially Prisma `P2022` "column does not exist").
4. **Database:** read-only SELECT on the live DB (`information_schema.columns`, row counts of key tables such as
   `Church`, `Payment`, `GivingLink`) — nothing dropped, counts not reset, columns the code reads exist.
   Postgres logs: `query_logs` for `ALTER TABLE`/`DROP` statements since the push.
5. **Money/webhooks:** `FinixWebhookEvent` rows since the deploy are `COMPLETED`, none `FAILED`; no payment
   stuck PENDING because of the deploy.
6. **Report:** one short message: build status, pages checked, errors found (or none), DB checked, and anything
   unverified. If anything is wrong, say so first, with the time it started.

## 4. Money and Finix paths (see CLAUDE.md governing rule)
- Does the diff touch fee calculation, donate/transfer/subscription code, webhooks, reconciliation or Finix
  fee profiles? If yes: run `src/lib/giving` tests, state who is charged what before/after, and flag any fee
  change — fee increases need 30 days' notice to orgs (Terms §8).
- Fee profiles/merchant settings live in Finix, not in code: a code push does not change them. Never write to
  live Finix or the live DB without explicit approval.

## 5. Tests and types
- Run the tests for the changed area and `npx tsc --noEmit` filtered to the changed files. Say what failed,
  including failures that already exist on `origin/main`.

## 6. Environment and other surfaces
- New `process.env.X`? Confirm it is set in the target Vercel project (`vercel env ls`).
- Changes to `next.config.ts` headers, middleware, public embed scripts, or partner/CRM frame settings can
  break pages embedded elsewhere — name them.
- Public Terms / Fee Schedule wording must match what the code charges.

## 7. Report before pushing
One short message: where it goes, what it changes (code / DB / env / fees), what the push will trigger, the
test result, and any risk. Then wait for the user's go-ahead if anything above was "yes" or "unsure".
