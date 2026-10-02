# Task 2 report — ID-gate gemini chat/insights (closes TD-1)

STATUS: DONE_WITH_CONCERNS
Commit: 21ea45113edce1f7f177525833cde0c71da08bbc
Branch: feat/property-intelligence-package (base 8f485678a15530b1890639e6841c4316e8375bdf)
Date (UTC): 2026-09-14

## Pre-start
- `git status --short` clean at start (only the base commit HEAD). No subagents
  dispatched. No push/reset/stash/clean performed.

## What changed (allowlist only, 5 files, +291/-11)
1. `server.ts` — `/api/gemini` handler: new `chat`/`insights` token gate
   (`Authorization: Bearer` + `adminApp.auth().verifyIdToken`, 401 on
   missing/invalid), mirroring the areaSummary block. Gate order (asserted):
   - input validation (`Message required as string <= 4000 chars.`) @ index V
   - chat/insights gate (`ID-gate expensive chat/insights actions`) @ index G
   - first model call (`ai.models.generateContent`) @ index M, with V < G < M.
   `parseQuery` untouched (public). §10 header CHANGE NOTES updated (TD-1 line).
2. `src/services/geminiService.ts` — new `resolveIdToken()` (via
   `auth.currentUser?.getIdToken()` from `@/lib/firebase`, null for guests)
   + `authHeaders()` helpers; wired into all four chat/insights proxy paths:
   `streamMarketChat` (guest/401 → `streamLocalMarketChat`), `generateText`
   and `generateAdvancedReport` (guest/401 → `null`), `streamParcelInsights`
   proxy path (explicit 401 → `streamLocalParcelInsights`, never error yield).
   `parseSpatialQuery` unchanged, PII scrubbing unchanged. §10 header updated.
3. `src/components/property/AIZoningPanel.tsx` — fetch block only: Bearer
   token forwarding + explicit 401 → existing error UI (`setError(...)`).
4. `src/pages/app/FeatureVerificationPage.tsx` — OSINT fetch block only:
   Bearer token forwarding; 401 throws into the existing failover/catch UI
   (unchanged `!response.ok` throw path covers it).
5. `scripts/test-gemini-auth.ts` (new) — hermetic file-content suite (no
   server.ts import; it boots Express): 18 assertions covering gate presence
   (chat+insights, verifyIdToken, 401, Bearer), gate ordering, parseQuery
   provably ungated on both sides, Authorization on all client paths,
   guest/401 fallbacks, and no token logging.
6. `TECH_DEBT.md` (TD-1 → Resolved) and `RISK_REGISTER.md` (R-1 →
   Mitigated/closed) edited in the working tree — see Concerns (gitignored,
   not committable).

## Gates (all green)
- `npx tsx scripts/test-gemini-auth.ts` → **18 Passed, 0 Failed**.
- `npx tsc --noEmit` → clean (no output).
- `npx eslint --quiet server.ts src/services/geminiService.ts
  src/components/property/AIZoningPanel.tsx
  src/pages/app/FeatureVerificationPage.tsx scripts/test-gemini-auth.ts`
  → clean (no output).
- Diff-check: `git status --short` after commit shows a clean tree; only the
  5 allowlisted files were staged/committed.

## Acceptance criteria
1. Anonymous chat/insights → 401: YES (gate before any model call, after
   validation; asserted by suite + gate-order indices).
2. Guests keep local fallbacks (MarketChat/ParcelInsights), null (never crash)
   for text callers: YES.
3. Authenticated flows unchanged (token forwarded; areaSummary untouched): YES
   (areaSummary block not modified; diff confirms).
4. parseQuery provably ungated; TD-1/R-1 rows updated truthfully: YES in code
   + working-tree ledger rows (commit caveat below).
5. Gates green; only allowlisted files committed: YES.

## Concerns
- `TECH_DEBT.md` and `RISK_REGISTER.md` are matched by `.gitignore:63`
  (`*.md`) and are untracked, so they could NOT be committed without
  `git add -f` (deliberately not done — would break repo ignore convention).
  The TD-1/R-1 row updates exist truthfully in the working tree only; a
  follow-up decision is needed on whether ledger *.md files should be
  force-added or stay working-tree-only.
- HTTP behavior change (documented in brief): unauthenticated chat/insights
  now returns 401 instead of proxying; guests depend on the client fallbacks
  above — no server-side guest fallback was added (per brief, client-side only).
