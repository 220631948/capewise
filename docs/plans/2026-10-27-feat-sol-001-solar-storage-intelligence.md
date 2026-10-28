<!--
FILE: docs/plans/2026-10-27-feat-sol-001-solar-storage-intelligence.md
PURPOSE: Implementation plan for FEAT-SOL-001 (Solar & Storage Intelligence), derived from the
         externally supplied CapeWise_Solar_OSINT v0.1 pack and a 10-round owner interview.
LAST-VERIFIED: 2026-10-27 (pack read in full; PVGIS release notes fetched live; repo code map and
               documentation-governance map produced by read-only inspection)
STATUS: PROPOSED — plan only. No feature code, no production change, no spending authorized.
CHANGE NOTES:
  - 2026-10-27: Created. Records the interview decision register, the prerequisite chain that must
    land before any solar feature work, and the acceptance gates that make the MVP defensible.
-->

# FEAT-SOL-001 — Solar & Storage Intelligence: Implementation Plan

> **Mode:** PLAN (§21.2). This document grants no implementation authority. Each phase below
> requires explicit scoped approval before an agent may write feature code.

## 1. What this is

A Cape Town-first solar and battery screening workflow delivered as `/app/solar`: select a property,
confirm or draw a roof outline, obtain PV yield from PVGIS, model PV alone and PV plus battery
against dated City of Cape Town and Eskom tariff plans, surface the permissions checklist with
official citations, and export a dated, provenance-complete screening report.

The externally supplied pack (`CapeWise_Solar_OSINT` v0.1, 2026-10-20) is **source material, not a
specification**. It was written without access to this repository — its own README records that the
GitHub listing returned zero repositories — so several of its assumptions are wrong for this
codebase. Where this plan contradicts the pack, this plan governs and the divergence is recorded in
§4.

## 2. Evidence status

| Claim | Status | Basis |
|---|---|---|
| Pack contents, licences and acceptance criteria | **VERIFIED (read)** | 12 files read from `docs/archive/seed-materials/solar-storage-intelligence/` |
| PVGIS v6 breaking changes of 2026-07-23 and 2026-10-19 | **VERIFIED (live fetch, 2026-10-27)** | `/api/release-notes` |
| PVGIS exposes a TMY endpoint reachable by GET | **VERIFIED (live fetch)** | `GET /api/v6/meteorological/typical-meteorological-year` |
| Five independent solar implementations exist in `src/` | **VERIFIED (source inspection)** | see §3 |
| `TariffEstimator` carries non-canonical property rates | **VERIFIED (source inspection)** | `src/components/property/TariffEstimator.tsx:48-51` |
| No machine-enforced licence gate exists | **VERIFIED (source inspection)** | `scripts/quality/compliance-check.sh:178` is a non-gating `manual` line |
| Report sealing verifies payload, not bytes | **VERIFIED (source inspection)** | `src/services/reports/ReportSealEngine.ts:17,31,42` |
| PVGIS returns usable data for a Cape Town coordinate | **NOT RUN** | no live calculation call was made |
| Google Solar API coverage over Cape Town | **NOT RUN** | unverified; the existing fallback exists precisely because coverage is doubtful |
| City of Cape Town 2026/27 tariff figures and the VAT discrepancy | **NOT RUN** | pack values taken as reported, not independently confirmed |
| Simulation runtime on this hardware | **NOT RUN** | arithmetic estimate only (§6.3) |
| Pack dataset licences independently checked | **NOT RUN** | pack assertions only; each requires its own `DATA-*` review |

## 3. What already exists, and what that forces

Five independent solar implementations were found. Only one is visible to users and it shows
invented numbers.

| # | Artefact | Status | Consequence |
|---|---|---|---|
| 1 | `src/components/env/SolarPotentialPanel.tsx` | IMPLEMENTED, misleading | Google Solar API via `/api/maps/solar`; falls back to hardcoded 14 panels / 400 W / 1500 kWh·m⁻²·yr⁻¹, rendered as "Est. Max Capacity" and badged `Tier-0 · CoCT Solar Model` (`:131-148`) |
| 2 | `src/services/solarSimulationService.ts` | IMPLEMENTED, orphaned | sun position, solstice and peak-irradiance maths (`:101-301`) with **zero importers**; header claims consumers that do not exist |
| 3 | `src/components/3d/MassingSimulator.tsx:72-102` | DUPLICATE | its own inline solar-altitude and shadow-length maths, not using (2) |
| 4 | `src/services/building3dService.ts:144-151` | PSEUDO-DATA | ~30 hardcoded `SEED_BUILDINGS` carrying hand-typed `solarKwhM2`, `winterSunHours`, `solarRating` |
| 5 | `src/registry/mapLayerRegistry.ts:1249-1260` | STUB | `solar_potential` layer with no `url`; renders three hardcoded points named `Outstanding` |

