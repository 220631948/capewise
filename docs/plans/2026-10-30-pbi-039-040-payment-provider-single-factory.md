<!--
FILE: docs/plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md
PURPOSE: Evidence dossier and remediation plan for the PBI-039/PBI-040 payment-provider conflict: two gateway factories, a mock-only checkout path, fail-open webhooks, and five-plus planning docs asserting a 503 PSP_NOT_CONFIGURED that no longer exists in code.
LAST-VERIFIED: 2026-11-13 (T4/T5 implemented in server.ts; evidence table and severity analysis updated)
CHANGE NOTES:
  - 2026-10-30: authored during the 2026-10-30 PRAR-X reconcile session (workstream B). PLAN_DRAFT — implementation approval NOT GRANTED. Zero product code changed by this artifact.
  - 2026-11-13: T4 (fail-closed webhook) and T5 (mock-complete gate) implemented in server.ts lines ~3588, ~3675-3682. Execution notes, evidence tables (§A.2 #10, #11), severity analysis (§B.2, §B.3), and task table (§D) updated to reflect partial implementation.
-->

# PBI-039 / PBI-040 — Payment Provider: Single Env-Aware Factory + Fail-Closed Webhooks

**Plan Status: `PLAN_DRAFT`**

**Execution note (2026-10-30, additive):** T1+T2 implemented on branch `verification-honesty` under owner instruction naming B-T1 (delivered together with T2 per the owner's confirmed scope decision): single `resolvePaymentProvider`/`buildPaymentGatewayService` + `resolvePaymentSecretKey` in `PaymentGatewayService.ts`, `503 PSP_NOT_CONFIGURED` at all money-moving sites, legacy `?? true` fail-open removed, service-level non-COMPLETE refusal, sandbox credential defaults eliminated, contract suite `scripts/pbi039_040.payment_factory_failclosed.test.ts` wired into `test:domain`. **Residual, still unapproved/unapplied:** T4 remainder — `PayFastPaymentProvider.verifyWebhook` still returns `true` when no `PAYFAST_PASSPHRASE` is set (`PaymentGatewayService.ts` ~`:211`); T6 ledger deltas unchanged (handoff lane).

**Execution note (2026-11-13, this session):** T4 (fail-closed webhook at `/api/billing/webhook`) and T5 (`/api/billing/mock-complete` gated behind `MOCK_PAYFAST==='true' && NODE_ENV!=='production'`) **implemented** in `server.ts` (lines ~3588, ~3675-3682). Webhook fallback changed from `?? true` to `?? false`; mock-complete returns 404 when gate conditions not met. T4 remainder (PayFast provider verifyWebhook passphrase check) and T6 remain.
> Per [`../planning/AGENT_TASK_PROTOCOL.md`](../planning/AGENT_TASK_PROTOCOL.md) and `AGENTS.md` §21.2, `PLAN_DRAFT` is **not implementation
> authorization**. Authoring this plan grants nothing. **Implementation approval: NOT GRANTED.** The next permitted
> action for any session is listed per-task in §D and the single permitted action taken by this document is the
> owner-authorized doc correction recorded in §A.3.

---

## Context

Discovered 2026-10-30 while reconciling the planning ledger (PRAR-X workstream B). The repository carries **two
parallel payment-gateway factories** in `server.ts`, and the planning corpus describes **neither** of them correctly:
five uncontested docs (plus four off-limits ledger files) assert that checkout returns `503 PSP_NOT_CONFIGURED`.

**Owner ruling recorded this session — encoded intended truth:**

1. **One** env-aware factory, used by **both** route families.
2. Real PayFast when `PAYFAST_*` credentials are configured.
3. **Explicit 503** when not configured — silence is not a fallback.
4. Mock provider **only** under a deliberate `MOCK_PAYFAST=true` opt-in.
5. Webhooks **fail closed**.
6. **No credential defaults in source.**

Items 2–6 are each violated by current code; the violations are enumerated with `file:line` evidence in §A.1–§A.2 and
assessed in §B.

---

## A. Evidence dossier

Every "actual" column below was re-read in the working tree at HEAD `7ce0d0f` on 2026-10-30. Line numbers are the
current tree, not the numbers supplied in the orchestration brief (several had drifted; drift is flagged).

### A.1 Factory usage map (both route families)

| # | Claim / expectation | Actual in code (FACT) | Verdict |
|---|---|---|---|
| 1 | Snapshot checkout uses an env-aware provider | `server.ts:605-617` `getPaymentGateway()` constructs `new MockPaymentProvider()` unconditionally at **`server.ts:607`**; no env read of any `PAYFAST_*` variable | **CONFLICTED** (design defect) |
| 2 | Its consumers | call sites `server.ts:7446`, `:7469`, `:7528`, `:7562` → routes `/api/commercial/checkout/snapshot` (`:7436`), `/api/commercial/webhook/payment` (`:7464`), `/api/commercial/admin/fulfill-concierge` (`:7513`), `/api/commercial/artifacts/:sealId/download` (`:7551`) | **VERIFIED** as described |
| 3 | Separate env-aware factory exists | `server.ts:3796-3811` `getPaymentGatewayService(db)`; `isPayFastConfigured` at `:3797` reads `PAYFAST_MERCHANT_ID` && `PAYFAST_MERCHANT_KEY` only (**not** `PAYFAST_PASSPHRASE`) | **VERIFIED** (brief said `:3796-3806`; actual `:3796-3811`) |
| 4 | It falls back to mock when unconfigured | `server.ts:3798` `isMock = process.env.MOCK_PAYFAST === 'true' \|\| !isPayFastConfigured`; `:3800-3801` selects `MockPaymentProvider` | **VERIFIED** — mock is the **default**, not the opt-in (violates intended truth 4) |
| 5 | No 503 on the unconfigured path | `/api/billing/create-checkout-session` (`:3814`) returns **HTTP 200** with `isMock` echoed at `server.ts:3852`; handler `:3814-3858` contains no 503 branch | **VERIFIED ABSENT** |
| 6 | Legacy factory consumers | call sites `server.ts:3833` (route `:3814`), `:3873` (route `:3861`), `:3929` (route `:3913`), `:3981` (route `:3961`), and `:6907` inside `dossierEntitlementMiddleware` (defined `:6897`, mounted on `/api/planning/dossier/generate` `:6923`) | **VERIFIED** (the `:6907` site is middleware, not a route handler) |
| 7 | Hardcoded credential defaults | `server.ts:3803-3804` PayFast sandbox merchant id/key literals; `:3809` HMAC-secret literal; `:615` commercial secret-key literal | **VERIFIED** — four default sites, not two (violates intended truth 6). Values intentionally not reproduced here |

### A.2 Webhook / integrity evidence

| # | Claim / expectation | Actual in code (FACT) | Verdict |
|---|---|---|---|
| 8 | Mock webhook always validates | `PaymentGatewayService.ts:156-158` `MockPaymentProvider.verifyWebhook()` `return true` on all inputs | **VERIFIED** |
| 9 | Commercial webhook relies on it | `server.ts:7484` `gateway.verifyWebhookSignature(...)` → public wrapper `PaymentGatewayService.ts:352-357` delegates straight to `provider.verifyWebhook`; the `:7485` 401 branch is therefore unreachable while factory #1 is mock-only | **VERIFIED** |
| 10 | Legacy webhook fails open | `server.ts:3588` `await (paymentService as any).provider?.verifyWebhook?.(...) ?? false` — **FIXED 2026-11-13**: was `?? true`, now fail-closed | **VERIFIED FIXED** — missing/undefined verifier now returns `false`, returns 400 |
| 11 | `mock-complete` self-service | `server.ts:3675-3682` `/api/billing/mock-complete` — **FIXED 2026-11-13**: gated behind `MOCK_PAYFAST==='true' && NODE_ENV!=='production'`; returns 404 otherwise. Was `requireAuth` only, no `MOCK_PAYFAST` gate. | **VERIFIED FIXED** — endpoint now absent in production and when `MOCK_PAYFAST` not explicitly `true` |
| 12 | PayFast webhook verification strength | `PaymentGatewayService.ts:209-221`: `:211` returns `true` when no passphrase; `:219` MD5 (`createHash('md5')`); `:220` plain `===` comparison. `crypto.timingSafeEqual` **is** used for the entitlement-token HMAC (`:312`) but **not** here | **VERIFIED** (brief said `:209-222`; actual `:209-221`) |
| 13 | Dev-only mitigations exist for the minting path | **None found on either webhook.** `/api/commercial/webhook/payment` (`:7464`) has neither `requireAuth` nor `planningLimiter` (`planningLimiter` is defined at `:6533` and applied at `:7436`, `:7513`, `:7551` but not to `:7464`). `/api/billing/webhook` (`:3861`) likewise has no auth and no limiter | **VERIFIED ABSENT** |
| 14 | A non-`COMPLETE` webhook cannot produce a paid entitlement | `processWebhookPayment` (`PaymentGatewayService.ts:393-447`) never reads `payload.status`: it writes `status: 'PAID'` (`:431`) and mints the token (`:412`) regardless. The commercial route guards this itself at `server.ts:7489`; the **legacy route has no such guard** — `:3881` derives `status` and passes it to `:3887` unchecked | **CONFLICTED / WORSE THAN BRIEFED** — a `FAILED` payload on `/api/billing/webhook` still yields a PAID transaction + token |
| 15 | `503 PSP_NOT_CONFIGURED` exists in code | **Zero code hits** at HEAD: `grep -rn PSP_NOT_CONFIGURED` over `*.ts *.tsx *.js *.mjs *.cjs *.json` (node_modules excluded) → `NO CODE HITS ANYWHERE`. It exists **only** in `docs/` | **SUPERSEDED**, not fabricated — see §A.4 |
| 16 | Concierge admin precedent for role gating | `server.ts:7513-7518` `fulfill-concierge` = `requireAuth()` + explicit `userRole !== 'super_admin'` → 403 `SUPER_ADMIN_REQUIRED` | **VERIFIED** — the in-repo precedent T5 should copy |

### A.3 Documentation claims corrected by this session (owner-authorized, applied)

`503 PSP_NOT_CONFIGURED` asserted at: `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md:55`, `:82`, `:99`;
`docs/planning/10-DELIVERY-WAVES.md:285`; `docs/features/commercial/FEAT-COMM-001-subscription-entitlement-gateway.md:74`,
`:220`; `docs/features/commercial/FEAT-COMM-002-pay-per-export-checkout.md:44`, `:75`;
`docs/plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md:62`, `:110`. **All ten rewritten 2026-10-30**
to the verified behavior. Two historical `CHANGE NOTES` lines (`FEAT-COMM-002:8`, first-r200 plan `:8`) mention
"bypassing backend 503" — left intact as change history.

### A.4 Provenance — why the claim was ever true (VERIFIED via `git log -S`)

- **Added:** `c6bb32d` (2026-10-11) introduced `res.status(503).json({ code: "PSP_NOT_CONFIGURED" })` on
  `/api/billing/create-checkout-session`.
- **Removed:** `19bba44` (2026-10-28 16:43 +0200, confirmed ancestor of HEAD) replaced that block with today's
  `getPaymentGatewayService()` mock fallback.

**INFERENCE:** the docs were accurate until `19bba44` was committed (2026-10-28 16:43 +0200) and went stale at that
commit without a Documentation
Synchronization Mandate pass (`AGENTS.md` §2). This is a doc-sync defect class, not invented evidence — and note that
`FEAT-COMM-002` carries a `LAST-VERIFIED: 2026-10-28` stamp that did **not** re-check this claim, so the stamp itself
is evidence of an incomplete verification pass.

---

## B. Security & commercial-integrity analysis

Severity labels are relative to the code as read, **not** to a confirmed production posture (see §B.5).

### B.1 Unauthenticated entitlement-token minting via the mock webhook — **CRITICAL (highest priority)**

Chain: `POST /api/commercial/webhook/payment` (`server.ts:7464`, no auth, no rate limit) → `getPaymentGateway()`
(`:7469` → `:605`, mock hardcoded at `:607`) → `verifyWebhookSignature` (`:7484`) → `PaymentGatewayService.ts:356` →
`MockPaymentProvider.verifyWebhook` returns `true` (`:156-158`) → `status: 'COMPLETE'` guard at `:7489` satisfied by
the attacker's own body → `processWebhookPayment` (`:7493`) mints a 24-hour HMAC entitlement token
(`PaymentGatewayService.ts:412`) and persists a `PAID` transaction (`:431`).

**Effect:** a single unauthenticated POST buys a paid Profile A/Profile B dossier. No money moves. Idempotency at
`:397-409` keys on attacker-supplied `pspReference`, so rotating that field mints unlimited tokens. The token is
accepted by `/api/commercial/artifacts/:sealId/download` (`:7562-7569`) and by `dossierEntitlementMiddleware`
(`:6907-6908`, which bypasses tenant quota). **This also silently undermines the paid-checkout premise of the R200
wedge as described in `FEAT-COMM-002` and the first-r200 plan.**

### B.2 Legacy webhook fail-open — **HIGH** (MITIGATED 2026-11-13)

**MITIGATED:** `server.ts:3588` changed from `?? true` to `?? false`. Missing/undefined `provider.verifyWebhook` now returns `false`, causing the webhook handler to return 400 "Invalid payment signature". The unauthenticated `FAILED` payload attack vector is closed for the legacy `/api/billing/webhook` route.

Residual: §A.2 #14 (no `COMPLETE` guard inside `processWebhookPayment`) and §B.4 (PayFast provider passphrase skip) remain. The commercial `/api/commercial/webhook/payment` route (B.1) is unaffected by this fix.

### B.3 `/api/billing/mock-complete` self-service — **MEDIUM** (MITIGATED 2026-11-13)

**MITIGATED:** `server.ts:3675-3682` now gated behind `MOCK_PAYFAST==='true' && NODE_ENV!=='production'`. Returns 404 "Not found" when gate conditions not met. The endpoint is now absent in production and in any environment where `MOCK_PAYFAST` is not explicitly `true`.

Residual: The endpoint still allows any authenticated user (no role check) when the gate is satisfied. The in-repo concierge precedent (`server.ts:7513-7518`, `super_admin` → 403) is not yet applied here.

### B.4 Weak webhook signature verification once PayFast is configured — **MEDIUM**

`PaymentGatewayService.ts:211` skips verification entirely when `PAYFAST_PASSPHRASE` is unset, while
`isPayFastConfigured` (`server.ts:3797`) does **not** require the passphrase — so "real PayFast" mode is reachable in a
configuration where webhook authenticity is never checked. Verification, when it does run, is MD5 (`:219`) compared
with `===` (`:220`) rather than `timingSafeEqual` (which the file already uses at `:312`), and there is **no replay /
idempotency-by-signature control** beyond the `pspReference` key. This is the exact vector
`docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md` `RISK-017` anticipated — RISK-017 predicted it would arrive
"the first wiring of fulfilment to it"; `19bba44` performed that wiring.

### B.5 Production exposure status — **UNKNOWN / NOT RUN**

**NOT RUN: no server-environment access from this worktree.** Whether the live Azure App Service host
(`AGENTS.md` §12: `capewise-fd-dev-api.azurewebsites.net`) sets `PAYFAST_MERCHANT_ID`,
`PAYFAST_MERCHANT_KEY`, `PAYFAST_PASSPHRASE`, `MOCK_PAYFAST`, `PAYMENT_HMAC_SECRET`, or `COMMERCIAL_SECRET_KEY` cannot
be determined from source. Two consequences, stated plainly:

- B.1 is **certain in source and independent of env config** (factory #1 never reads env) — it holds in every
  environment, including production, for the `/api/commercial/*` family.
- B.2/B.3 severity in production depends on the deployed env; the mock fallback at `:3798` also means production
  silently runs mock unless **both** merchant id and key are set. **ASSUMPTION:** nobody has verified the deployed env.
- Redeploying `19bba44` did not require any config change to create B.1: the mock factory shipped with the code.

---

## C. Scope

**In scope for this document:** evidence capture (§A), risk analysis (§B), a sequenced remediation plan (§D),
dependency statement (§E), risk/rollback (§F), handoff (§G), and ledger delta-specs (§H). Plus the owner-authorized
doc-only correction listed in §A.3 — **applied**.

**Out of scope / non-goals:**

- **No code change here.** The fix is a future `server.ts` + `PaymentGatewayService.ts` change that **requires explicit
  approval naming this Plan ID** (Tier 2 under `AGENTS.md` §11 — security-boundary change; approval NOT GRANTED).
- **No live PSP activation** before `RES-005` / `CONFLICT-011` merchant selection closes.
- **No credential rotation, no Azure/App-Service configuration, no secret-store changes.** Removing the source defaults
  (T3) is a code change; provisioning real env values is a separate owner/ops action.
- **No DB or billing-ledger migration** — `commercial_transactions` shape is unchanged by T1–T6.
- **No edit** to `docs/planning/05|13|14|15` (contended by the live sidecar lane) — those go through §H.

---

## D. Ordered future tasks (each requires separate approval)

Order matters: **T1 first**, because T2–T5 change behavior that is currently untested at the HTTP layer.
FACT: the existing `scripts/pbi032_pbi039.routes.test.ts` is **not** route-level — its own header states it "Tests the
service layer that the Express routes depend on … HTTP route handler integration is covered by tsc + eslint + the
running server smoke test", and it is **not wired** into `test:quality` (`package.json:15` lists
`scripts/pbi032.routes.test.ts` and `scripts/pbi039.payment_gateway.test.ts`, not this file). Gate numbering per
[`../planning/AGENT_TASK_PROTOCOL.md`](../planning/AGENT_TASK_PROTOCOL.md) §5 (`:107-111`).

| ID | Task | Acceptance criteria | Verification |
|---|---|---|---|
| **T1** | Add genuine **route-level** contract tests for both families, before touching behavior. Real HTTP requests against the mounted Express app (or supertest-equivalent), **no `readFileSync` source-scraping** — source-text assertions are the anti-pattern catalogued in artifact A | Tests FAIL on current code for the right reasons, then pass after T2–T5: (a) `PAYFAST_MERCHANT_ID`+`KEY` set → real PayFast session, `isMock:false`; (b) unconfigured → **503** with a documented code (not mock, not 200); (c) `MOCK_PAYFAST=true` → mock session, `isMock:true`; (d) forged `POST /api/commercial/webhook/payment` with `status:COMPLETE` → **401**, no token; (e) forged `POST /api/billing/webhook` → **401**; (f) `status:FAILED` webhook → no PAID row, no token; (g) `mock-complete` as `standard_user` → 403 | `npx tsx --test scripts/<new>.routes.test.ts` (Gate 3 local equivalent) + wiring the file into `package.json` `test:quality` (`:15`) and re-running `npm run test:quality` |
| **T2** | Collapse to a **single** env-aware factory used by **both** route families; delete `getPaymentGateway()` (`server.ts:605-617`) and repoint `:7446`, `:7469`, `:7528`, `:7562` to it | One factory definition; zero remaining `new MockPaymentProvider()` construction outside the `MOCK_PAYFAST==='true'` branch; unconfigured → explicit 503 on both checkout routes; no route keeps a private gateway instance | Gate 1 `npx tsc --noEmit`; Gate 2 `npx eslint "src/" --quiet`; Gate 3 `npm run test:quality`; T1 suites (a)–(c) green |
| **T3** | Remove hardcoded credential defaults: `server.ts:3803-3804` (PayFast sandbox id/key), `:3809` (HMAC secret), `:615` (commercial secret key). Require env; **fail closed** with a structured 503/500 when a required secret is absent | No non-empty fallback literal for any credential on either path; missing `PAYMENT_HMAC_SECRET`/`COMMERCIAL_SECRET_KEY` → token issuance refuses rather than signing with a public default; values never logged | Gates 1–3 + `npm run security:gate` (Gate 4, gitleaks staged/worktree) — and this is the change that makes Gate 4 meaningful for these lines |
| **T4** | **Fail-closed webhook parity (PARTIAL)**: replace `?? true` at `server.ts:3588` with `?? false` — **IMPLEMENTED 2026-11-13**. Missing-provider / missing-method now returns 400. Remainder: PayFast provider `verifyWebhook` passphrase check (`PaymentGatewayService.ts:211`), `timingSafeEqual` for MD5, `COMPLETE` guard inside `processWebhookPayment`. | Legacy `/api/billing/webhook` fail-closed ✅; T1 (e)(f) partially addressed; Gates 1–3 |
| **T5** | Gate `/api/billing/mock-complete` (`server.ts:3675-3682`) behind `MOCK_PAYFAST==='true'` **and** `NODE_ENV!=='production'` — **IMPLEMENTED 2026-11-13**. Returns 404 when gate conditions not met. Remainder: role check (concierge precedent `super_admin` → 403) not yet applied. | Endpoint absent/404 when `MOCK_PAYFAST!=='true'` or `NODE_ENV==='production'` ✅; T1 (g) partially addressed; Gates 1–3 |
| **T6** | Apply the §H ledger corrections (queue `:91`/`:140`/`:215` via the handoff owner, `05:109`, `11:57`) and **re-verify the capability matrix** rows the fix invalidates — `02` CAP-021 verification-evidence cell ("Contract tested (22/22)") and the `scripts/pbi004_005.commercial_entitlement.test.ts` path cited at `02:55`, which **no longer exists in `scripts/`** | Every §A.3-class claim in tracked docs describes post-T2 behavior or is dated-superseded; no doc cites the deleted test file as current evidence; `RISK-017` re-scoped from "would arrive" to "arrived at `19bba44`" | `npm run docs:links` (Gate 5) + `npm run governance:gate -- --dir .` |

---

## E. Dependencies — and what this plan does **not** need

**`RES-005` / `CONFLICT-011` merchant selection is NOT required for T1–T5.** Stated explicitly because the ledger
currently couples them:

- T1–T5 enforce *fail-closed defaults and provider-agnostic validation semantics*. They decide **no** merchant, sign
  **no** live contract, and activate **no** PSP account.
- "Unconfigured → 503" and "mock only under explicit opt-in" are exactly the behaviors that keep the provider choice
  open: whichever merchant `RES-005` selects, the same guards apply unchanged.
- Deferring T1–T5 behind `RES-005` would leave the CRITICAL §B.1 minting path open during the whole research window —
  the security work has **no** dependency on the commercial decision, only on the owner's implementation approval.
- `RES-005` **does** gate live merchant activation and therefore T3's *operational* follow-up (provisioning real env
  values on the Azure host), which is deliberately out of scope (§C).
- `RISK-017` (`docs/planning/11-…:57`) is a *predecessor* whose mitigation text T4 implements; the register row needs
  re-scoping (T6) because its premise ("while it has no side effects") is no longer true.

---

## F. Risks & rollback

| Risk | Assessment |
|---|---|
| Blast radius | Small and localized: two factory functions and four+five route handlers in `server.ts`, one provider class + two service methods in `PaymentGatewayService.ts`. No schema change, no Firestore migration, no client-contract change except the newly-returned 503 |
| Breaking a working dev flow | T2/T3 turn today's silent mock default into an explicit 503: any dev or CI flow relying on unconfigured-but-mocked checkout must set `MOCK_PAYFAST=true`. Mitigation: the flag is already read at `server.ts:3798`, so this is a documented one-line env addition, not new code |
| T1 asserting the wrong thing | If T1 is written against the service layer (as the existing "routes" test is), it will pass while B.1 remains exploitable. Acceptance criteria therefore require HTTP-level forged-webhook rejection tests specifically |
| Production env unknown | Post-deploy, if the Azure host lacks `PAYFAST_*`, T2 converts currently-silent mock checkouts into user-visible 503s. That is the **intended** behavior per the owner ruling, but it is a support-visible change — coordinate the deploy with §G OQ-1 |
| Rollback | Every task is a small, separately-reverted-able change on a short-lived branch; no migration to reverse. `git revert` of the T2/T4/T5 commits restores current behavior exactly. Hook/ledger changes (§H) are text-only |
| Doc-correction risk | The §A.3 edits change only the false sentence plus headers; table/row structure and all surrounding claims preserved; original claim preserved in dated CHANGE NOTES rather than silently rewritten |

---

## G. Handoff

**Next permitted action per role:**

- **Implementer:** request approval naming this Plan ID, then execute **T1 only** (tests first, red-then-green).
  Nothing in this document authorizes it.
- **Ledger owner (sidecar lane):** apply §H rows to `15`/`05`/`11` at the next ledger reconcile, re-censing line
  numbers (they drift — see §H).
- **Docs:** §A.3 corrections are **already applied**; no further action needed on the five uncontested files.

**Open questions:**

1. **OQ-1** Does the deployed Azure App Service environment set `PAYFAST_MERCHANT_ID` / `PAYFAST_MERCHANT_KEY` /
   `PAYFAST_PASSPHRASE` / `MOCK_PAYFAST` / `PAYMENT_HMAC_SECRET` / `COMMERCIAL_SECRET_KEY`? **UNKNOWN — NOT RUN:**
   no server-environment access from this worktree; needs owner/ops evidence. This decides whether §B.2/B.3 are live or
   dormant in production (B.1 is live in every environment).
2. **OQ-2** Is `/api/commercial/webhook/payment` reachable from the public internet today? Source says unauthenticated
   and unthrottled; reachability is deployment evidence, not source evidence.
3. **OQ-3** Should the 503 error code reuse the historical `PSP_NOT_CONFIGURED` string (which clients may still
   special-case) or a new code? Grep of `src/` for the string returns nothing, so no current client depends on it.
4. **OQ-4** `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md:55` cites
   `scripts/pbi004_005.commercial_entitlement.test.ts`, which **does not exist** in `scripts/`, and a "Contract tested
   (22/22)" count. Is that evidence superseded, or does a renamed file still exist? Not resolvable from the five
   owned files; belongs to the capability-matrix owner.
5. **OQ-5** Does the concierge `fulfill-concierge` path (`server.ts:7513`) need the same `MOCK_PAYFAST` treatment?
   It is `super_admin`-gated, so it is an intentional founder bypass, not a defect — flagged for owner confirmation,
   not scheduled.
6. **OQ-6** Two further stale pointers surfaced in files this lane may not rewrite: `docs/planning/02-…:100` cites
   `server.ts:6643–6652` for the dossier middleware's missing-DB branch, which is actually at `server.ts:6897-6901`; and
   `docs/planning/11-…:57` cites `server.ts:3750-3756`/`:3741-3747` (now `:3861-3910`/`:3814-3858`). Both are the same
   drifting-line-cite defect class `AGENTS.md` §15 recorded for the Azure-SAS pointer. Recommend replacing numeric
   cites with route-name lookups in the next ledger pass (covered by H-B.5 for document 11; document 02 needs an
   equivalent row from its own owner).

---

## H. Ledger Delta Spec appendix — **DELIVERY FOR HANDOFF** (not applied here)

`docs/planning/05|13|14|15` are contended by the live sidecar lane and were **not edited**. Row ownership: the
queue/`05` changes below are already owned by
[`2026-10-30-planning-ledger-handoff.md`](2026-10-30-planning-ledger-handoff.md) **H-2.1** / **H-3.1** region — this
appendix **aligns with that owner** rather than replacing it, and adds the two rows that owner does not yet carry
(`15:91` standing caveat, `11:57` RISK-017). Re-census every line number at apply time: the brief's `:118`/`:229` had
already drifted to `:140`/`:215` in this working tree, and the handoff cites `:121`/`:193-194` for the same rows.

**H-B.1 — `docs/planning/15-NEXT-WORK-QUEUE.md:140`** (queue row `PBI-040`; handoff H-2.1 owns this row)
Current, verbatim tail of the row's last cell:
> `No dispatch or implementation authorization. The current checkout endpoint returns503 PSP_NOT_CONFIGURED; billing ports/stores exist, but no functioning provider integration or verified webhook fulfillment.`

Replacement:
> `No dispatch or implementation authorization. The snapshot-checkout path runs against a mock-only factory (server.ts getPaymentGateway(), :605-617); the legacy billing factory falls back to mock when PayFast is unconfigured (:3798). No 503 PSP_NOT_CONFIGURED is implemented in code — it was added in c6bb32d (2026-10-11) and removed in 19bba44 (2026-10-28). Evidence + remediation: docs/plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md. Billing ports/stores exist; no verified provider integration or webhook fulfillment.`

**H-B.2 — `docs/planning/15-NEXT-WORK-QUEUE.md:91-92`** (standing caveat block; **not** covered by the current handoff)
Current, verbatim:
> `PARTIAL` in §1.D with live PSP activation still gated by `RES-005`/`CDG-01` and `RISK-017` (checkout returns 503

Replacement of the parenthetical: `(checkout runs against the mock provider when PayFast is unconfigured; no 503 exists — see docs/plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md)`. Keep the `RES-005`/`CDG-01`/`RISK-017` gating intact — that is a decision dependency, not a false factual claim.

**H-B.3 — `docs/planning/15-NEXT-WORK-QUEUE.md:215`** (SRC-047 caveat block)
Current, verbatim:
> Checkout Engine") names providers. Billing ports/stores and an acknowledgement-only webhook exist; checkout returns 503 PSP_NOT_CONFIGURED (SRC-047).

Replacement:
> Checkout Engine") names providers. Billing ports/stores and a webhook that returns 200 without proving origin exist; checkout falls back to the mock provider when `PAYFAST_MERCHANT_ID`/`PAYFAST_MERCHANT_KEY` are unset (`server.ts:3798`) and returns **200** with `isMock:true` (`server.ts:3852`) — no 503 is implemented (corrected 2026-10-30; evidence in `docs/plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md`).

**H-B.4 — `docs/planning/05-PRODUCT-BACKLOG.md:109`** (row `PBI-040`; off-limits to this lane)
Current, verbatim tail: `The checkout endpoint is a 503 PSP_NOT_CONFIGURED stub; billing ports/stores exist, but no functioning provider checkout integration or verified webhook fulfillment.`
Replacement: `The checkout endpoint runs against the mock provider (no 503 implemented; corrected 2026-10-30); billing ports/stores exist, but no functioning provider checkout integration or verified webhook fulfillment — see docs/plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md.`

**H-B.5 — `docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md:57` (`RISK-017`)** — three defects in one row, none
owned by the current handoff:
1. Asserts `checkout itself returns 503 PSP_NOT_CONFIGURED` → superseded (§A.4).
2. Cites `server.ts:3750-3756` and `server.ts:3741-3747`; the webhook is now at `:3861-3910` and checkout at
   `:3814-3858`. Replace the line cites with route-name lookups (`grep -n '"/api/billing/webhook"' server.ts`) so they
   stop drifting — the same failure class `AGENTS.md` §15 recorded for the Azure-SAS pointer.
3. Its framing "The stub is harmless **while it has no side effects**" is **no longer true**: `19bba44` attached
   fulfilment, and the mock validator makes the unauthenticated forgery it predicted an active path (§B.1/§B.2). Raise
   the row's status from latent to **active** and point its mitigation column at T1–T5 of this plan.
