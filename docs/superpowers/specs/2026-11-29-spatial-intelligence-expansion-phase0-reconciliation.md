<!--
FILE: docs/superpowers/specs/2026-11-29-spatial-intelligence-expansion-phase0-reconciliation.md
PURPOSE: Phase 0 repository and architecture reconciliation — feature crosswalk, layer-rights register state, MapPage ownership assessment, and the contradictions between the expansion brief and the actual code
LAST-VERIFIED: 2026-11-29
STATUS: PHASE 0 COMPLETE — no code written; design deliberately not started pending answers to the open decisions in §6
AUTHORITY: VERIFIED (Phase 0, no code written)
SUPERSEDED-BY: docs/superpowers/specs/2026-11-30-cadastral-symbology-and-map-furniture-design.md
-->

# Phase 0 — CapeWise Spatial Intelligence Expansion: Repository & Architecture Reconciliation

- **Date:** 2026-11-29
- **Branch:** `feat/symbology-loop-and-map-furniture`
- **HEAD at time of writing:** `72831300` ("fix(ui): provenance badge contrast in light mode, and off-map page colours") — the branch advanced three more times during this session (`55fb17d1` → `ad053e6a` → `72831300`) as another session committed. None of those commits touched `src/pages/app/MapPage.tsx`.
- **Method:** read-only inspection of the local repository. No historical planning document was treated as proof of current behaviour.
- **Labels used:** VERIFIED (read from the current source), HISTORICAL (a prior document's claim), PROPOSED, UNVERIFIED, BLOCKED.

## 1. Why this reconciliation exists

The expansion brief was written against a 2026-11-28 snapshot of the repository. The branch it names has since moved: five map-specific commits and two symbology commits landed on 2026-11-29, *after* the snapshot the brief describes. A significant part of the brief's Phase 3 "P0 implementation slice" is therefore already implemented in the working tree — but shipped in a deliberately inert state.

The brief's operating mode for this phase forbids modifying canonical application code. Nothing in the application was changed to produce this document.

## 2. Feature crosswalk — the 12 brief modules against the current repository

| # | Brief module | Classification | Evidence (file) |
|---|---|---|---|
| 1 | Map Explorer | **CURRENT** | `src/pages/app/MapPage.tsx`, `src/pages/app/map/MapSearchZone.tsx`, `MapToolsZone.tsx`, `MapStatusZone.tsx`, `MapCanvasZone.tsx`, `src/components/map/MapPresetSelector.tsx` (`SYSTEM_PRESETS` basemap switcher), `src/components/map/LayerPanel.tsx` |
| 2 | Property and Erf Intelligence | **CURRENT** | `src/components/map/drawer/PropertyTab.tsx`, `ParcelStatutoryBadgeBar.tsx`, `src/hooks/useErfSearch.ts`, `src/source_connectors/cctOpenDataClient.ts` (`getLiveErfRecord`, `CADASTRE_PARCELS_STORE`) |
| 3 | Zoning and Planning | **CURRENT** | `src/components/map/drawer/ZoningTab.tsx`, `PlanningTab.tsx`, `src/hooks/useScenarioEngine.ts`, `src/pages/app/map/usePlanningOverlays.ts` |
| 4 | Suburb Intelligence 360 | **CURRENT** | `src/services/suburbRegistryService.ts`, `suburbValuationService.ts`, `src/components/map/SuburbChoroplethLayer.tsx`, `SuburbBoundaryLayer.tsx`, `src/components/suburb/SuburbAcknowledgementBanner.tsx`, `SuburbTermsOfUseModal.tsx`, `src/pages/app/SuburbIndexPage.tsx`, `src/server/routes/suburbRoutes.ts` |
| 5 | Property Comparison | **CURRENT** | `src/components/compare/CompareTray.tsx`, `LiveCompareColumn.tsx`, `AIComparisonSummary.tsx`, `src/contexts/CompareContext.tsx`, route `/app/compare` → `ComparePage` |
| 6 | Urban Analytics | **PARTIAL** | `src/pages/app/AnalyticsPage.tsx` (1,973 lines) is a static `REGIONAL_MARKET_DATA` market-dataset page at route `/app/analytics`. `src/services/analytics/` contains product telemetry (`ga4AnalyticsHelper.ts`, `ga4EventCatalog.ts`, `parcelHashSalt.ts`), not urban analytics. No zoom-aware or map-driven urban analytics module is evidenced. |
| 7 | Data Catalogue | **CURRENT** | `src/services/openDataCatalogService.ts`, `src/components/map/openData/{CuratedTab,CustomFeedTab,EarthEngineTab,LiveSearchTab}.tsx`, route `/app/data-status` → `DataStatusDashboard` |
| 8 | GIS Layer Styling | **CURRENT but INERT** | `src/store/layerSymbologyStore.ts` (`useLayerSymbologyStore`), `src/components/map/SymbologyPanel.tsx` (724 lines), `ThematicStyles.ts` (247), `SymbologyLegend.tsx` (189). All seven renderer types exist but are gated off for every layer — see §4. |
| 9 | Map Composer | **NOT FOUND** | No composer, print-layout, or map-layout component exists. `src/components/map/ReportGeneratorPanel.tsx` and `src/components/report/` cover property reports, not cartographic composition. |
| 10 | Spatial Assistant | **CURRENT** | `src/agent-core/` — `createEngine`, `planner/`, `governor/BudgetGovernor.ts` (`MAX_STEPS = 8`), `tools/`, `loop.ts`; UI `src/components/map/ai/EmbeddedAiIntelligenceView.tsx`. Framework-free boundary intact. |
| 11 | Reports and Dossiers | **CURRENT** | `src/services/dossierPdfService.ts`, `dossierModel.ts`, `suitabilityDossierService.ts`, `ReportPreflightService.ts`, `src/services/reports/`, `src/server/routes/planningDossierRoutes.ts`, `src/hooks/useDossierEntitlement.ts`, `src/services/permitwise/FeasibilityDossierService.ts` |
| 12 | Saved Projects | **CURRENT** | `src/hooks/useProjects.ts` (Firestore `saved_projects`, tenant-scoped, `orderBy` + `limit(50)`; requires composite index in `firestore.indexes.json`), `src/hooks/useSavedMaps.ts`, routes `/app/projects`, `/app/projects/:projectId`, `/app/saved-maps` |

**Summary:** 10 of 12 modules CURRENT, 1 PARTIAL, 1 NOT FOUND.

## 3. Layer registry and symbology — already shipped

The brief describes a "GIS layer manager" and "GIS symbology editor" as future work. Both exist.

`src/registry/mapLayerRegistry.ts` defines `MAP_LAYER_REGISTRY` with **64 layer definitions** across 20 categories. Each `CanonicalLayerDefinition` carries `id`, `name`, `category`, `sourceType`, `geometryType`, `capabilities`, `defaultOpacity`/`opacity`, `defaultVisible`/`visible`, `minZoom`/`maxZoom`, `style`, `url`/`tileUrl`, `attribution`, `license`, `rights`, `legend`, `description`, `metadata`.

`src/components/map/SymbologyPanel.tsx:166` declares:

```ts
export type RendererType = 'unique_values' | 'graduated_colours' | 'graduated_symbols'
  | 'proportional_symbols' | 'single_symbol' | 'heatmap' | 'dot_density';
```

This covers every renderer the brief's Phase 3 lists. `src/components/map/ThematicStyles.ts` supplies class-break computation; `src/store/layerSymbologyStore.ts` owns the configurations that the map renderer consumes; `src/components/map/LayerPanel.tsx:253` opens the panel per layer.

Map furniture already present: `ScaleControl` (metric, `maxWidth={180}`, `MapCanvas.tsx:146`), `NavigationControl` with compass (`MapCanvas.tsx:135`), `AttributionControl` (`src/pages/app/map/MapCanvasZone.tsx:292`), `src/components/map/OverviewMiniMap.tsx` (inset), `src/components/map/MapLegend.tsx`, `src/components/map/LayerAttributionBar.tsx`.

Landmark commits, all dated 2026-11-29:

- `764ba4b8` — `feat(map): close the symbology loop and fill the furniture gaps`
- `ac4f58d9` — `feat(map): gate configurable symbology behind recorded data rights`
- `ef3159a1` — `feat(map): add a verified layer-category ramp and migrate LayerPanel onto it`
- `30fcf061`, `54296cd6`, `d1bb6e9c`, `ad053e6a`, `55fb17d1`, `72500238` — six "unslop" passes over map chrome

## 4. The rights register — the actual critical path

`src/registry/mapLayerRegistry.ts:1643`:

```ts
export function layerDataRights(layerId: string): LayerDataRights {
  const canonical = resolveCanonicalId(layerId);
  const layer = MAP_LAYER_REGISTRY.find((l) => l.id === canonical);
  return layer?.rights ?? 'unverified';
}
```

Current decision state across all 64 layers:

| Recorded value | Count |
|---|---|
| `rights: 'approved'` | **0** |
| `rights: 'restricted'` | **1** |
| `rights: 'unverified'` (explicit) | 0 |
| absent → defaults to `'unverified'` | **63** |

`src/components/map/SymbologyPanel.tsx:661`:

```ts
const rightsBlocked = layerRights !== 'approved';
```

**Every configurable symbology renderer is therefore disabled for every one of the 64 layers.** The one layer carrying an explicit decision is the City of Cape Town Zoning Viewer (`mapLayerRegistry.ts:396`, `rights: 'restricted'`, `license: "City of Cape Town Zoning Viewer disclaimer — all rights reserved, written permission required"`) — the same dataset the brief names as untouchable without written permission. `LayerPanel.tsx:255` surfaces this to the user as "(data rights not cleared)".

`docs/GIS_DATA_GOVERNANCE.md` holds the rights register as a **conceptual table with unchecked boxes** (line 106: "- [ ] Provider URL and data licence confirmed as of a dated review."). No per-dataset dated decision exists anywhere in the repository.

This is consistent with, and required by, the brief's own hard rule: data visible in an ArcGIS REST response or a public portal does not by itself authorise SaaS redistribution.

### 4b. Live schema verification of the City endpoints (VERIFIED 2026-11-29)

Queried directly against the live services. Registry layer IDs are **correct**; no drift found.

- **Land Parcels** — `ODP_SPLIT_4/FeatureServer/0`, polygon, `max_record_count: 4000`. Fields: `OBJECTID`, `SG26_CODE`, `SL_LAND_PRCL_KEY`, `ADR_NO`, `ADR_NO_SFX`, `STR_NAME`, `LU_STR_NAME_TYPE`, `OFC_SBRB_NAME`, `ALT_NAME`, `WARD_NAME`, `LU_LGL_STS_DSCR`, `PRTY_NMBR`, `ZONING`, `SUB_CNCL_NMBR`, `Shape__Area`, `Shape__Length`. `SG26_CODE` is present, so the brief's "do not invent missing SG identifiers" does not bite here.
- **Split Zoning** — `ODP_SPLIT_4/FeatureServer/1`, polygon, `max_record_count: 4000`. Fields include `LU_IZNG_CD_KEY`, `SL_ZNG_SPLT_KEY`, `INT_ZONE_VALUE`, `INT_ZONE_CODE`, `INT_ZONE_DESC`. Matches the registry entry's own `metadata: { epsg: '4326', maxRecordCount: 4000, paging: 'bbox' }`.
- **Zoning** — `ODP_SPLIT_5/FeatureServer/0`, polygon, **`max_record_count: 10000`** (the brief states 2000; the live service advertises 10000). Fields include `SG26_CODE`, `LU_IZNG_CD_KEY`, `INT_ZONE_VALUE`, `INT_ZONE_CODE`, `INT_ZONE_DESC`, `LU_LGL_STS_KEY`.

No licence or rights metadata is exposed by these layer endpoints, so licence terms for every ODP layer remain **UNVERIFIED**. Clearing them needs the licence text from the Open Data Portal item for each dataset, not the feature layer.

### 4c-1. A third, machine-readable rights register exists that the layer registry does not read (VERIFIED 2026-11-29)

**`docs/planning/08-licence-registry.json` exists and is maintained** (header: `registryVersion: 1`, `lastUpdated: 2026-10-28`, `source: "PBI-041 licence gate — machine-readable conversion of docs/planning/08-DATA-AND-LICENSING-BACKLOG.md DATA-013..018"`). It holds **six** rows keyed `DATA-013`..`DATA-018`, every one `status: "REVIEW"`: Open Buildings V3, Open Buildings 2.5D Temporal, World Bank/Global Solar Atlas PVOUT, JRC PVGIS v6, NASA POWER, and Google Solar API. Each row carries `licence`, `commercialUse`, `redistribution`, `attribution`, `reviewRequired`.

It is enforced by **`scripts/quality/licence-gate.mjs`**, an executable gate with no test wrapper (`scripts/pbi041.licenceGate.test.ts` covers the claim). `FAIL_STATUSES = {RESTRICTED, UNKNOWN, blocked-pending-review}`, `WARN = {REVIEW}`, `PASS = {open, city-owned}`. Consequences:

1. **The register covers zero City of Cape Town datasets.** Gates `DATA-013..018` are solar/energy/building-footprints only. **None of the four ODP endpoints in `src/config/cctOpenDataConfig.ts` (parcels, zoning, suburb-wards, openDataPortalQueryUrl) has a register row at all** — not one. Any conclusion of the form "the catalogue is not exhaustive about every dataset" is therefore true in a way that matters: it is **empty exactly where the shipping map layers live**.
2. **Layer-level rights are unreachable from here.** The gate keys on `licence` + `status`; the layer registry keys on `rights` + `license`; the rights register keys on dataset IDs from a different numbering scheme. The three keys never meet.
3. **No clearance can be recorded without a code change.** `rights: 'approved'` is not a state this gate can express for any ODP layer, so "the audit is in progress" and "the audit is complete" look identical from the product's point of view.

**Implication for this reconciliation:** the earlier Phase 0 framing called `mapLayerRegistry.ts` "the rights register". That is wrong as a matter of provenance — `08-licence-registry.json` is the machine-readable register of record, it is newer (`2026-10-28`), and it names its upstream doc. But it is also the wrong register for the map: its authorizing document (08) is a solar/planning backlog, and the DCAT items under the ODP item IDs discussed in §4c-2 are licensed separately, per-service, by the Terms of Use. **Nothing in the repository yet points a map layer at a dataset-level licence grant.** That gap — not the styling panel — is the blocking work.

### 4c-2. The two highest-value layers are on ArcGIS Online, and their published licence is the open-data Terms of Use (VERIFIED 2026-11-29)

Both layers reach the public internet through **ArcGIS Online items owned by `cctgis` in org `nyYfO9SxHU2ChQd9`**, and both are **published** (not hidden), `access: "public"`:

| Layer ID | ArcGIS item | Item title | `licenseInfo` | `accessInformation` |
|---|---|---|---|---|
| `erf_boundaries` | `7c59bb7a1b724d11a70d3db591233df1` | Land Parcels | **Terms of Use** (links to `capetown.gov.za/General/Terms-of-use-open-data`) | Development Management, Business Enablement |
| `zoning_dms` | `f9fa900cf08d4036a5a8f033a14ff8a0` | Zoning | **Terms of Use** (same link) | Development Management Department (DM) |

Retrieved 2026-11-29 via `www.arcgis.com/sharing/rest/content/items/<id>?f=json` and the service-root `?f=json` endpoints. Both services set `copyrightText` to the City's Civic Centre address (attribution stub), not "all rights reserved".

The fetched text of that Terms of Use page contains **one operative grant and one disclaimer** and **no redistribution restriction at all**: the City "in accordance with its Open Data Policy hereby makes data available without any remuneration" on an "as is" basis with explicit warranty disclaimers and an "any reliance you place on such data is strictly at your own risk" clause. It does **not** contain the phrases `all rights reserved`, `prohibit commercial`, or `prior written permission`. Any such restriction attributed to this page in the repo has no source in the page as it stands today.

**This is the evidence gap that keeps `zoning_dms` at `restricted`.** `mapLayerRegistry.ts:391-397` justifies the restriction with a Zoning **Viewer** disclaimer. The Online Zoning Viewer page (retrieved 2026-11-29) does contain that disclaimer — but scoped to a specific delivery channel, not to the dataset:

> "Please be aware that no part of this data map may be reproduced or transmitted in any form or by any means, electronic or mechanical, including photocopying, recording or by any information storage or retrieval systems, without **written permission from the Development Management Department** of the City of Cape Town."

It governs **the Zoning Viewer application's data map**, and Zoning Viewer is an **independent, non-published** ArcGIS service, not the published ODP parcel/zoning FeatureServers. The ODP Terms of Use framework is a separate instrument that *grants* no-remuneration access to the portal datasets. Those are two different artefacts with two different rights positions, and the registry currently cites the viewer document against a layer the viewer document does not cover.

Similarly, the `docs/competitive/2026-11-10-v2/STAGE-B-FEATURE-EXPANSION-PROPOSAL.md:26` claim that "CoCT's general Terms of Use prohibit commercial distribution and commercial deep-links without prior written permission" is a **false premise about this Terms of Use**: that prohibition appears nowhere in the page text retrieved today, and it is not a general-terms statement — it is the viewer-specific clause above. That finding is load-bearing for Stage B's decision (`Slice 1B ... BLOCKED`), so it needs its own review before planning relies on it.


### 4d. Demo zoning on the property panel (VERIFIED)

`src/components/property/ParcelOverlaysList.tsx:127`:

```
hint: hasZoningFeature ? 'Source: CCT zoning layer (zoning_dms)'
                       : 'DEMO · deterministic by erf — live join not yet wired',
```

When the live zoning join returns nothing, the property panel falls back to a deterministic demo value derived from the erf. The fallback is labelled `DEMO`, which is correct disclosure, but it means the property panel can display a zoning value that is not statutory evidence. Combined with the brief's "zoning is not legal certification", this is the single highest-risk compliance surface in the current build.

## 5. Contradictions between the brief and the repository

1. **The overlay registry is not a layer registry.** The brief instructs: "Reuse existing overlay registry (`src/store/overlayRegistryStore.ts`, `src/contexts/OverlayRegistryContext.tsx`) as canonical layer-state owner — do not invent a second independent layer registry." VERIFIED: `useOverlayRegistry` (the Zustand store) owns *overlay and panel open state* (`MajorOverlayId`, `PrimaryToolId`, `OverlayZone`, `SearchSurfaceId`). Layer state lives in `MAP_LAYER_REGISTRY` + `useLayerSymbologyStore` + `src/contexts/useLayerPreferences.tsx` + `MapWorkspaceContext`. Following the brief literally would create precisely the duplicate registry it forbids.

   **Sharper finding (VERIFIED):** `src/contexts/OverlayRegistryContext.tsx` *is* mounted — `src/App.tsx:202` imports `OverlayRegistryProvider` — so it is live, not dead code. It imports the same Zustand store (`import { useOverlayRegistry as useOverlayStore } from '@/store/overlayRegistryStore'`, line 42), so it is an adapter over one store, **not** a second source of truth. But it exports its *own* `useOverlayRegistry` hook (line 147) with a **stale 6-member `OverlayId` union** — `'detail_drawer' | 'agent_studio' | 'similar_parcels' | 'time_series' | 'legend' | 'draw_tools'` — that omits every newer overlay in the store's `MajorOverlayId` (`osint-drawer`, `gis-agent`, `compare-modal`, `suitability-studio`, `valuation-appeal`, `geoprocessing`, `market-chat`, …). Two different `useOverlayRegistry` symbols therefore exist in the codebase with incompatible types. Any expansion that imports the "wrong" one silently loses nine overlays. This is a concrete, small, high-value cleanup: collapse the context adapter onto the store, or delete it.

   **Two homes for layer state, not one.** `useLayerSymbologyStore` owns *paint configuration* per layer. `useLayerPreferences` + `MapWorkspaceContext` own *active layers, opacity, basemap and session*. These are complementary today, but a new "layer manager" feature will be tempted to add a third. The brief's "one canonical layer-state owner" goal is legitimate — it just needs to name `MAP_LAYER_REGISTRY` + `useLayerPreferences` + `layerSymbologyStore` as the three-part owner set, not the overlay registry.

2. **The brief's "no separate route" rule contradicts existing product architecture.** The brief says: "Do not create a separate route or full-page module when a drawer, tab, panel or existing workflow is the better fit." The repository already ships full-page routes for `/app/analytics`, `/app/projects`, `/app/projects/:projectId`, `/app/saved-maps`, `/app/suburbs`, `/app/compare`, `/app/map3d` and `/verify`. Either the rule should not apply to this repository, or existing pages are candidates for conversion into drawers.

3. **MapPage is a monolith, not a composition root.** `src/pages/app/MapPage.tsx` is **6,504 lines / 280 KB**. The brief's Phase 0 asks for a "map state ownership diagram" and treats MapPage as owning view state and data fetching. VERIFIED: it owns substantially more — map sources and layers, URL search params, draw and annotation state, open-data queries, compare state, profile and impersonation context, scenario engine, environmental context, and the lazy-loaded zone composition.

4. **Six of the brief's twelve modules are duplicated in the drawer/tabs route.** The drawer (`src/components/map/drawer/`) already carries Property, Valuation, Zoning, Planning, Environment, Deals and Intelligence tabs. The brief's "do not build a second registry / second workflow" constraint is therefore load-bearing here, not hypothetical.

## 6. Open decisions required before any design work (updated 2026-11-29 after full inventory)

These are the decisions that change what gets designed. None can be settled from the repository.

**Status 2026-11-29:** decisions 1, 2 and the first-slice postures are CLOSED (§6.1–§6.4). Decisions 5 and 6 are resolved by §6.3 and as a prerequisite cleanup respectively. Decisions 3, 4 and 7 remain genuinely open.

1. **Rights audit scope.** Clearing `approved` on the 64 layers is the gate on the entire styling feature. Is the audit in scope for this programme, or is the styling feature formally descoped until a separate legal review exists? **Note the escalation:** the baseline zoning layer is itself the restricted one (§4c), so this is not only about styling. **CLOSED — §6.1.**
2. **Route-vs-drawer posture.** Contradiction 2 above: does the "no separate route" rule apply to the existing full-page modules, or only to genuinely new capabilities? **CLOSED — §6.2.**
3. **Urban Analytics scope.** Module 6 is the one PARTIAL module: replace the static market page with a map-driven, zoom-aware analytics surface, or extend the existing page? **STILL OPEN — product scope; the design doc should raise it.**
4. **Map Composer.** Module 9 is NOT FOUND: build it as a new print/layout surface, or confirm it is out of programme scope? **PARTLY CLOSED by §6.2:** as a new capability it is bound by the drawer-first rule, so the question is now which existing print/report surface owns it, not whether it gets a route. **The underlying scope question is STILL OPEN.**
5. **MapPage decomposition.** A 6,504-line file is a standing obstacle to any map-surface change. **CLOSED — §6.3, prerequisite.**
6. **Overlay context cleanup.** `OverlayRegistryContext` exports a second `useOverlayRegistry` with a stale 6-member union (§5.1). Collapse it onto the Zustand store, or leave it? Small, but it is a live type-collision hazard for any new overlay work. **Recommended as a prerequisite cleanup — no product consequence.**
7. **Baseline zoning source.** Should `zoning_dms` (restricted Zoning Viewer) remain the default zoning layer, or should the Open Data Portal's own Zoning layer (`ODP_SPLIT_5/0`, which carries `SG26_CODE` and `INT_ZONE_DESC`) become the baseline and `zoning_dms` become opt-in? This is a data-product decision with a legal component, and it changes what the property drawer can truthfully assert. **STILL OPEN, sharpened by §6.1:** the DM reply is now the trigger rather than a generic audit. A reply confirming the restriction makes this an urgent product change, not an optional one.

### 6.1a. Decision 1 rewritten — the whitelist is now smaller than "the audit proceeds"

The posture the working group picked is **Approved-subset whitelist**. That decision is still right, but §4c-2 changes what it costs and what it can promise.

The audit is not "in progress in the background while styling ships". Three of the four candidate whitelist layers already have a **verified, current, publisher-stated licence** as of 2026-11-29:

| Layer | Endpoint | Licence evidence | What remains |
|---|---|---|---|
| `erf_boundaries` | `services6.arcgis.com/.../Property/FeatureServer/0` | AGOL item `7c59bb7a...`, `access: public`, `licenseInfo` → CoCT Open Data Terms of Use | Terms page is `as is`; no restriction text found |
| `zoning_dms` | `services6.arcgis.com/.../Zoning/FeatureServer/0` | AGOL item `f9fa900c...`, `access: public`, `licenseInfo` → same Terms of Use | `restricted` in code rests on the Zoning **Viewer** disclaimer, which scopes itself to "this data map" of a different service |
| split zoning | `esapqa.capetown.gov.za/.../ODP_SPLIT_4/FeatureServer/1` | `copyrightText: Corporate GIS, City of Cape Town`; ODP portal publisher terms | Same open-data policy family; no per-layer licence JSON |

So the sharpest form of decision 1 is no longer "which small set do we clear first" but **"do we accept that the code currently over-restricts one layer it is already shipping?"** — and, because `zoning_dms` is the app's *baseline* zoning layer (§4c), whether the answer changes what users see today.

The three-posture table that §6.1a previously offered is superseded:

| Posture | What it now means | Cost |
|---|---|---|
| **Audit-first** | Request written confirmation from the City DM Department before changing any `rights` value | No engineering blocked. Legal/email. `restricted` stays as-is and is defensible |
| **Approved-subset** (chosen) | Whitelist `erf_boundaries` + split zoning now; leave `zoning_dms` at `restricted` until the DM reply lands | One layer stays unstyled. Baseline zoning stays read-only. Diff is a data change, not a code change |
| **Descope styling** | Remove configurable symbology from scope | Deletes shipped, inert work — not recommended |

**DECIDED 2026-11-29 — Approved-subset, confirmed by the product owner.** Whitelist `erf_boundaries` and `split_zoning`; both carry verified publisher licence text and neither is the contested one. `zoning_dms` stays flagged `restricted` and a City Development Management Department enquiry goes out in parallel. Decision 1 is therefore CLOSED for design purposes: the design doc may promise stylable symbology for exactly two layers plus `zoning_dms` read-only.

Consequences the design doc must absorb:

- **The baseline zoning layer is excluded from the slice.** The first visible symbology work is cadastral (parcel outlines, fills, unique-value zoning colouring on `split_zoning`), not the zoning choropleth most users would expect first.
- **`zoning_dms` is over-restricted today and the admission must be visible to users, not just to engineers.** The layer is currently shipped with its symbology blocked; the design must state whether the user-facing reason is "rights unverified" (true, generic) or the more honest "a licence restriction recorded against a different service" — the latter leaks an engineering judgement into marketing copy and needs a user-safe wording.
- **The DM enquiry is a real deliverable, not a note.** It needs an owner, a recipient inside the City DM Department, and a recording mechanism for the reply. Without one, `restricted` becomes permanent by inaction.
- **Whitelisting is a data change, not a code change** (§3) — it adds `rights`/`license` fields to two registry rows. That is precisely the change §8 says was deliberately not made, because it is a licence determination and not an engineering one. Recording it here is what makes the engineering change legitimate.

Open under decision 1, deliberately not closed: decision 7 (whether `zoning_dms` should remain the *baseline* zoning layer at all, given the ODP split-zoning layer carries a publisher-stated licence). A DM reply that confirms the Zoning Viewer restriction would move decision 7 from "legal component" to "urgent product change".


## 6b. MapPage decomposition assessment (VERIFIED)

`src/pages/app/MapPage.tsx`, measured directly:

| Measure | Value |
|---|---|
| Lines | 6,504 |
| Import statements | 91 |
| `useState` call sites | 114 |
| `useRef` call sites | 31 |
| `useMemo` call sites | 15 |
| `useCallback` call sites | 36 |
| `useEffect` call sites | 53 |
| Component body (state/effects) | lines 575–3921 |
| Single `return (` | line 3922 |
| Inline `<Source>` / `<Layer>` JSX tags | 36 |

The MapLibre `<Map>` element itself lives in `src/components/map/MapViewportModule.tsx` (139 lines, lazily imported), wrapped by `UnifiedMapContainer.tsx` (84 lines). But the 36 `<Source>`/`<Layer>` pairs, all geometry logic and all analysis state remain in MapPage's `return`. So the *renderer* is extracted; the *layer declarations* are not.

`src/components/map/MapCanvas.tsx` (475 lines) contains **no map renderer at all** despite its name — it exports only chrome: `MapCanvasControls` (rendered `MapPage.tsx:5630`), `MapCanvasStatusOverlay`, `MapCanvasInlineControls`, `useStableDrawOrder`. Its own default export (`MapCanvas.tsx:475`) is `MapCanvasControls`.

**The zone-extraction pattern is proven four times.** `MapWorkspacePanels` (734), `MapToolsZone` (506), `MapStatusZone` (353), `MapSearchZone` (171) are all extracted and rendered from MapPage, coordinated through `MapWorkspaceContext` (439 lines). `mapLazyChrome.ts` holds 48 `React.lazy()` boundaries extracted from MapPage on 2026-11-16 and is guarded by `MapPageEagerImports.test.tsx` — a working regression seam that the expansion should preserve, not bypass.

**Two orphans confirmed true (VERIFIED):**
- `src/pages/app/map/MapCanvasZone.tsx` — 349 lines, **zero importers**. Every other mention (`src/utils/maplibreConfig.ts:18`, `src/components/map/CoreMapViewer.tsx:15`, `MapWorkspaceContext.tsx:18`) is inside a doc comment. Its own header carries the same note.
- `src/components/map/3d/MassingMetricsHUD.tsx` — 102 lines, **zero render sites anywhere**.

**Three sub-agent claims that FAILED verification and must not be propagated** (recorded so the next reader does not inherit them):
- "No component imports the context version" — **false.** `src/App.tsx:202` imports and mounts `OverlayRegistryProvider`.
- "`usePlanningOverlays`, `useRadiusAnalysis`, `useSimilarParcels`, `useDrawingAuthoring`, `planningOverlayLoader` have no importers" — **false.** All five are imported by MapPage (`MapPage.tsx:498–501`, and the loader via `usePlanningOverlays.ts`).
- "115 `useState` / 32 `useRef`" — imprecise; the direct census is 114 / 31.

**Consequence for design:** MapPage decomposition is not speculative cleanup — it is a prerequisite for touching the map surface. The extraction seam exists (`MapWorkspaceContext` + the four zones + `mapLazyChrome`), the guard test exists, and the obvious next extraction is "the map canvas and its 36 layer declarations", which the orphaned `MapCanvasZone.tsx` was already written to be.

## 6c. A reachability finding the design doc must account for (VERIFIED 2026-11-29)

Decision 1 clears `split_zoning` for configured symbology. It is worth stating plainly that this makes a layer configurable which a user **cannot currently reach**:

- `split_zoning` carries `defaultVisible: false` (registry line 860) and appears in no layer group — the zoning group in `LayerPanel.tsx` lists `zoning_dms` plus the land-use tiers, with no row for split zoning.
- It is not a member of `THEMATIC_LAYER_IDS` (`ActiveVectorLayer.tsx:101`), so even when added it renders as a flat single-symbol layer with a hardcoded `#8b5cf6` fill, not with the match-expression treatment the zoning group gets.
- The only route to it is `AddLayerDialog` (a URL or GeoJSON-file import), which requires the user to paste the `ODP_SPLIT_4` endpoint by hand.

So the whitelist unlocks a data decision ("you may re-classify this") on a surface the user cannot find. The engineering consequence is small but the product consequence is not: a cleared layer that nobody can open is indistinguishable, from the user's side, from a layer that is still blocked. The design doc must either (a) add split zoning to a discoverable group, or (b) say explicitly that the first visible slice is `erf_boundaries` only.

This also lands on top of a second debt: `split_zoning` and 9 other registry rows carry raw hex colours (`#8b5cf6`, `#f43f5e`, `#d97706`, `#3b82f6`, `#10b981`, `#64748b`) in `style` and `legend` blocks, against a design-token rule that forbids exactly that. Raw hex reaches the map canvas through these fields, so it is user-visible non-compliance rather than dead data. It is pre-existing and not caused by this expansion; a symbology programme is nonetheless the natural place to fix it.

### 6.1 Decision 1 — CLOSED 2026-11-29 (Approved-subset, product-owner confirmed)

Approach: whitelist `erf_boundaries` and `split_zoning`; hold `zoning_dms` at `restricted` pending the DM Department enquiry. Consequence recorded above: baseline zoning stays read-only until that reply lands, and a DM reply confirming the viewer restriction escalates decision 7 from "legal component" to urgent product change.

### 6.2 Decision 2 — CLOSED 2026-11-29 (New capabilities bind; existing routes stay)

The brief's "no separate route" rule binds new capabilities only. Existing full-page routes stay. This resolves the contradiction flagged in §5 without un-shipping working navigation. It also settles decision 4 partially: Map Composer (Module 9, NOT FOUND) is a *new* capability with no existing route, so under this posture the question becomes "does it need its own route at all, or does it belong in a drawer or a print surface already present?" The answer follows from what it is (see the design doc).

### 6.3 Decision 3 — CLOSED 2026-11-29 (Prerequisite decomposition)

MapPage decomposition is a prerequisite, done in `src/pages/app/map/` zones following the pattern already proven four times (MapCanvasZone, MapToolsZone, MapStatusZone, MapSearchZone). Consequence: the styling slice cannot start until the extraction lands and the gates are green. Consequence recorded for planning: the branch already carries 22 dirty entries from concurrent work by another agent — any extraction must be rebased late and diffed against the newest HEAD, not the HEAD this document recorded.

### 6.4 Decision 4 — CLOSED 2026-11-29 (erf_boundaries only for the first slice)

The first visible slice is `erf_boundaries` alone. `split_zoning` is cleared in the registry and stays unreachable in the UI. Rationale accepted: a cleared layer no user can open is indistinguishable, from the user's side, from a blocked one — so the slice earns nothing from clearing it until it also earns a discoverable entry. `split_zoning`'s three reachability gaps (§6c) queue it behind the slice rather than widening it.

**This also sets the acceptance bar for the first slice.** "Cadastral symbology is configurable and persists" is testable; "zoning symbology is configurable" is not reachable.

### 6.0 Where this document's decisions now live (added 2026-11-30)

The four closed decisions above are carried into the implementation design at
`docs/superpowers/specs/2026-11-30-cadastral-symbology-and-map-furniture-design.md`. That document
supersedes this one for anything past phase 0: it sizes Stage 1 against the measured decomposition
gap (§3 of the design doc), records two corrections to §6c found on a deeper source read, and holds
the acceptance gates. Read the design doc before acting on anything in this file.

Two corrections the design doc records, both VERIFIED 2026-11-30 against `ActiveVectorLayer.tsx`:

1. **`THEMATIC_LAYER_IDS` is the wrong reachability test.** Both `erf_boundaries` and
   `split_zoning` are absent from it (`ActiveVectorLayer.tsx:101`), so using its membership as a
   proxy for "can a user open this layer" was wrong. `erf_boundaries` is reachable (group rows at
   `LayerPanel.tsx:638` and `:1287`, `defaultVisible: true`) and renders on the *cadastre* branch
   (`ActiveVectorLayer.tsx:517`, `:654`), not the zoning `match` branch. `split_zoning` is
   unreachable and flat. The reachability conclusion for split zoning stands; the reason changes.
2. **The rights gate is enforced twice, not once.** `SymbologyPanel.tsx:652` gates the editor and
   `ActiveVectorLayer.tsx:338-350` independently gates the renderer. One data change satisfies
   both, but the whitelist test must cover the renderer path — it silently falls back to the
   published palette with only a `console.warn`.

## 7. Architectural invariants the expansion must not break (VERIFIED)

These are discovered constraints, not preferences. Each was verified in the current source.

1. **No imperative mutation of paint.** `setPaintProperty` appears **nowhere** in `src/`. `setLayoutProperty` appears only twice, both on landing-page maps (`TerrainHeroMap.tsx:583`, `cinematic/CinematicMapCanvas.tsx:119`, layer visibility only). `setFilter` appears four times, all suburb-vector hover predicates. Symbology reaches the canvas purely as declarative `<Layer paint={…}>` expressions built by `ActiveVectorLayer.tsx` from `layerSymbologyStore` configs. **A new styling path must not introduce an imperative one.**
2. **The symbology loop is closed and single-path.** `SymbologyPanel.tsx` (editor) → `layerSymbologyStore` (bridge) → `ActiveVectorLayer.tsx` (expression builder, 884 lines) → `SymbologyLegend.tsx` + `src/services/legendService.ts` (legend). `MapPage.tsx:593` reads the configs and injects them at `MapPage.tsx:5154` as `symbologyConfig={layerSymbologyConfigs[layer.id]}`. There is exactly one correct hook: `MapPage` → `ActiveVectorLayer`.
3. **`mapOverlayRegistry.ts` is not a registry.** Despite the name it is a 223-line file of static GeoJSON fixtures (SR1/GR2/GB1 zonation, land use, heritage HPO, D3 heat buffer). A second name collision with the real registries, alongside the `OverlayRegistryContext` overlap.
4. **`MapCanvasZone.tsx` and `MassingMetricsHUD.tsx` are already dead.** Either revive them deliberately or leave them; do not spend programme budget deciding.
5. **The `RegistryLayerCategory` union has 20 members and a comment warning "Keep category union exactly" (`mapLayerRegistry.ts:99`).** Adding a layer category is a typed, blast-radius-limited change; adding a *renderer* is not.

## 8. What was deliberately not done

- No application code was modified.
- No dependency was added or removed.
- No database schema, migration, or persistent data was touched.
- No git history was rewritten; nothing was committed or pushed.
- No historical planning document was promoted to proof of current behaviour.
- The design document required by the next phase was **not** written: it must follow the brief's own sequence (research → design → review → approval), and the findings above change its subject materially.
