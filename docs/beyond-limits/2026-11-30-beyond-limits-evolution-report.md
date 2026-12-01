<!-- FILE: docs/beyond-limits/2026-11-30-beyond-limits-evolution-report.md -->
<!-- PURPOSE: Consolidated evidence-backed output of the 2026-11-30 "Beyond Limits" autonomous product-evolution cycle. -->
<!-- RESPONSIBILITIES: Current-state assessment, competitive intelligence, innovation roadmap, architecture notes, implementation backlog, working-implementation evidence, validation evidence, decision/research log. -->
<!-- ARCHITECTURE ROLE: Single-session engineering + product report; companion to docs/planning and docs/competitive, does not replace them. -->
<!-- CHANGE NOTES: 2026-11-30 initial release, branch feat/beyond-limits-development-precedent. -->
<!-- AI AGENT NOTES: Every capability claim is labelled VERIFIED (code + passing test), LIVE (queried real service), DOCUMENTED, or PROPOSED. No fabricated benchmarks. -->

# CapeWise — Beyond Limits: Evolution & Engineering Report (2026-11-30)

Scope executed this cycle: repository discovery, live municipal-data verification, a
new **statutory development-precedent vertical** (service + route + UI card + tests),
licence-register critical-path repair, and competitive-matrix evidence tiering.
Worktree: `feat/beyond-limits-development-precedent` (branched from `origin/master`).

---

## A. Current-State Assessment (VERIFIED against code)

| Area | Verified state | Evidence |
|---|---|---|
| Stack | React 19 + Vite 8, Tailwind v4, MapLibre GL 6, Express 5, Drizzle/PostGIS, Firebase Auth (dev), Azure Blob (prod) | `package.json`, `AGENTS.md` |
| Scale | 817 `src` TS/TSX files; 182 route mounts in `server.ts`; 7 router factories in `src/server/routes`; ~54 map-layer ids; 65 script test files | `find`/`grep` counts this session |
| Map | `MapPage.tsx` hosts a zone-based workspace; MapLibre renders raster-under-vector; EPSG:4326 interchange, EPSG:3857 render, `toEPSG3857` throws past ±85.0511° | `AGENTS.md` GIS mandates |
| Auth/tenancy | Claims-first, profile-second; roles `super_admin`/`tenant_admin`/`standard_user`; server-side authz, UI-only restrictions are not security | `AGENTS.md` Security section |
| Licence gate | `docs/planning/08-licence-registry.json` now holds **11 datasets** (was 6; +5 City of Cape Town open-data rows added this cycle); `scripts/quality/licence-gate.mjs` exits 0 with them and still fails the fixture control | gate run this session |
| Quality gates | `npx tsc --noEmit` **exit 0**; `eslint` on all new files **exit 0**; new tests **20/20 pass, exit 0** | gate tails this session |
| Known env limits | `npm run test:quality` wrapper is env-blocked (tsx IPC EPERM) in this sandbox — test files were invoked directly with `npx tsx --test`; PostGIS MCP needs credentials not present here | session memory |

Technical-debt / risk notes: the competitive matrix previously asserted CapeWise
`FULL` cells with no evidence tier (see §H); the licence register covered **zero**
CoCT datasets while the shipping map rendered exactly those services (fixed, §F).

---

## B. Competitor & Open-Source Intelligence (referenced)

Categories researched (full catalogue in `docs/competitive/`):
- **PropTech SA:** Lightstone (bank-trusted deeds history, pay-per-search R95–R350),
  Property24, Propple, Property AI, Proply, DeedsWeb/DRDLR.
- **Municipal GIS:** CCT CityMap (authoritative layers, no financials).
- **Open-source GIS worth adopting:** PostGIS, MapLibre, GeoServer/MapServer,
  GDAL/PROJ, GeoParquet/GeoArrow, COG, STAC, DuckDB-spatial, Apache Sedona,
  deck.gl/Kepler.gl, CesiumJS + 3D Tiles.
- **Clean-room rule honoured:** no proprietary code copied; capabilities observed
  from public pages/docs only; sources recorded in `docs/competitive/competitive-evidence.md`.

Key structural insight (already in `competitive-matrix.md`): the "GIS vs Financials"
chasm — CCT CityMap has spatial data but no financials; Lightstone/Propple have
financials but no live GIS. CapeWise bridges both, and this cycle added the
**official per-parcel approval history** that none of them join live.

---

