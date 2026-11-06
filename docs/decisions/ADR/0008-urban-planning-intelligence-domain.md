<!--
FILE: docs/decisions/ADR/0008-urban-planning-intelligence-domain.md
PURPOSE: Architecture decision record (cite by full path; IDs collide across sequences).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# ADR-0008: Unified Urban Planning Intelligence Domain

**Status:** ACCEPTED — 2026-09-04
**Deciders:** Autonomous multi-agent engineering team (orchestrator + 10 specialists)
**Context:** CapeWise needed ten planning capabilities (pre-screening, change detection, 15-minute access, housing MCDA, infra twin, climate risk, hotspots, potential API, participatory mapping, observatory/reports) without fragmenting into disconnected apps.

## Decision

Build one **Urban Planning Intelligence domain** sharing a single dataset registry (`src/types/dataset-registry.ts`), evidence model (`src/types/evidence-model.ts`), spatial contract (EPSG:4326 `[lng,lat]`, Null-Island rejection, topology validation), job system (`src/jobs/job-system.ts`, 7 states incl. `Cancelled`), bounded agent runtime (`PlanningAgentRuntime`, 12-tool allowlist + deny patterns), layer registry, scenario model, design tokens (`src/index.css`), and tenancy boundary. Frontend converges on `/app/planning` (10 studios) with `/app/map` remaining the primary workspace; backend converges on `/api/planning/*` plus parcel potential profile.

## Alternatives considered

- Ten standalone modules: rejected — duplicates registries, evidence, auth; violates DRY and tenancy consistency.
- Full operational digital twin now: rejected — data refresh/temporal state do not justify the label; ship transparent-coefficient scenario engine and name it honestly.

## Consequences

- All derived results carry evidence (authoritative/derived/community/user-provided); community/derived never presented as municipal determinations.
- AI explains verified outputs only, via labeled sections, with a second validation pass blocking statutory-approval language.
- Live CoCT Open Data Portal FeatureServers (services6/esapqa) replace dead citymaps EGISViewer MapServer 57/59; proxy allowlist enforces 403 with exact-or-subdomain matching.
- Production planning auth is Bearer-strict (401 without verified token); header identity survives only when Firebase Admin is unconfigured (local dev).

## Verification

`npx tsx src/services/planning/capewise-quality.regression.test.ts` (26/26), `npx eslint --quiet src/` (0), `npx tsc --noEmit` (0), `npm run build` (pass).
