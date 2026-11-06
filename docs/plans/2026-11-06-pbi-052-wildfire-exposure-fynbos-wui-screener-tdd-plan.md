<!--
FILE: docs/plans/2026-11-06-pbi-052-wildfire-exposure-fynbos-wui-screener-tdd-plan.md
PURPOSE: PRAR-X Level A TDD implementation plan for PBI-052 (Wildfire Exposure & Fynbos WUI
         Screener, FEAT-ENV-001). Governs the residual completion and verification scope:
         the bounded core landed on master 2026-11-05; boundary data, dossier integration,
         burn-scar enrichment, and provider/runtime verification remain.
LAST-VERIFIED: 2026-11-06
AUTHORITY: High (Implementation Plan) once the owner decisions in §4 are recorded. This plan
         authorizes no code until then; it records verified baseline facts and open gates.
CHANGE NOTES:
  - 2026-11-06: Plan authored, closing the plan-coverage gap flagged by the 2026-11-06
    eligibility audit (code landed via fa48a423 with no dedicated docs/plans/ plan).
  - 2026-11-05: Core bounded implementation merged to master (upstream of this plan).
-->

# PBI-052 — Wildfire Exposure & Fynbos WUI Screener: PRAR-X TDD Implementation Plan

> **Status:** `PLAN_DRAFT` — residual scope only; core implementation landed `fa48a423` (2026-11-05)
> **Planning authority:** feature spec [`FEAT-ENV-001`](../plans/features/environmental-intelligence.md) (2026-11-05); QDR-130..137 feature-unblocking interview (2026-11-05) — no PBI-052-specific QDR exists yet
> **Backlog:** `PBI-052`, `P1`, registered in [`15-NEXT-WORK-QUEUE.md`](../planning/15-NEXT-WORK-QUEUE.md) §1.B #10
> **Parent Feature:** `FEAT-ENV-001` — Wildfire Exposure & Environmental Risk Intelligence
> **Queue Location:** §1.B `NEXT` #10 (row reads "Feature plan authored … Prerequisites: PBI-051" — both halves are stale; see §3 and §11)

---

## 1. Executive Summary & Problem Statement

Cape Peninsula, Table Mountain slope, and Helderberg properties carry severe annual wildfire exposure along the urban-wildland interface (WUI). Buyers, insurers, and developers need a verified screen: distance to the nearest Fynbos/vegetation boundary, recent thermal-anomaly proximity, and fuel-load context, delivered with the same evidence-tier discipline as the flood and heritage screeners.

A bounded core implementation landed on master on 2026-11-05 (`fa48a423`). This plan exists because the queue row still describes the item as unstarted and prerequisite-blocked, which no longer matches the repository. The residual work is verification and completion, not greenfield construction.

## 2. Verified Baseline (FACT, 2026-11-06, read from `origin/master`)

| Element | Path / evidence |
|---|---|
| Risk service | `src/services/environmental/wildfireRiskService.ts` (EPSG:4326 validation, bounded FIRMS request, Tier-1 provenance, explicit upstream-unavailability reporting per feature spec §5) |
| Route module | `src/server/routes/environmentalRiskRoutes.ts`, mounted at `server.ts:6657` with `planningLimiter` + `requireAuth()` |
| Domain types | `src/types/environmentalRisk.ts` |
| Test suite | `scripts/pbi052.wildfire.test.ts` — passing: 19/19 across pbi052/053/054 (run 2026-11-06, `npx tsx --test`) |
| Egress allowlist | FIRMS host present at `server.ts:903-921` (feature spec §5 + server source) |
| Quality-gate wiring | `scripts/pbi052.wildfire.test.ts` was **not** wired into `test:quality` on master; restored by branch `fix/test-quality-gate-wiring-20261106` (commit `be1bad60`, 2026-11-06) — pending push/PR |
| Sibling screener precedent | PBI-016 `EnvironmentalHazardService.ts` quad-state verdict, `toBlockerContext` adapter for `StatutoryHardBlockerService`, and the 10-state `EnvironmentalHazardCard.tsx` UI pattern |

## 3. What is NOT built (verified absence, `origin/master`)

1. **AC-1 boundary distance.** No SANBI/CapeNature Fynbos boundary dataset, service, or route exists. `wuiDistanceMeters` in the spec's `EnvironmentalRiskResult` (§3 of the feature doc) has no verified data source. Nothing in `src/services/environmental/` reads a boundary layer.
2. **AC-3 dossier integration.** No wiring into the Due Diligence Dossier; no card component for wildfire risk exists (contrast: PBI-013 `DevelopmentRightsCard`, PBI-016 `EnvironmentalHazardCard`).
3. **Historical burn-scar enrichment** (Sentinel-2 NBR delta) and **LST urban-heat** legs of the feature-doc architecture: not implemented.
4. **MapLibre overlay layer** for fire risk: not implemented (layer registered in `mapLayerRegistry.ts` for flood only).
5. **Provider/runtime verification.** No live FIRMS call has been evidenced against a real API key; no offline fallback dataset exists (contrast: DATA-007 `coctEnvironmentalHazards.ts` for flood).

## 4. Owner Decisions Required Before Any Code (this plan invents none)

Each is a genuine either/or the audit found open; the plan stalls until they are answered.

