# Task 2 brief — ID-gate gemini chat/insights (P0 security, closes TD-1)

## TASK

Close the High-severity quota-burn vector: require Firebase ID tokens on
`POST /api/gemini` chat/insights actions, forward tokens from all client
callers, and degrade guests to local fallbacks. `parseQuery` stays public.

## PURPOSE

chat/insights invoke pro models with thinking + search grounding, currently
open to anonymous burn (only rate-limited). areaSummary already proved the
gate pattern; extend it to the expensive actions without breaking the
public-first guest map journey.

## USER VALUE

AI features survive (no quota death); guests keep working map/AI via fallbacks.

## SCOPE

- `server.ts` ONLY in the `/api/gemini` handler: for `chat`/`insights`, require
  `Authorization: Bearer`, `verifyIdToken`, 401 on missing/invalid — mirror the
  areaSummary block (lines ~1115-1124). `parseQuery` UNCHANGED (public).
  Update the handler's §10 header CHANGE NOTES (TD-1 line).
- `src/services/geminiService.ts`: obtain `await auth.currentUser?.getIdToken()`
  (import auth from `@/lib/firebase`; see azureStorageProvider:75-94 pattern);
  attach `Authorization` on the chat/insights proxy paths (streamMarketChat,
  generateText, generateAdvancedReport, streamParcelInsights proxy). No token
  (guest) or HTTP 401 → local deterministic fallback where one exists
  (streamMarketChat→streamLocalMarketChat; streamParcelInsights already falls
  back — ensure 401 routes there, not an error yield); generateText/
  generateAdvancedReport return null on 401 (callers already null-handle).
  parseSpatialQuery UNCHANGED. PII scrubbing UNCHANGED.
- `src/components/property/AIZoningPanel.tsx` (~line 72) and
  `src/pages/app/FeatureVerificationPage.tsx` (~line 259) direct fetches: add
  the same Bearer token + 401 → existing error UI. Nothing else in those files.
- NEW `scripts/test-gemini-auth.ts` (server.ts boots on import so NO imports —
  file-content assertions, capewise-quality precedent): server gates chat AND
  insights with verifyIdToken + 401; parseQuery has no gate; geminiService sends
  Authorization on chat/insights paths; AIZoningPanel/FeatureVerification send
  it too.
- EDIT `TECH_DEBT.md` TD-1 row → Resolved (chat/insights gated; parseQuery
  intentionally public: cheap model + limiter + validation; revisit on abuse).
  EDIT `RISK_REGISTER.md` R-1 row → Mitigated/closed with same note.
- Gates: tsc, eslint on touched files, new tsx suite, diff-check — green.
- Commit ONLY allowlisted files:
  `fix(security): ID-gate gemini chat/insights, close TD-1 quota-burn (task 2)`.

## OUT OF SCOPE

areaSummary (done), parseQuery gating, limiter tuning, other endpoints,
any UI redesign, pushing/merging, non-allowlisted files.

## FILES / MODULES (allowlist)

- `server.ts` (gemini handler only)
- `src/services/geminiService.ts`
- `src/components/property/AIZoningPanel.tsx` (fetch block only)
- `src/pages/app/FeatureVerificationPage.tsx` (fetch block only)
- `scripts/test-gemini-auth.ts` (new)
- `TECH_DEBT.md` (TD-1 row only)
- `RISK_REGISTER.md` (R-1 row only)

## INTERFACES

HTTP: chat/insights now 401 without valid token (documented behavior change).
JS: no signature changes; nullability contracts preserved (null = unavailable).

## DEPENDENCIES

None new (firebase auth client already a dep; admin SDK server-side exists).

## ACCEPTANCE CRITERIA

1. Anonymous chat/insights → 401 (assert via file-content test + handler order:
   gate runs BEFORE any model call, AFTER input validation).
2. Guests still get local-fallback answers in MarketChat/ParcelInsights; text
   callers see unavailable (null), never a crash.
3. Authenticated flows unchanged (token forwarded; areaSummary untouched).
4. parseQuery provably ungated; TD-1/R-1 rows updated truthfully.
5. Gates green; only allowlisted files committed.

## TEST / SECURITY / GIS / A11Y / PERFORMANCE

Tests: new file-content suite. Security: tokens never logged; no token in URLs;
PII scrub preserved. GIS/A11y/Performance: none (error/notice strings only;
keep existing UI text patterns).

## EVIDENCE REQUIREMENTS

Report quotes gates + suite summary + the exact gate-order lines + SHA.

## STOP CONDITIONS

- Pre-start status must be clean; any dirt → BLOCKED.
- If a caller needs more than token+401 handling (e.g. redesign), stop
  (NEEDS_CONTEXT), don't expand.
- Never commit non-allowlisted files; never push/reset/clean.
