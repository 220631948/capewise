<!--
FILE: docs/plans/2026-12-06-pbi-053-accessibility-residual.md
PURPOSE: PRAR-X plan draft for the PBI-053 15-minute city / accessibility scorecard RESIDUAL (HEL-28-adjacent / CW-NF-004), reconciled with the owner TDD plan on trunk ec7f2449. Plan authorizes NO code.
LAST-VERIFIED: 2026-12-06
---

# Plan draft — PBI-053 accessibility scorecard: residual scope

## 1. Status & authorization

| Field | Value |
|---|---|
| Status | `PLAN_DRAFT` — no code authorized. HEL-36 gate: per-issue implementation approval required before any repo write. |
| Base | `origin/master` @ `ec7f2449` |
| Shipped core | Owner plan `docs/plans/2026-11-07-pbi-053-accessibility-scorecard-tdd-plan.md` (PARTIALLY IMPLEMENTED, SPEC-UPDATE-087). |

## 2. Goal / obstacle

- **Goal:** move from straight-line-only estimates to routed (pgRouting) or provider-backed isochrones, while preserving the mandatory straight-line disclosure whenever routing is unavailable.
- **Obstacle:** pgRouting is provisioned nowhere in the repo (PostGIS via Drizzle in `src/db`); CoCT transport/MyCiTi open-data rights not yet audited; registry fail-closed for any new transport layers.

## 3. Verified evidence (trunk @ ec7f2449)

- Service: `src/services/urban/AccessibilityScorecardService.ts` — `DeterministicNetworkProviderAdapter` (:49, default provider is deterministic AND unavailable, :18), `AccessibilityScorecardOptions` (:84), `AccessibilityScorecardService` (:90), `validateOrigin` (:160), `countAmenitiesWithinContour` (:174); unavailable path returns `status:'unavailable'` + reason (:58-59), `evidenceTier:'unavailable'` (:132-134) — no fabricated contours (:5).
- Types: `src/types/accessibilityScorecard.ts`.
- Routes: `src/server/routes/accessibilityRoutes.ts` (Express adapter); mounted `server.ts:5871` (`app.use(createAccessibilityRouter(undefined, requireAuth()))`), rate-limited `server.ts:5870`.
- UI: `src/components/property/AccessibilityScorecardCard.tsx` — mandatory disclosure :12 and :210 ("Straight-Line Estimate (~5/10/15 min; unrouted)"); scores :70-73; `data-testid="accessibility-scorecard-card"` :89.
- Backlog: `docs/planning/06-TECHNICAL-ENABLER-BACKLOG.md` PBI-053 row — prerequisite pgRouting, provisioned nowhere.

## 4. Three moves

- **A (best):** routed mode behind a provider flag: keep `DeterministicNetworkProviderAdapter` (unavailable) as default; add `PgRoutingNetworkProviderAdapter` selected only when `PGROUTING_*` env is configured and rights-audited; UI keeps straight-line disclaimer for unrouted results. Truth-in-data preserved.
- **B:** external isochrone API (commercial). Rejected for now: paid service/cloud spend — blocked without separate approval.
- **C:** straight-line-only forever. Rejected: caps the feature's value; but remains the safe default.

## 5. Best move detail (A) — files, TDD sequence

1. Provider interface already exists — **test first:** unit tests asserting default provider yields `status:'unavailable'` and that a stub routed provider flips `evidenceTier` and keeps `geometryKind:'straight-line-estimate'` label on unrouted output.
2. `AccessibilityScorecardService.ts`: add `PgRoutingNetworkProviderAdapter` (env-gated, fails closed when unconfigured).
3. `src/db` (Drizzle) + `server.ts` route: expose `/api/accessibility/scorecard` routed mode only when provider configured.
4. CoCT transport/MyCiTi layers registered with `rights` unset until DATA-027+ audit, then flip.
5. Tests in the accessibility suite; UI test asserting the :210 disclaimer renders whenever `geometryKind` is straight-line.

## 6. Task 0 owner gates (before ANY code)

1. HEL-36 per-issue approval — **not granted**.
2. Infra approval for pgRouting/PostGIS provisioning (separate owner approval; no cloud spend in first slice).
3. Transport data-rights audit + licence-registry entries; licence-gate green.

## 7. Acceptance criteria

- Default (no provider) behaviour byte-identical to today: `status:'unavailable'`, disclaimer shown; routed mode only when explicitly configured; tsc + quality suite green.

## 8. Risks & rollback

- Risk: accidental fabrication when provider half-configured → fail-closed env check. Rollback: delete adapter + env flag; default path untouched.