Additional pre-existing defects inside the blast radius:

- `src/components/property/TariffEstimator.tsx:48-51` hardcodes `0.006843` and a R450 000 rebate
  against the canonical `0.0063` / R300 000 (`SpatialComputationService.ts:190-191,314-316`). It is
  the only place electricity c/kWh appears in the codebase (`:69-73`, FY2024/25).
- Two different Google credentials feed the same provider: `GOOGLE_MAPS_PLATFORM_KEY`
  (`server.ts:4336`) and `GOOGLE_SOLAR_API_KEY` (`server.ts:1700`), neither documented in
  `.env.example`.
- `solar.googleapis.com` is declared in `src/agent-core/tools/envSolar.ts:64` but absent from the
  `server.ts` `/api/proxy` allowlist — an AGENTS §13 dual-write breach already logged at
  `docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md:54`.
- The solar cache is 30 days (`server.ts:4361`) against a 25-day provider ToS bound
  (`src/types/environmental.ts:155-162`).

## 4. Decision register (owner-interviewed, binding for this plan)

### 4.1 Product and scope

| ID | Decision | Rationale / consequence |
|---|---|---|
| D-01 | `SolarPotentialPanel` keeps its heuristic but is relabelled **illustrative** and loses the `Tier-0` provenance badge | Preserves demo value without asserting a provenance tier the number does not have. The heuristic may never appear in a report artifact. |
| D-02 | Feature identity is a **new FEAT-SOL domain**, not an extension of `CW-ENV-004` | Solar + storage spans ENV, VAL, REP and PLN. `CW-ENV-004` remains the thin display capability. |
| D-03 | Engineering spec depth is **Level C now, Level A only after** the licence gate and model oracles exist | Unverified material cannot be a Level A spec without repeating the audit finding already logged against shallow Level A claims. |
| D-04 | UI is a **dedicated `/app/solar` route**; the Environment tab links to it | A ~400 px drawer cannot host a roof editor and a TOU heatmap. |
| D-05 | MVP depth is the **full pack MVP** (yield, load, battery, TOU, financing, report) | Owner decision, accepted with the scope consequences in §6. |
| D-06 | **Three pilot properties** spanning the hard cases: City-supplied, Eskom-direct, heritage overlay | Proves the routing logic the entire design pivots on. Requires three consents and POPIA handling. |
| D-07 | Mobile is **read-only for results**; roof drawing and battery lab are desktop-only with an explicit state | Matches how the work happens: measure on site, model at a desk. |

### 4.2 Data, licensing and provenance

| ID | Decision | Rationale / consequence |
|---|---|---|
| D-08 | Primary spatial store uses **Open Buildings under CC BY 4.0**; OSM lives in a **quarantined** store and is never joined | Keeps the derived assessment database closed and free of ODbL share-alike. Cost: no spatial joins between footprints and OSM features. |
| D-09 | Google Solar API **survives** the licence gate, is classified under a `DATA-*` row, and is **segregated** from any open-data-only claim or report | It is the only working yield source; it must not contaminate an "open data" assertion. |
| D-10 | Customer-drawn roofs are their own provenance class, **`USER_AUTHORED`**, never merged into a redistributable layer | Prevents hand-traced restricted City 2023 LiDAR geometry from laundering into an unrestricted record. Relies on a terms clause; it does not detect tracing. |
| D-11 | User-facing labels are **Verified / Modelled / Assumed / Unavailable**, mapped onto the existing Tier-0/1/2 internally | One vocabulary for humans; agent-core contracts unchanged. The two vocabularies never appear together on one surface. |
| D-12 | Only **derived interval series** are stored; the raw uploaded CSV is parsed and discarded | Data minimisation for the most sensitive input. Consequence: a malformed parse can only be corrected by re-upload. |
| D-13 | CRS: EPSG:4326 interchange; **per-site UTM zone selection** for metric and shadow maths, with EPSG:32734 validated as the Cape Town case | Correct beyond the pilot. Two sites in one comparison may be computed in different projections. |

### 4.3 Models and methodology

