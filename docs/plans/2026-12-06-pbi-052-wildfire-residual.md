<!--
FILE: docs/plans/2026-12-06-pbi-052-wildfire-residual.md
PURPOSE: PRAR-X plan draft for the PBI-052 wildfire/WUI screener RESIDUAL (HEL-33 / CW-NF-009 candidate), reconciled with the owner TDD plan on trunk ec7f2449. Plan authorizes NO code.
LAST-VERIFIED: 2026-12-06
---

# Plan draft — PBI-052 wildfire/WUI screener: residual scope

## 1. Status & authorization

| Field | Value |
|---|---|
| Status | `PLAN_DRAFT` — no code authorized. HEL-36 gate: per-issue implementation approval required before any repo write. |
| Base | `origin/master` @ `ec7f2449` |
| Shipped core | Owner plan `docs/plans/2026-11-06-pbi-052-wildfire-exposure-fynbos-wui-screener-tdd-plan.md` — core implemented 2026-11-07. |

## 2. Goal / obstacle

- **Goal:** add the residual hazard-data layer(s) (live FIRMS hotspots and/or SANBI fynbos + Sentinel-2 NBR) to the existing screener with explicit provenance, keeping the locked truth-in-data decision.
- **Obstacle:** no fire/hazard layer is registered as `approved` in the fail-closed registry, and FIRMS/SANBI/NBR data rights are not yet audited into `docs/planning/08-licence-registry.json`; `scripts/quality/licence-gate.mjs` fails the build on unapproved status.

## 3. Verified evidence (trunk @ ec7f2449)

- Service: `src/services/environmental/wildfireRiskService.ts` — `WildfireRiskDependencies` (:56), `EnvironmentalRiskInputError`/`EnvironmentalRiskUpstreamError` (:63/:72), `validateEnvironmentalCoordinates` (:82), `aggregateWildfireRiskScore` (:101), `queryWildfireRisk` (:243).
- Routes: `src/server/routes/environmentalRiskRoutes.ts` — `handleEnvironmentalRiskRequest` (:44), `createEnvironmentalRiskRouter` posting `/api/environmental/risk` (:84-86); mounted `server.ts:5867` (`app.use(createEnvironmentalRiskRouter(requireAuth()))`), import `server.ts:398`.
- Tests: `scripts/pbi052.wildfire.test.ts` (19/19, registered in quality suite).
- UI: `src/components/environmental/WildfireRiskCard.tsx` (`WildfireRiskCard`, `WildfireRiskCardProps`, :20/:38).
- Locked owner decision (2026-11-07): boundary distance is user-declared, `source: 'user-entered'`, explicit UNKNOWN when omitted; zero mock data.
- Registry/gate: `layerDataRights()` fail-closed at `src/registry/mapLayerRegistry.ts:1669`; only `rights: 'approved'` layers get editable symbology (SymbologyPanel gate :683-684, renderer gate ActiveVectorLayer :347-364).

## 4. Three moves

- **A (best):** residual = rights audit + registry entries only (DATA-024+ for FIRMS VIIRS, SANBI fynbos, Sentinel-2 NBR) + service extension behind a provider flag, defaulting to unavailable. Mirrors the accessibility truth-in-data pattern.
- **B:** full live FIRMS ingestion now (daily hotspot pull into PostGIS). Rejected: needs scheduled infra + rights audit first; higher blast radius.
- **C:** ship static WUI zone overlay only. Rejected: stale-data risk without provenance; weaker than A.

## 5. Best move detail (A) — files, TDD sequence

1. Licence registry entries (DATA-024 FIRMS, DATA-025 SANBI fynbos, DATA-026 NBR) with status pending until audit completes — **test first:** licence-gate fixture test asserting fail on unapproved, pass after audit sign-off.
2. `wildfireRiskService.ts`: add `queryFirmsHotspots`/`queryFynbosExposure` behind `WildfireRiskDependencies` provider interface; provider absent → `status:'unavailable'` with reason (same pattern as accessibility :58-59).
3. Registry: register `wildfire_hotspots`/`fynbos_wui` layers with `rights` unset (fail-closed) until DATA rows approved, then flip to `'approved'` in the same PR as the audit evidence.
4. Tests: extend `scripts/pbi052.wildfire.test.ts` — Null-Island rejection, upstream-error → graceful fallback (AC-5 pattern), unavailable-provider → no fabricated contours, user-declared boundary distance provenance.

## 6. Task 0 owner gates (before ANY code)

1. HEL-36 per-issue approval on HEL-33/CW-NF-009 — **not granted**.
2. NASA FIRMS / SANBI / Copernicus rights audit recorded in `08-licence-registry.json`; licence-gate green.
3. No scheduled/background ingestion in the first slice (no infra spend without approval).

## 7. Acceptance criteria

- quality suite green (invoke test files directly with `node --import tsx --test` where npm IPC is blocked), tsc clean, licence-gate pass, quad-state verdicts with zero "clear" badges, UNKNOWN distance when omitted.

## 8. Risks & rollback

- Risk: upstream FIRMS schema drift → mitigated by `EnvironmentalRiskUpstreamError` + AC-5 fallback. Rollback: revert registry rows + provider flag; screener core unchanged.
