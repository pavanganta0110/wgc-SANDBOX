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
- After pushing: `vercel ls <project>` and `vercel inspect <url> --logs` to confirm the build log shows the
  db-push step "Skipped" (preview) or "already in sync" (production), and that the build reached Ready.
  For production also curl the key pages (a giving page, `/api/embed/giving-pages/<slug>`) and expect 200.
  Check `vercel logs --level error` for new errors.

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