1. **Boundary data source for AC-1 (blocking §5 Phase 1).** Options: (a) SANBI Fynbos boundary — licensing/reuse terms unverified, no registry row exists; (b) CapeNature/ CoCT open vegetation layer — terms unverified; (c) user-declared boundary distance with `source: 'user-entered'` provenance, mirroring the PBI-013 §34 structure-age precedent. Recommend recording the choice as a `QDR-###` plus a `DATA-*`/`RES-*` registry row; option (c) is the only one implementable without new data rights.
2. **Live FIRMS verification for acceptance.** Is acceptance satisfied by the bounded suite plus an operator-executed live probe (key held by operator, never committed), or is a recorded live response required in evidence?
3. **Dossier integration scope.** Does AC-3 mean a wildfire section in the dossier PDF, or is a card + parcel-planning surface sufficient for this wave? (PBI-032 Phase 2 owns the dossier surface.)
4. **Burn-scar/LST legs.** In-scope for a later PBI (spec lists them; nothing implements them) or explicitly deferred? Recommend deferral with a registry row so the feature doc stops implying they exist.

## 5. Residual TDD Phases

**Phase 0 — Gate and baseline (no product code).** Confirm `be1bad60` merged so `test:quality` runs the pbi052 suite on trunk. Done criterion: `npm run test:quality` output names `scripts/pbi052.wildfire.test.ts`.

**Phase 1 — Boundary distance (red until decision §4.1).** TDD: failing assertions in `scripts/pbi052.wildfire.test.ts` for (a) EPSG:4326 `[lng,lat]` input contract and Null-Island rejection per root AGENTS.md §3, (b) the chosen source's unavailable-state behaviour (explicit `UNKNOWN`, never a fabricated distance, never a "clear" badge — Pattern 2 precedent from PBI-029), (c) provenance labelling (`source: 'sanbi' | 'capenature' | 'user-entered'`). Implementation reuses the PBI-016 repository/service split; no new abstraction.

**Phase 2 — Surface and dossier integration (AC-3, after §4.3).** TDD: unit tests for a `WildfireRiskCard.tsx` covering the 10 UI states per §9 §M; integration assertion that the parcel planning surface renders the card. Reuses `EnvironmentalHazardCard.tsx` structure and `surface-50..900` tokens only (§7).

**Phase 3 — Enrichment legs (after §4.4).** TDD for burn-scar/LST only if §4.4 keeps them in scope; otherwise close with a deferred-register row.

**Phase 4 — Verification gates.** `npx tsc --noEmit`; `npx eslint "src/" --quiet`; `npm run test:quality`; `npm run docs:links` (queue/ledger updates in §11); `npm run governance:gate` (no user-facing leakage); `npm run security:gate -- --staged`.

## 6. File Inventory (everything the residual scope touches)

| File | Change | Why |
|---|---|---|
| `scripts/pbi052.wildfire.test.ts` | add failing assertions first | TDD entry point; already wired (Phase 0) |
| `src/services/environmental/wildfireRiskService.ts` | boundary distance + unavailable states | AC-1 |
| `src/types/environmentalRisk.ts` | provenance/verdict fields | evidence tiers per §13/D9 |
| `src/server/routes/environmentalRiskRoutes.ts` | extend response contract | AC-1 output |
| `src/components/planning/WildfireRiskCard.tsx` (new) | 10-state card | AC-3 surface |
| parcel planning surface (`ParcelPlanningTab` or `PropertyPlanningTab`, whichever the PBI-013 integration used) | mount card | AC-3 |
| `docs/planning/15-NEXT-WORK-QUEUE.md`, `docs/planning/05-PRODUCT-BACKLOG.md` | status reconciliation | §11 |
| `docs/planning/13-TRACEABILITY-MATRIX.md` + `14-SPECIFICATION-UPDATE-REGISTER.md` | register entries | §19.14 duty 11 |

No new dependencies are required for Phases 0–2. No schema/migration is touched. No `server.ts` route-registration line changes are needed beyond the existing mount (route extraction PRs #570–#573 own `server.ts` today; rebase required).

## 7. Acceptance Criteria → Verification Mapping

| AC | Criterion (feature spec §4) | Verified by |
|---|---|---|
| AC-1 | geodesic distance to nearest Fynbos boundary, provenance-tagged | Phase 1 assertions + chosen-source evidence; UTM/geodesic method consistent with PBI-016 (EPSG:4326 boundary, metric evaluation) |
| AC-2 | FIRMS anomalies within 10 km / 72 h, bounded and Tier-1 | existing `scripts/pbi052.wildfire.test.ts`; live probe only if §4.2 requires |
| AC-3 | standardized 0–100 score surfaced to diligence consumers | Phase 2 card tests + surface integration assertion |

## 8. Risks

- **Data-rights risk (dominant).** AC-1 cannot be honestly implemented without verified reuse rights; the fallback is user-entered provenance, which weakens the feature but keeps it truthful.
- **Concurrency risk.** Four open PRs (#570–#573) are actively rewriting `server.ts` and `src/server/routes/**`; any residual branch touching them must rebase onto the post-merge trunk.
- **Gate-truth risk.** Until `be1bad60` merges, trunk's `test:quality` still omits this suite; queue claims of "tests wired" are false on trunk.
- **False-comfort risk.** 19/19 passing means the bounded contract holds, not that FIRMS data is live or that the feature is insurer-grade.

## 9. Rollback

Each phase is independently revertible (suite assertions + service change + card mount land as separate commits). Rollback reference: `fa48a423` (pre-plan trunk) and the phase's parent commit. No migrations, no destructive operations, no data backfills.

## 10. Definition of Done

AC-1/2/3 verified by executed commands with pasted output; documentation cells in §6 updated in the same change; `.ai-memory` completion note recorded (§11 of root `AGENTS.md`); no test weakened, no "clear" badge introduced, no unprovenanced number.

## 11. Ledger Linkage (deferred to the authorized queue-reconciliation pass)

This plan is the missing `Owner Plan` for §1.B #10. The queue row must also drop the stale "Prerequisites: PBI-051" clause (the wildfire service reads no PMTiles) and record the 2026-11-05 landing. Both edits are part of the authorized documentation reconciliation; this plan file itself carries no product-code changes.