## C. Innovation Roadmap (prioritised per §13 of the directive)

| Pri | Opportunity | Class | Value | Effort | Status this cycle |
|---|---|---|---|---|---|
| 1 | Licence-gate coverage of shipped CoCT layers | Foundation | High (legal defensibility) | Low | **DONE** (5 rows, gate green) |
| 1 | Fail-closed symbology rights gate | Foundation/security | High | Low | VERIFIED pre-existing (`layerDataRights()==='approved'`) |
| 2 | **Statutory development precedent per parcel** (live CoCT register join) | Core product | High (differentiator) | Med | **DONE + LIVE-verified** |
| 2 | Evidence-tier labelling on competitive claims | Trust | Med | Low | **DONE** (matrix legend + verified row) |
| 3 | GeoAI natural-language spatial query over the agent-core engine | Expansion | High | High | PROPOSED |
| 3 | 3D massing / Cesium digital-twin of permitted envelope | Expansion | Med | High | PROPOSED |
| 4 | Automated report dossier generation from precedent + zoning + valuation | Innovation | High | Med | PROPOSED (pattern exists in pbi032) |
| 5 | STAC/COG raster pipeline for NDVI & flood via DuckDB-spatial | Research | Med | High | PROPOSED (P5) |

---

## D. Architecture Recommendations

- Keep the **thin-router → domain-service → UI-card** layering used for the
  precedent vertical; it made the capability testable without a browser.
- Keep **evidence tiers** (`TIER_1_OFFICIAL_REGISTER`, `NO_RECORD_ON_REGISTER`,
  `UPSTREAM_UNAVAILABLE`) as the single contract between service, route and UI, so
  an upstream outage can never render as an authoritative empty history.
- Do **not** add microservices; the single Express host + Drizzle/PostGIS is the
  right granularity at current scale.
- Prefer open-source spatial (PostGIS/MapLibre/GDAL/DuckDB-spatial) over new paid
  services; no paid infrastructure was introduced this cycle.

---

## E. Implementation Backlog (actionable)

1. ~~Wire `DevelopmentPrecedentCard` into the parcel detail drawer UI~~ **DONE 2026-12-01**
   (`4bde3c8a`): `DevelopmentPrecedentSection` container mounted in
   `ParcelPlanningTab` beneath `DevelopmentRightsCard`; chain verified
   `drawer/PlanningTab.tsx:87` → `ParcelPlanningTab` → section → card.
2. ~~Add a precedent fetch hook~~ **DONE 2026-12-01** (`4bde3c8a`):
   `src/services/planning/developmentPrecedentClient.ts` — identity extraction,
   URL builder, Bearer-token auth, and outcome mapping (200 ok / 502+504
   unavailable / 401 / 403 / offline) with 8 injected-dependency unit tests.
3. GeoAI NL→spatial-query spike against `src/agent-core` (MAX_STEPS=8 engine).
4. Replace static heritage seed with live ODP_SPLIT_3 layer (DATA-022 registered).
5. Add a licence-gate CI assertion that every `mapLayerRegistry` source has a
   register row (closes the "three keys never meet" gap permanently).

---

## F. Working Implementations (VERIFIED / LIVE)

New files on `feat/beyond-limits-development-precedent`:
- `src/types/developmentPrecedent.ts` — evidence-tiered types.
- `src/services/planning/developmentPrecedentService.ts` — live CoCT register join,
  erf/suburb normalisation, stage derivation, fail-soft upstream handling.
- `src/server/routes/developmentPrecedentRoutes.ts` — `GET
  /api/planning/parcels/:sg26/development-precedent` (auth-gated, rate-limited).
- `src/components/planning/DevelopmentPrecedentCard.tsx` — renders official history,
  explicitly **never** a clearance badge (negation-aware guard test).
- `scripts/pbi-beyond-limits.developmentPrecedent.test.ts` (13 tests) +
  `src/components/planning/__tests__/DevelopmentPrecedentCard.unit.test.ts` (7 tests).
- `server.ts` — router imported & mounted; `package.json` — both tests added to
  `test:quality`.
- `docs/planning/08-licence-registry.json` — DATA-019…023 CoCT open-data rows.
- `docs/competitive/competitive-matrix.md` — evidence-tier legend + VERIFIED row.
- `src/services/planning/developmentPrecedentClient.ts` — browser adapter
  (identity extraction, auth header, outcome mapping); `4bde3c8a`.
