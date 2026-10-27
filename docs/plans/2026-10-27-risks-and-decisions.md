<!--
FILE: docs/plans/2026-10-27-risks-and-decisions.md
PURPOSE: Risks introduced by the 2026-10-27 fixes, open decisions requiring owner input, and assumptions that must be verified.
LAST-VERIFIED: 2026-10-27
AUTHORITY: Medium (dated risk record; RISK-ASSUMPTION-DECISION register remains authoritative)
CHANGE NOTES:
  - 2026-10-27: Initial draft recorded six open decisions awaiting owner input.
  - 2026-10-27 (second batch): D1, D2, D4 decided and implemented; D3/D5/D6 resolved; D7 (egress) deferred; risks R-05..R-07 added.
-->

# Risks & Decisions — 2026-10-27

> **Record ID:** `RISKS-2026-10-27`
> **Companion documents:** [Assessment](./2026-10-27-repository-assessment.md) ·
> [Defect register](./2026-10-27-architecture-and-defect-register.md) ·
> [Implementation & validation](./2026-10-27-implementation-and-validation-plan.md)
> **Rule:** nothing here overrides the standing risk register
> ([`11-RISK-ASSUMPTION-DECISION-REGISTER`](../planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md)).

---

## A. Risks introduced by this pass

| ID | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| **R-01** | Stricter `validateGeometry` rejects a drawn/imported shape that previously passed because its ring was unclosed or had a non-finite position | Medium | Low–Medium | Only closed rings of ≥4 in-range positions pass; MapLibre draw output is closed. The old "valid" path was silently corrupting analysis. Existing valid-polygon assertion still passes. Revert is one file. |
| **R-02** | Properties without Google Solar coverage now show a no-coverage card instead of numbers, which users may read as a regression | High (coverage-dependent) | Low | Card states why no number is shown; no invented data can be mistaken for a municipal model. If a heuristic is later desired, it needs its own labelled component and must never carry a CoCT badge. |
| **R-03** | Statutory-rate output changes: canonical R300,000 exclusion / FY2025 factors replace the local R450,000 / `0.006843` / `0.013686` variants | Certain | Medium (live screens) | The canonical matrix also applies the band rebate, so a standard-band R1,000,000 residential property moves R368 → R312/month and commercial R1,050 → R893. Numbers are lower but match the single documented source. Revert is file-level. |
| **R-04** | The documents could be read as closing audit P0s that remain open | Low | Medium | Every document labels D-06..D-09 `OPEN`/`DEFERRED`/`BLOCKED` and points at the standing audit. |
| **R-05** | The canonical matrix applies `band.rebatePercent` (15%) to commercial valuations too; no tariff-book evidence was checked offline | Medium | Medium | Recorded as assumption A6; do not promote export text to a statutory claim before owner verification. |
| **R-06** | `reprojectLoToWgs84` now returns `null` for NaN/Null-Island instead of a Cape Town coordinate | Low | Low | `getLiveErfRecord` returns `null`; no other caller exists. A caller that relied on the substitution was already producing a wrong parcel. |
| **R-07** | Lasso/box selection now blocks every invalid geometry, so more selections are rejected | Medium | Low | Errors carry `errorReason`; MapLibre draw emits closed rings, so valid selections are unaffected. |
| **R-08** | Canonical zoning classification now drives rates where a code/string exists | Low | Low | Mixed-use and industrial scenarios use the commercial factor (previously only category `Commercial` did); the suitability drawer no longer applies the commercial factor to residential parcels. |

## B. Risks that remain outside this pass

- **D-04 residual** (Postgres rates function) cannot be fixed without changing a seeded schema
  object; that is a migration decision.
- **D-06 tile tenancy** cannot be assessed from this worktree while `server.ts` carries uncommitted
  feature work; a source fix here would mix workstreams.
- **D-07 dossier authenticity** requires an architectural decision (what is sealed, where the key
  lives, what a verifier can actually prove), not a patch.
- **D-08 egress contract** still disagrees with the direct server-side fetches; see C.1.
- **D-11 timeline percent labels** are 100× too small; the fix needs a fiscal-year display decision.

## C. Decisions resolved (2026-10-27, agent-decided)