| ID | Decision | Rationale / consequence |
|---|---|---|
| D-14 | Runtime is **TypeScript only**; the Python seed is archived, never wired | Matches `AGENTS.md` §1 and §19.5; no second runtime, no second CI. |
| D-15 | `solarSimulationService` is **revived as the single astronomy core**; the massing inline maths, seed pseudo-data and fake map layer are deleted | Salvages real work. The code is treated as untrusted until D-16 passes. |
| D-16 | It earns production trust through **NOAA SPA published test vectors** plus a published Cape Town solstice sunrise/sunset check | Independent of any external API, reproducible offline, and it fails if the azimuth normalisation is later broken. |
| D-17 | **PVGIS golden files** are the oracle for yield: three Cape Town points, committed as fixtures, asserted within a stated per-month tolerance | PVGIS returns PVOUT, not a sun vector, so it cannot validate a shadow engine — that is D-16's job. |
| D-18 | **TMY drives annual yield; real consecutive calendar years drive battery dispatch** | A TMY is stitched from different years per month and has no genuine day-to-day continuity across month boundaries, which is precisely what battery arbitrage depends on. |
| D-19 | The PVGIS adapter **never calls POST**. Yield uses the TMY GET endpoint | The 2026-10-19 break moved POST parameters into `multipart/form-data` bodies — not JSON. Avoiding POST sidesteps the break and the multipart complexity entirely. |
| D-20 | Cache key is a **hash of every modelling parameter** (rounded coordinate, tilt, azimuth, kWp, losses, mounting, database, API version) | A coordinate-only cache silently serves a 3 kWp answer for a 30 kWp system. |
| D-21 | On provider failure, serve **last-known-good with a visible calculated-on date** and a retry action | Degrades rather than fabricates; the risk is a stale yield being read as current, so the age must be prominent. |
| D-22 | Results are presented as a **ceiling (perfect foresight) plus a causal band** | Any deterministic replay of historical data has perfect knowledge of the future. Reporting only the ceiling overstates savings; reporting only the causal case looks worse than a competitor's optimiser. |
| D-23 | Screen shows a **two-column CoCT/Eskom diff with the causal estimate as the cell value and the ceiling as secondary** | Readable at a glance; the ceiling is never the headline. |
| D-24 | Where the distributor is unknown, **both branches are computed, neither is marked applicable** | Turns the blocking unknown into the product's most useful output. Cost: two tariff engines and two rule sets from day one. |
| D-25 | Tariff display shows **both the ex-VAT component and the City's published incl-VAT figure, with the arithmetic discrepancy flagged** | `781.07 × 1.15 = 898.23` against a published `893.23`. Never silently repair an authority's number. |
| D-26 | Financing is **simple payback plus NPV with a replacement schedule**, and IRR plus sensitivity | Owner decision. IRR on a 20-year series built from OSINT roof geometry is the false-precision risk this choice accepts. |

### 4.4 Trust infrastructure

| ID | Decision | Rationale / consequence |
|---|---|---|
| D-27 | The **machine-enforced licence gate ships before any solar UI**, and the existing Google Solar integration is retro-fitted into it | Otherwise the first thing the gate sees is a dataset the gate would reject. |
| D-28 | The **seal engine is repaired to hash bytes** before solar seals anything | "Seal the evidence" currently means "seal a payload". Repair has dossier blast radius. |
| D-29 | The **evidence manifest is sealed; the economics are not** | A seal on an OSINT estimate with assumed roof geometry implies evidentiary weight the inputs cannot support. |
| D-30 | A **free plain report is available; the sealed version is paid** | The seal becomes the paid thing, which is the only framing where paying for provenance makes sense. |
| D-31 | Regulatory output is **`PROPOSED` rules and official links only** — no predicate/outcome engine in the MVP | Matches the pack's own MVP item 7. Removes the liability of an unreviewed determination and collapses SOL-017/018 out of scope. |
| D-32 | A change monitor queues review items and **alerts when an item exceeds its staleness threshold** | A queue with no escalation makes neglect invisible. |

### 4.5 Access, tenancy and compute

| ID | Decision | Rationale / consequence |
|---|---|---|
| D-33 | Anonymous assessments are **session-scoped and claimable on login**; no tenant until claimed, short retention | Makes the funnel work without creating permanent orphaned records. |
| D-34 | A solar site is **user-owned**; tenant admins see that an assessment exists and its status, **never** the consumption series or economics | Consumption data is the most sensitive input; administrative browsing must not reach it. |
| D-35 | Simulation runs in a **`worker_threads` pool**; the HTTP request still waits | Keeps the single Express event loop responsive and lets a timeout actually cancel the work. |
| D-36 | The anonymous endpoint carries **per-IP and per-tenant rate limits plus a global daily PVGIS budget** and the parameter-hash cache | An anonymous endpoint that burns CPU and calls an academic API is otherwise a free quota faucet that gets you banned by JRC. |
| D-37 | Energy tables live in a **new isolated `energy` schema** with its own migrations | The repo has two parallel DB patterns that never meet; a third isolated one is preferable to bridging either. |
| D-38 | Four prerequisites run on **parallel branches with a fixed serial merge order**: licence gate → seal engine → energy schema → `TariffEstimator` | Parallel authoring, deterministic integration. The two riskiest shared-infrastructure changes land first while schedule is intact. |
| D-39 | Three hygiene defects plus the panel relabel are **absorbed** into the prerequisites | They sit in the same files. Leaving them means the licence gate retro-fits against duplicated keys it cannot reason about. |
| D-40 | `13-TRACEABILITY-MATRIX.md` is corrected so the preamble and the §9.1 heading agree, and solar becomes the **29th** canonical owner | Two numbers cannot both be right; adding a row without deciding makes it worse. |

