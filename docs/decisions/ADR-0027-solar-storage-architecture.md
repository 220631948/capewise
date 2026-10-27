<!--
FILE: docs/decisions/ADR-0027-solar-storage-architecture.md
PURPOSE: Records the architectural choices forced by FEAT-SOL-001 that cannot be deferred without
         blocking the licence gate and the model oracles.
LAST-VERIFIED: 2026-10-27
CHANGE NOTES:
  - 2026-10-27: Created as Proposed. Allocated ADR-0027 in the top-level docs/decisions sequence.
    Does not amend any Approved ADR and does not authorize implementation.
-->

# ADR-0027 — Solar & Storage Architecture Boundaries

**Status:** Proposed (2026-10-27) — not binding until accepted with a dated owner decision.
**Supersedes:** none.
**Related:** `ADR-002` (spatial coordinate contract, Approved), `ADR-003` (report artifacts,
Proposed), `ADR-0022` (regulatory change and report validity, Proposed), `ADR-0024` (GIS provenance,
Proposed).

> Citing this ADR does not approve it. `docs/DOCUMENTATION_MAP.md` §4 requires full-path citation.

## Context

FEAT-SOL-001 adds rooftop PV yield, battery dispatch, tariff comparison and an evidence-backed
screening report. Five constraints make the obvious implementation non-viable:

1. The repository declares no Python runtime (`AGENTS.md` §1, §19.5) while the supplied pack assumes
   `pvlib`, rasterio and SciPy.
2. There is no job queue, and one Express process serves the whole API.
3. PostGIS lives in raw SQL outside Drizzle; the two patterns never meet.
4. Report sealing currently verifies a payload, not the bytes it claims to cover.
5. There is no machine-enforced licence gate — `scripts/quality/compliance-check.sh:178` is a
   non-gating `manual` line.

## Decision

**A1 — Single runtime.** All solar computation is TypeScript. The Python simulator is archived as
reference and never deployed. Scientific validity is established by oracles, not by library
provenance: NOAA SPA published vectors for sun position, PVGIS golden fixtures for yield.

**A2 — Provider access by GET only.** The PVGIS adapter uses the typical-meteorological-year GET
endpoint and never calls POST. The 2026-10-19 change moved POST parameters into `multipart/form-data`
bodies; avoiding POST removes that coupling permanently.

**A3 — Yield and dispatch use different time series.** Annual yield comes from a TMY; battery dispatch
comes from real consecutive calendar years. A TMY is assembled from different years per month and
carries no genuine continuity across month boundaries.

**A4 — Isolated energy schema.** Assessment, scenario, tariff-version and evidence tables live in a
new `energy` schema with its own migrations. Neither the Drizzle schema nor `postgres-planning-schema.sql`
is modified.

**A5 — Compute in a worker pool.** Simulation runs in `worker_threads`; the HTTP request waits but the
event loop does not block, and a timeout can cancel the work.

**A6 — Two provenance vocabularies, one mapping.** User-facing labels are Verified / Modelled /
Assumed / Unavailable and map onto the existing Tier-0/1/2 internally. The two never appear together
on one surface.

**A7 — Sealed evidence, unsealed economics.** Only the evidence manifest is sealed. The economics are
versioned content. A free plain report is available; the sealed report is paid.

**A8 — Licence gate precedes the feature.** The machine-readable source registry and its CI gate land
before any solar UI, and the existing Google Solar integration is retro-fitted into it.

## Consequences

**Positive.** One deploy target; no second language or CI; the two documented API breaks become
irrelevant; dossier seals become meaningfully strong; licence enforcement stops being aspirational.

**Negative.** Sun position and plane-of-array transposition are hand-maintained, so a future need for
survey-grade DSM shading will reopen the Python question. Two time-series pipelines and two tariff
engines increase surface area. A third database convention is introduced. The seal repair carries
dossier blast radius. The worker pool adds lifecycle and sizing concerns to a single-process host.

**Rejected alternatives.** (a) A Python FastAPI service — scientifically strongest and adds a runtime,
deploy target, CI pipeline and second language to a repository that has none. (b) TMY everywhere —
simpler, and it makes battery arbitrage depend on a synthetic year with discontinuous month
boundaries. (c) Bridging Drizzle and raw PostGIS — larger blast radius than an isolated schema.
(d) Gating the assessment rather than the report — contradicts the owner's funnel decision.

## Evidence

- PVGIS release notes, fetched 2026-10-27 (`/api/release-notes`): 2026-07-23 snake_case keys with no
  transition window; 2026-10-19 POST parameters moved to `multipart/form-data`; TMY endpoint added.
- Repository inspection, 2026-10-27: five solar implementations; `TariffEstimator.tsx:48-51`
  non-canonical rates; `ReportSealEngine.ts:17,31,42` payload-only verification;
  `compliance-check.sh:178` non-gating licensing line.
- Full decision register with rationale: `docs/plans/2026-10-27-feat-sol-001-solar-storage-intelligence.md` §4.

## Acceptance conditions

This ADR becomes binding only when the owner records a dated decision and the licence gate (A8) and
seal repair (declared in A7) each exist with a positive control proving they can fail.