- `src/components/planning/DevelopmentPrecedentSection.tsx` — stateful drawer
  container (loading / slow-network / empty / 401 / 403 / offline / error+retry);
  `4bde3c8a`.
- `src/services/planning/__tests__/developmentPrecedentClient.unit.test.ts` —
  8 client tests; `4bde3c8a`.

---

## G. Validation Evidence (all run this session, real output)

- `npx tsc --noEmit` → **exit 0**.
- `npx eslint` on all 5 new source/test files → **exit 0**.
- `npx tsx --test <both test files>` → **tests 20 / pass 20 / fail 0**, exit 0.
- `node scripts/quality/licence-gate.mjs` → **exit 0** (fixture control still fails as designed).
- **LIVE municipal proof** (route smoke against real CoCT FeatureServer):
  - missing erf → `400 INVALID_PARCEL_IDENTITY`
  - erf 20488-RE, HUNTERS CREEK → `200 TIER_1_OFFICIAL_REGISTER`, **2 records**,
    `approvalCount:2, totalRecordedValueZar:1278862, earliest 2020-05-31, latest 2025-04-28`
  - erf 1737, WOODSTOCK → `200 NO_RECORD_ON_REGISTER`, 0 records (never a clearance)
  - unauthenticated → `401 UNAUTHENTICATED`
- Coverage probes (`scripts/audit/bp-residential-coverage.mjs`,
  `bp-residential-stratified.mjs`) measured live join coverage; known miss-cause:
  same ERF number reused across suburbs → resolved by binding erf **and** suburb,
  never by widening the parcel identity.
- 2026-12-01 UI-wiring gates (`4bde3c8a`): `npx tsx --test` across card + client +
  service suites → **tests 28 / pass 28 / fail 0**; `npx tsc --noEmit` → **0 errors**;
  eslint on all touched files → clean; `npm run build` → **exit 0**.
- Route smoke re-run 2026-12-01 (live): `LIVE 200 TIER_1_OFFICIAL_REGISTER records=2`,
  `NO_RECORD 200 NO_RECORD_ON_REGISTER records=0`, `MISSING_ERF 400`, `UNAUTH 401`.
- Live register metadata check 2026-12-01: the Building Plan Approvals layer
  exposes 28 fields and **no SG26 key** — so (ERF_Number + Suburb) is the full
  stable identity the source offers; SG26 is carried as provenance only.
- Stratified coverage (live, 2026-12-01): sample=60 hit rate **8.3%**
  (misses: erf present under different suburb labels — correctly not attributed);
  stratified sample=40 hit rate **5%** (20 erf absent from register,
  18 under different suburb labels; 0 matched via normalisation alone).

Unresolved: full `npm run test:quality` wrapper cannot run in this sandbox (tsx IPC
EPERM) — invoked per-file instead; PostGIS MCP requires credentials not present.

---

## H. Decision & Research Log

- **Decision:** join precedent on (erfNumber + suburb + sg26), never widen identity.
  *Why:* ERF numbers are not unique across suburbs; live probes showed the same ERF
  mapping to ATLANTIS INDUSTRIAL, PAREL VALLEI, etc. Widening would attribute other
  suburbs' approvals to a parcel — a false-clearance risk. 2026-12-01 metadata check
  confirmed the register has no SG26 field, so erf+suburb is the strongest binding
  the source supports; sg26 is carried as provenance, not used to widen the join.
- **Decision:** render "no record" as `NO_RECORD_ON_REGISTER`, never `0 approvals`.
  *Why:* absence of a register row is not evidence of zero approvals.
- **Decision:** add CoCT datasets to the licence register rather than treat them as
  implied-open. *Why:* the map rendered them while the register had none — a legal
  defensibility gap, now closed with per-dataset ArcGIS item IDs and terms URLs.
- **Rejected:** copying competitor features wholesale. *Why:* clean-room constraint;
  we extracted capability insights only.
- **Research sources:** CoCT Open Data Portal terms
  (capetown.gov.za/General/Terms-of-use-open-data), ArcGIS items
  `a9a32e2ecc074b318ee0ad136fb7e2af` (Building Plan Approvals),
  `7c59bb7a1b724d11a70d3db591233df1` (Land Parcels), `f9fa900cf08d4036a5a8f033a14ff8a0`
  (Zoning) — all retrieved 2026-11-29/30.
- **Outstanding:** UI integration of the precedent card; GeoAI spike; CI licence
  cross-check (backlog §E).