## 5. Prerequisite chain (blocks all feature work)

| Order | Workstream | Touches | Exit condition |
|---|---|---|---|
| P0-A | Licence gate | `docs/planning/08-*`, new registry code, `scripts/quality/`, CI | A dataset with `UNKNOWN` / `NONCOMMERCIAL_ONLY` / `RESTRICTED` / expired review cannot reach a commercial output; Google Solar retro-fitted and classified |
| P0-B | Seal-engine repair | `src/services/reports/*`, dossier path | Verification covers source-snapshot bytes and the manifest; positive control proves the check can fail |
| P0-C | Energy schema | new `energy` schema + migrations | Additive only; no existing table altered |
| P0-D | `TariffEstimator` correction | `src/components/property/TariffEstimator.tsx` | Property-rate constants delegate to `coctFY2025()`; electricity rates leave the component |
| P0-E | Solar hygiene | `server.ts`, `envSolar.ts`, `.env.example`, cache TTL | One Google credential; solar host declared in `tool.egress` and recorded in the direct-egress inventory (not the browser proxy allowlist); cache ≤ ToS bound; panel relabelled |

## 6. Delivery phases

| Phase | Content | Exit gate |
|---|---|---|
| **S1** | Route shell, site creation, roof polygon editor, `USER_AUTHORED` provenance, per-site CRS selection | Geometry valid and area-accurate in the selected projected CRS; tenant isolation proven by a cross-tenant retrieval test |
| **S2** | PVGIS TMY adapter on GET, parameter-hash cache, last-known-good, NOAA SPA + PVGIS golden tests | Golden files reproduce within stated tolerance; provider-down path serves age-stamped cache and never invents yield |
| **S3** | Dispatch engine, tariff plan store, two-branch CoCT/Eskom comparison, causal + ceiling modes, worker pool | Per-interval conservation holds; SOC never leaves its window; unknown export earns zero; a fixed-seed run is bit-identical across repeats |
| **S4** | Load import (derived intervals only), NPV/IRR and sensitivity | Malformed, duplicate, overlapping and wrong-timezone series all rejected with actionable messages; no raw CSV persisted |
| **S5** | Permissions checklist (`PROPOSED` + links), evidence manifest, plain and sealed report | Report fails closed if any material source is unresolved; provenance labels never appear as assertion of approval |
| **S6** | Three pilot properties, rate limits, budget, staleness monitor | Signed-off acceptance on all three hard cases; the Eskom property never receives City tariff values |

### 6.1 Non-goals for this plan

Survey-grade 3D shading from a DSM; utility-scale reconnaissance; dispatch optimisation (MILP/LP);
installer or referral marketplace; any automated legal, tax or structural determination.

### 6.2 Scope pressure accepted by D-05

Full-matrix MVP plus derived-only load data plus NPV/IRR means the first shippable assessment is
materially larger than either the pack's phase list or a screening-only slice. This is recorded as a
known schedule risk, not a defect in the plan.

### 6.3 Compute consequence (INFERENCE, unmeasured)

Two distributors × two dispatch modes × three system configurations × three customer classes × two
export states is 72 cells. At hourly resolution across multiple real years for the battery case, a
single site is on the order of 5–15 s of CPU by arithmetic estimate. This is why D-35 exists and why
S3 is gated on a measured benchmark rather than an assumption.

## 7. Acceptance gates

- No restricted dataset reaches a commercial output, a tile, or a report.
- Both distributor branches compute; neither is ever silently defaulted.
- Export revenue is zero unless export is affirmatively approved.
- Every displayed figure carries one of the four provenance labels and a source reference.
- A report regenerated from its stored inputs and versions is bit-identical.
- Cross-tenant retrieval of a site, series or assessment fails by UUID.
- The panel heuristic never appears in a report artifact.
- Licence gate, seal check and governance-leak scan are each observed to fail at least once.

## 8. Open items carried forward

1. PVGIS live response for a Cape Town coordinate — not executed.
2. Google Solar API Cape Town coverage — not verified.
3. City 2026/27 approved annexure vs published webpage VAT figures — not fetched; needs an owner
   decision on which artefact is authoritative before S3 pricing is trustworthy.
4. Whether `FEAT-COMM-001` entitlement is implemented or spec-only — determines the S5 report gate.
5. Whether the pack's declared licences survive independent per-layer review.
6. Reviewer identity for regulatory publication — resolved as D-31 (`PROPOSED` + links only), which
   removes the gate rather than staffing it.