| # | Decision | Chosen | Rationale |
|---|---|---|---|
| **D1** | Block lasso/box selection on every invalid geometry, or only self-intersection? | **Block on any `isValid:false`**, showing `errorReason` | The gate now rejects range/closure failures that were silently corrupting selection; surfacing the reason is more useful than ignoring it. Implemented at `MapPage.tsx:2946`; regression check 42. |
| **D2** | Keep, mount, or delete `TariffEstimator`? | **Keep exported, do not mount** | Its water/sanitation/refuse/electricity constants are FY2024/25 and unverified against the current tariff book (A4). Mounting would present stale utilities. The header now states it is unmounted and that rates are canonical FY2025 while utilities remain FY2024/25. |
| **D3** | Who owns the seven-file rates batch? | **This pass**, as a dedicated batch | Eight TS sites were repointed to the canonical matrix; the Postgres PL/pgSQL mirror remains open because SQL cannot import TS and changing seeded bands is a data/migration action (D-04 residual). |
| **D4** | Lo19 invalid input: throw, return `null`, or flagged fallback? | **Return `null`**, never a Cape Town coordinate; fix the sign | PROJ Lo19 (`+proj=tmerc +lon_0=19 +axis=wsu`) returns `45803.28, 3742119.36` for `18.5053429, -33.8047966`. The old function returned the mirrored longitude; it now matches PROJ within `1e-4` and rejects NaN/Null Island. Regression check 40. |
| **D5** | Does `COCT_TEMPORAL_VALUATION_BANDS['2025']` mean FY2024/25 or FY2025/26? | **Treat keys as fiscal-year-start labels** (July 2025 → `'2025'`), matching the date resolver and `AGENTS.md` §5 naming | No source can confirm the statutory year offline. Do not relabel; the canonical table stays authoritative and `TariffEstimator` remains unmounted with the mixed-year note. |
| **D6** | Keep the Postgres rates function as-is? | **Yes, for now — recorded as residual debt** | It mirrors the canonical factors with no way to import the TS table. A regenerated seed/lookup is a migration decision, not a source edit. |

### C.1 Deferred decision

| # | Decision | Status | Why deferred |
|---|---|---|---|
| **D7** | Declare `solar.googleapis.com` / `places.googleapis.com` in the `/api/proxy` allowlist, or narrow the egress-contract wording? | **Open — solar workstream / owner** | `AGENTS.md` §13 makes the two locations one contract. Changing `server.ts` here would mix the dirty PBI-028 workstream; wording without enforcement would weaken the rule. |

## D. Assumptions to verify

| # | Assumption | Verification needed |
|---|---|---|
| A1 | Google Solar returns `solarPotential` for Cape Town properties | One live call per pilot suburb; record coverage rate |
| A2 | Closed rings of ≥4 positions are the only shape MapLibre Draw emits | Browser draw probe with polygon, rectangle and freehand lasso |
| A3 | `computeValuationMatrix` selects commercial/industrial factors correctly for `'General Business GB1'` / `'General Industrial GI1'` | **Verified 2026-10-27** (local probe, R1,000,000, band `2025`): residential `312`, commercial `893`, industrial `893`; commercial/industrial report `isCommercial=true` and `exempt=0`. Residential matches the audit's canonical `312` figure. |
| A4 | The utility constants (water/sanitation/refuse/electricity) are still the applicable tariff-book values | Owner confirmation against the current City tariff book before any mount |
| A5 | The two pre-existing `docs:links` targets are intentionally untracked | Owner confirms whether `PROJECT_MAP.md` belongs in the repo, or the link should be removed |
| A6 | `computeValuationMatrix` applies the 15% band rebate to commercial valuations as well as residential | Owner/tariff-book check before any commercial output is described as statutory |
| A7 | Lo19 inputs arrive as (westing, southing), matching PROJ `+axis=wsu` | Confirm the field order that feeds `getLiveErfRecord` from CoCT/ArcGIS responses |

## E. Follow-up sequence (recommended)

1. **A4 + A5 + A6** — settle the utility constants, the two link targets, and whether the canonical
   commercial rebate is statutory before promoting any rate text.
2. **D-04 residual** — regenerate the Postgres rates function from the TS band table in an owned
   migration; never hand-edit the mirrors.
3. **D-08** — decide allowlist declarations versus contract wording, then dual-write in one change.
4. **D-11** — fix the timeline percent display once the fiscal-year labels are agreed.
5. **Browser QA** — exercise an invalid lasso (expect the reason) and a no-coverage solar property
   (expect the card) before merge.
