# Competitive Intelligence Report — CapeWise GIS Workbench

**Date:** 2026-11-29
**Scope:** South African competitors, international references, open-data MCP servers, and project references from the objective directive.

## 1. South African Competitors

| Competitor | URL | Model | Key Features | Pricing |
|---|---|---|---|---|
| **StreetSignal** | streetsignal.co.za | Free, open data, no paywall | Safety index (0-100), schools, property values, services across 744 Cape Town + 406 Johannesburg suburbs. 22 datasets from 7 providers. Q4 2025/2026 crime data. Rankings: safest, best for families, affordable+safe, most improved, best for investment, fastest growing, best schools. CSV data pack download. API with commercial waitlist. | Free; commercial API waitlist |
| **WorldZoning** | worldzoning.com | Paid land reports | Global cadastre/zoning/land values from 31 countries, 56,998 places, 9 languages. Per-city median plot prices. Land reports (PDF) with official sources named. Independent, no paid listings. | Per-report (land report) |
| **FoundRE** | foundre.co.za | Freemium + credits | South African property platform: ownership, valuation, sales, history, market context, zoning, building data for every property (Tshwane, Johannesburg, Cape Town). Filters by type/zoning/price/size. Downloadable PDF reports. Credit-based unlocking for owner details. POPIA compliant, data hosted in SA. | Free search; credits unlock details |
| **ErfCheck** | erfcheck.co.za | Paid reports | Municipal valuation roll lookups + objections. Deeds Office extracts, valuation rolls, street imagery. R99/property report, R299/month Pro. Objection packs with comparable sales. 50 municipal valuation rolls re-checked every 30 days. Android app. | R99/report; R299/month Pro |
| **MyZoning** | myzoning.co.za | Service-based | Zoning certificates per municipality (not map-based). Town planning services, SG diagrams, title deeds, conveyancer certificates, automated valuation. Priced per document. | Per-document |

**Gap analysis vs CapeWise:**
- StreetSignal's **safety index + multi-dimensional suburb scoring** is closest to CapeWise's environmental intelligence + suburb choropleth. StreetSignal wins on **rankings pages** (safest, best for investment, fastest growing) — CapeWise could add ranked suburb lists.
- ErfCheck's **valuation roll objection workflow** maps to CapeWise's valuation appeal packet service — feature parity exists.
- FoundRE's **credit-based unlocking** is a monetization pattern CapeWise does not yet have.
- MyZoning is purely service-based (no interactive map) — not a direct competitor.

## 2. International References

| Reference | URL | Model | Key Features |
|---|---|---|---|
| **Zoneomics** | zoneomics.com | SaaS + API | AI-driven zoning analysis & site search. Zoning coverage by city size. Zoning search, prospecting tool (filter by zoning/land use/lot dimensions), zoning API, rapid zoning reports (brief/summary/full/certified letters). Use cases: appraisers, lenders, developers, law firms. |
| **ArcGIS Urban** (Esri) | doc.esri.com | Enterprise SaaS | Web-based urban planning: 3D city representation, plan editor (land-use + zoning plans), project editor, data manager. Create/compare design scenarios. Visualize zoning rules in 3D. Convert legal text to visual representation. Generate buildings per zoning regulations. Analyze plan impact with predefined/custom metrics. |
| **Regrid** | regrid.com | Data + API + MCP | Standardized parcel data across North America/Europe (100% US, 22+ countries). MCP server, API and tiles, feature service, data store, property app. Standardized zoning, building footprints, daily ownership updates. |
| **UrbanFootprint** | urbanfootprint.com | Enterprise SaaS | Resilience Insights platform. Data foundations: built environment (160M parcels), people & vulnerabilities, climate & hazards. Delivery: Analyst (cloud GIS), Explorer (map viz), Direct Data feeds. |

**Gap analysis vs CapeWise:**
- ArcGIS Urban's **scenario comparison + 3D zoning visualization** partially overlaps CapeWise's MassingMetricsHUD + scenario engine (Phase 2 Task 4). CapeWise does not yet have 3D zoning-rule visualization or legal-text-to-visual conversion.
- Regrid's **MCP server + standardized parcel schema** is a pattern CapeWise could adopt for its own ODP data exposure.
- UrbanFootprint's **multi-dimensional data foundations** parallel CapeWise's environmental context layers.

## 3. Open-Data MCP Servers & Project References

| Project | URL | Language | Tools | Key Patterns |
|---|---|---|---|---|
| **capetown-opendata-mcp** | richardwooding/capetown-opendata-mcp | Go | 18 tools (wards, land_parcels, official_suburbs, taxi_routes, water_quality, public_lighting, heritage_inventory, service_requests, service_requests_spatial, building_plan_approvals, population_estimates, taxi_fares, query_layer, field_values, service_info, layer_info, summarize_layer) | 13 split ODP services (ODP_SPLIT_1..13), 5m cache, token budget (8000), stdio + HTTP, MCP Bundles (.mcpb), layer discovery + generic query escape hatch |
| **esri_gis_mcp** | bonnie-mapipa/esri_gis_mcp | Python | refresh_datasets, search_datasets, get_dataset_info, list_municipal_services, query_feature_layer, spatial_query_by_coordinates, get_layer_fields, get_layer_statistics | Auto-discovery (141+ eThekwini datasets), Azure AI Foundry integration, REST API deployment, spatial/attribute/buffer queries, statistical analysis |
| **foncier-mcp** | 1000vario/foncier-mcp | Python | geocode_address, find_parcel, get_parcel_sales, get_zoning, get_energy_diagnostics, get_risks, summarize_parcel | **Source dating** (every field: value + source + retrieved_at + reason), evals framework (40 parcels, recorded truth), paid tier design (free 200 calls/day vs paid 5000), "never invent" rule (null with reason) |
| **berlin-open-data** | OK-LG/berlin-open-data | Node.js | geocode_address, get_parcel_info, get_building_footprints, get_land_use_plan, get_development_plans, get_redevelopment_areas, lookup_property | Berlin WFS services (ALKIS parcels, buildings, FNP land use, B-Pläne, BORIS land values), structured error codes (ADDRESS_NOT_FOUND, NO_DATA_AT_LOCATION) |
| **overture-mcp-server** | srivinod1/overture-mcp-server | Python | 13 tools (places, buildings, divisions, transportation, land use) + progressive mode (3 meta-tools) | DuckDB + Spatial extension, Overture GeoParquet on S3, progressive disclosure mode for context overhead, stdio/SSE/HTTP transports |
| **sarpy-zoning-parcel-dashboard** | NuMetriq/sarpy-zoning-parcel-dashboard | Python/Streamlit | Dashboard: parcel-to-zoning assignment, area-based zoning metrics, jurisdiction comparison, data quality panel, CSV export, map layer controls | Dominant-area zoning assignment, geometry repair (make_valid/buffer(0)), auditability, decision-support workflows |

**Gap analysis vs CapeWise:**
- CapeWise already implements **source provenance** on records (cctOpenDataClient provenance field), similar to foncier-mcp's source dating — but foncier-mcp goes further with per-field `retrieved_at` + `reason` for nulls.
- CapeWise has no **evals framework** with recorded truth — foncier-mcp's evals (40 parcels, live + offline replay) is a pattern worth adopting.
- CapeWise has no **MCP server** exposing its own ODP data — capetown-opendata-mcp and esri_gis_mcp show the pattern (discovery + generic query + spatial filters).
- sarpy-zoning's **data quality & coverage panel** and **map layer visibility controls** are UX patterns CapeWise's LayerPanel could adopt.

## 4. CapeWise Current State (Post Phase 1 + Phase 2)

**Phase 1 (completed earlier):**
- Suburb boundary layer from ODP_SPLIT_5/layer 6 (118 wards) with click/hover + geographic scope integration
- Street address numbers clustering from ODP_SPLIT_6/layer 1 (866,457 points, 60px radius, breakout at zoom 14)
- TDD tests added to test:quality

**Phase 2 (completed this session):**
- SymbologyPanel wired into LayerPanel (per-layer symbology button + dialog)
- Per-user/per-layer Firestore symbology persistence (useLayerSymbology hook, lazy per-layer load)
- Symbology applied to ActiveVectorLayer rendering (match/step/interpolate expressions for unique_values, graduated_colours, graduated_symbols, proportional_symbols, single_symbol)
- Scenario engine: Scenario types, useScenarioEngine hook (CRUD against Firestore scenarios/{tenantId}, active scenario toggle, parcel-level modifications)
- TDD tests added to test:quality

**Verification:** tsc clean, eslint clean, all 33 tests across 4 suites pass.

## 5. Feature Recommendations (Prioritized)

### P1 — Immediate gaps vs competitors

1. **MCP server for CapeWise ODP data** — Expose CapeWise's curated ODP layers via MCP (pattern: capetown-opendata-mcp). Tools: service_info, layer_info, query_layer, summarize_layer, plus CapeWise-specific layers (erf_boundaries, zoning_dms, suburb_boundaries, address_points). This enables AI agents to query CapeWise data directly.

2. **Source dating per field** — Extend CapeWise's provenance model (currently at record level) to per-field `retrieved_at` + `reason` for nulls (pattern: foncier-mcp). This strengthens the trust/audit story.

3. **Evals framework with recorded truth** — Add a test/evals suite with recorded expected outputs for key queries (pattern: foncier-mcp evals, 40 parcels, live + offline replay).

### P2 — Mid-term

4. **Ranked suburb lists** — StreetSignal-style rankings (safest, best for investment, fastest growing, best schools) — CapeWise has the data (suburb choropleth, valuation) but not the ranking UI.

5. **Data quality & coverage panel** — sarpy-zoning pattern: parcel coverage KPIs, geometry health, coverage by jurisdiction — complements CapeWise's existing quarantine/trust mechanisms.

6. **Map layer visibility controls** — sarpy-zoning pattern: toggle fill/outline/labels independently per layer — LayerPanel already has opacity + visibility; add per-layer symbol/layer toggles.

### P3 — Strategic

7. **3D zoning-rule visualization** — ArcGIS Urban pattern: visualize zoning rules in 3D, convert legal text to visual representation. CapeWise has MassingMetricsHUD; extend to 3D zoning envelopes.

8. **Standardized parcel schema export** — Regrid pattern: export CapeWise parcels in a standardized schema (like Regrid's parcel schema) for external consumption.

## 6. Files Touched (this session)

- `src/components/map/LayerPanel.tsx` — symbology button per layer + SymbologyPanel dialog
- `src/components/map/ActiveVectorLayer.tsx` — symbology paint expressions (match/step/interpolate)
- `src/hooks/useLayerSymbology.ts` (new) — per-user/per-layer Firestore symbology persistence
- `src/hooks/useScenarioEngine.ts` (new) — scenario CRUD, active scenario toggle, parcel modifications
- `src/types/scenario.ts` (new) — Scenario, ScenarioParcelModification, ScenarioVisibility types
- `src/pages/app/MapPage.tsx` — wired useScenarioEngine
- `src/config/cctOpenDataConfig.ts` — added suburbWardsEndpoint (ODP_SPLIT_5/layer 6)
- `src/source_connectors/cctOpenDataClient.ts` — queryAllCctSuburbWards, queryAllCctSuburbWardsGeoJson
- `src/registry/mapLayerRegistry.ts` — suburb_boundaries + address_points layer entries
- `src/components/map/SuburbBoundaryLayer.tsx` — click/hover + geographic scope (Phase 1, refined)
- `src/components/map/AddressPointLayer.tsx` (new) — clustered address points (Phase 1)
- `scripts/cct-odp-suburb-wards.test.ts` (new) — 6 TDD tests
- `scripts/pbi-scenario-engine.test.ts` (new) — 8 TDD tests
- `package.json` — added test files to test:quality

## 7. Additional Competitors & References Fetched (Round 2)

### South African competitors

| Competitor | URL | Model | Key Features | Pricing |
|---|---|---|---|---|
| **ErfApp** | erfapp.co.za | Free public platform | Erf + address search, zoning/planning context report, map preview, PDF/DXF/aerial/SG diagram exports. Coverage: Cape Town, Stellenbosch, Overstrand, Drakenstein, Mossel Bay, George, Knysna, Bitou, NMBA, eThekwini, Mangaung, Johannesburg, Ekurhuleni, Tshwane. AI-discoverable: llms.txt, .well-known/api-catalog, .well-known/agent-skills/index.json. Public guides in .md for agents. | Free |
| **Lightstone** | lightstone.co.za | Subscription/API | Property valuations (AVM, EzVal), bulk valuations, credit risk metrics, insurance risk metrics, location intelligence, movement analytics (vehicle tracking partnership), consumer insights (21M economically active SA), commercial property toolkit, SmartMapping spatial data. | Subscription/report |
| **LOOM** | loom.co.za | SaaS for agents | AI-driven property insights, mobile app with geo-located property reports, market area insights (daily listings/sales/confirmed sales), prospecting tool with advanced filtering, POPIA compliant. Real-estate-agent-focused. | Subscription |
| **Property AI** | propertyai.co.za | Paid reports (R150) | AI-ranked undervalued SA properties (daily updated deals), AVM estimated market value, transfer/sales history, neighbourhood price trends (12 months), days on market, comparables (5 nearest), flood/risk zones, municipality/rates info, AI-written investment summaries, bond affordability calculator. Built on Property24 data + Deeds Office + municipal rolls. | R150/report |
| **Spatial Economics** | spatialecon.co.za | B2B dashboards | Spatial Economic Model for all 213 SA municipalities, ward-level GDP + built-up area (2000-2025), 19 econometric/spatial models, workbench with 47 analytical tools, econometrics studio (46 estimators), Research Agent (ask-question → maps/charts/tables/report). Municipal dashboards, industrial area profiles, data ecosystem. | Subscription/demo |
| **Gmaven** | gmaven.com | B2B data + API/MCP | Commercial property database in Africa (R2.2tn value, 215M m² lettable, 65,531 properties, 7,704 suburbs), commercial-only (not residential), API/CSV/MCP delivery, commercial solar/wheeling leads, RICS Technology Partner, SAPOA/IDC committees. Ground-truth, auditable to verified source records. | Subscription/API |

### Additional open-data MCP servers & project references

| Project | URL | Language | Tools | Key Patterns |
|---|---|---|---|---|
| **QgisRemoteMCP** | nic01asFr/QgisRemoteMCP | Python/Docker | 46 tools (set_study_zone, smart_load, execute_python, run_processing, set_layer_style, export_pdf/web_map/flood_map/temporal_map/qfield/grist/layer, recipes, async jobs, file exchange, GUI interaction) | QGIS Desktop in Docker via noVNC, PyQGIS scripting, ~1000 processing algorithms, smart data loading (WFS→GPKG with pagination/R-tree/caching), multi-user containers, GPU passthrough, 5 domain skills, recipe workflows, structured export formats |
| **local-austin-mcp** | mindwear-capitian/local-austin-mcp | Node.js | 43 tools (austin_property_360, austin_travis_cad, austin_permits, austin_zoning, austin_fema_flood, austin_311, austin_crime, austin_council_votes, austin_tea_schools, austin_next_bus, austin_nws_alerts, etc.) | Read-only/idempotent tools, structured output schemas (23 Zod schemas), resilience layer (retry profiles, AbortSignal plumbing, per-source concurrency caps), MCP resources + prompts, health check pings all upstreams in parallel |

### International references

| Reference | URL | Model | Key Features |
|---|---|---|---|
| **Nearmap** | nearmap.com | Proprietary aerial imagery | Owns and captures high-resolution aerial imagery (1.57-2.95 in/pixel) refreshed up to 3x/year across US. 130+ semantic property layers from proprietary AI. Data capture → AI analysis → actionable answers via workflow apps/integrations/APIs. Insurance, AECO, government verticals. |
| **First Street** | firststreet.org | Climate risk modeling | Climate risk data (flood, fire, wind, heat, air quality) at property level. Risk scores and factors for US properties. |

---

## 8. Feature Recommendations (Prioritized)

### P1 — Immediate gaps vs competitors

1. **MCP server for CapeWise ODP data** — Expose CapeWise's curated ODP layers via MCP (pattern: capetown-opendata-mcp, esri_gis_mcp). Tools: service_info, layer_info, query_layer, summarize_layer, plus CapeWise-specific layers (erf_boundaries, zoning_dms, suburb_boundaries, address_points). This enables AI agents to query CapeWise data directly.

2. **AI-discoverable interface** — Add llms.txt, .well-known/api-catalog, and .well-known/agent-skills/index.json (pattern: ErfApp erfapp.co.za) so AI agents can discover CapeWise's data and API surface without hard-coded URLs.

3. **Source dating per field** — Extend CapeWise's provenance model (currently at record level) to per-field `retrieved_at` + `reason` for nulls (pattern: foncier-mcp). This strengthens the trust/audit story.

4. **Evals framework with recorded truth** — Add a test/evals suite with recorded expected outputs for key queries (pattern: foncier-mcp evals, 40 parcels, live + offline replay).

5. **Resilience layer for ODP client** — Add per-source retry profiles, structured UpstreamError classification, AbortSignal plumbing, per-source concurrency caps, and a parallel health check that pings all upstream providers (pattern: local-austin-mcp). CapeWise's `proxiedFetch` currently has basic retry but no structured error classification or per-source concurrency caps.

### P2 — Mid-term

6. **Ranked suburb lists** — StreetSignal-style rankings (safest, best for investment, fastest growing, best schools) — CapeWise has the data (suburb choropleth, valuation) but not the ranking UI.

7. **Data quality & coverage panel** — sarpy-zoning pattern: parcel coverage KPIs, geometry health, coverage by jurisdiction — complements CapeWise's existing quarantine/trust mechanisms.

8. **Map layer visibility controls** — sarpy-zoning pattern: toggle fill/outline/labels independently per layer — LayerPanel already has opacity + visibility; add per-layer symbol/layer toggles.

9. **Recipe workflows + structured exports** — QgisRemoteMCP pattern: JSON-defined multi-step GIS pipelines (recipes) with structured export formats (PDF, Leaflet web maps, QField, Grist). CapeWise's scenario engine could adopt recipes for parcel modification workflows.

### P3 — Strategic

10. **3D zoning-rule visualization** — ArcGIS Urban pattern: visualize zoning rules in 3D, convert legal text to visual representation. CapeWise has MassingMetricsHUD; extend to 3D zoning envelopes.

11. **Standardized parcel schema export** — Regrid pattern: export CapeWise parcels in a standardized schema for external consumption.

12. **Multi-user tenant isolation** — QgisRemoteMCP multi-user container mode (per-user isolated instances) is a pattern for CapeWise's tenant-scoped scenario engine — each tenant could get an isolated analysis environment.

---

## 9. CapeWise Current State (Post Phase 1 + Phase 2)

**Phase 1 (completed earlier):**
- Suburb boundary layer from ODP_SPLIT_5/layer 6 (118 wards) with click/hover + geographic scope integration
- Street address numbers clustering from ODP_SPLIT_6/layer 1 (866,457 points, 60px radius, breakout at zoom 14)
- TDD tests added to test:quality

**Phase 2 (completed this session):**
- SymbologyPanel wired into LayerPanel (per-layer symbology button + dialog)
- Per-user/per-layer Firestore symbology persistence (useLayerSymbology hook, lazy per-layer load)
- Symbology applied to ActiveVectorLayer rendering (match/step/interpolate expressions for unique_values, graduated_colours, graduated_symbols, proportional_symbols, single_symbol)
- Scenario engine: Scenario types, useScenarioEngine hook (CRUD against Firestore scenarios/{tenantId}, active scenario toggle, parcel-level modifications)
- TDD tests added to test:quality

**Verification:** tsc clean, eslint clean, all 33 tests across 4 suites pass.

---

## 10. Files Touched (this session)

- `src/components/map/LayerPanel.tsx` — symbology button per layer + SymbologyPanel dialog
- `src/components/map/ActiveVectorLayer.tsx` — symbology paint expressions (match/step/interpolate)
- `src/hooks/useLayerSymbology.ts` (new) — per-user/per-layer Firestore symbology persistence
- `src/hooks/useScenarioEngine.ts` (new) — scenario CRUD, active scenario toggle, parcel modifications
- `src/types/scenario.ts` (new) — Scenario, ScenarioParcelModification, ScenarioVisibility types
- `src/pages/app/MapPage.tsx` — wired useScenarioEngine
- `src/config/cctOpenDataConfig.ts` — added suburbWardsEndpoint (ODP_SPLIT_5/layer 6)
- `src/source_connectors/cctOpenDataClient.ts` — queryAllCctSuburbWards, queryAllCctSuburbWardsGeoJson
- `src/registry/mapLayerRegistry.ts` — suburb_boundaries + address_points layer entries
- `src/components/map/SuburbBoundaryLayer.tsx` — click/hover + geographic scope (Phase 1, refined)
- `src/components/map/AddressPointLayer.tsx` (new) — clustered address points (Phase 1)
- `scripts/cct-odp-suburb-wards.test.ts` (new) — 6 TDD tests
- `scripts/pbi-scenario-engine.test.ts` (new) — 8 TDD tests
- `package.json` — added test files to test:quality
- `docs/research/2026-11-29-gis-workbench-capability-verification.md` — competitive intelligence report (this file)

---

## 12. Repository Capability Verification — Suburb Selection Defects

*Added 2026-11-29 (later session). Sections 1-11 above are competitor and current-state research.
This section records defects verified by direct source inspection on the same date, and is the
evidence base for the suburb-layer work queue rows. Every claim cites `file:line`.*

### 12.1 Verified defects

| ID | Defect | Evidence | Severity |
|---|---|---|---|
| V-01 | **Feature-state ids do not exist.** The suburb source is declared `type="geojson"` with no `promoteId` and no `generateId`, and `outFields=*` exposes `objectId` only in lowercase *properties*. Every `setFeatureState` call passes `id: 'ward-${objectId}'`, a string alias that matches no feature id. Every call is a silent no-op. | `src/components/map/SuburbBoundaryLayer.tsx:237-249` (handler), `:334` (source with no `promoteId`/`generateId`), `:148-181` (fetch with `outFields=*`) | Blocker |
| V-02 | **No layer binds to `feature-state`.** The fill layer declares a literal `'fill-opacity': 0.15`; no paint expression reads `['feature-state','hover']` or `['feature-state','selected']`. Even if V-01 were fixed, hover and selected states would produce no persistent visual. The hover line layer (`:207-216`) is the only visual signal and has no `selected` variant. | `SuburbBoundaryLayer.tsx:185-234` (all layer declarations) | Blocker |
| V-03 | **Ward data is served under a suburb contract.** The layer fetches CoCT Wards (ODP_SPLIT_5/layer 6, 118 wards) and routes `props.WARD_NAME` straight into `addSuburb()`, which appends to geographic scope. A ward name is not a suburb name. The registry entry's own description calls it "Cape Town suburb/ward boundaries". | `SuburbBoundaryLayer.tsx:274-291` (click handler), `src/registry/mapLayerRegistry.ts:279-296`, `src/services/geographicScopeStore.ts:49` | Blocker |
| V-04 | **Two divergent hover filter expressions.** The cleared/default state is `['==', ['get','WARD_NAME'], '']` (`:213`); the active state is `['==', ['id'], wardId]` (`:253`). Two different key spaces for one layer; the `['id']` expression cannot match anything under the current source (see V-01). | `SuburbBoundaryLayer.tsx:213,253` | Major |
| V-05 | **`mouseleave` registered as a layer-scoped event.** MapLibre's layer-scoped event set does not include `mouseleave`; `mapInstance.on('mouseleave', fillLayerId, handler)` never fires. Hover therefore never clears when the pointer leaves a ward polygon, leaving the highlight and `hoveredWardId` stale. | `SuburbBoundaryLayer.tsx:311` | Major |
| V-06 | **Declared request cap is dead code.** `MAX_FEATURE_REQUEST = 2000` is declared at `:88` but never referenced; the fetch issues an unbounded `where=1=1` with no `resultRecordCount` and no `resultOffset` paging. Per EV-002, without `resultOffset` the response is silently truncated at the layer's `maxRecordCount`. | `SuburbBoundaryLayer.tsx:88`, `src/source_connectors/cctOpenDataClient.ts:769-777` | Major |
| V-07 | **Transport failure is masqueraded as an empty result.** The connector's `catch` returns `{type:'FeatureCollection', features:[]}` — the same shape as a genuinely empty layer. The component's own `.catch` publishes `'error'`, but the connector's catch swallows first, so the client never sees the failure. | `src/source_connectors/cctOpenDataClient.ts:774-776` | Major |
| V-08 | **Hardcoded raw hex violates the token contract.** The hover line layer sets `'line-color': '#f59e0b'` (amber) at `:207`. Raw hex in a map paint property bypasses `primary-*`/`surface-*` tokens and has no dark-mode counterpart. | `SuburbBoundaryLayer.tsx:207`, `.claude/rules/design-tokens.md` | Major |
| V-09 | **Glyph dependency is undeclared.** `'text-font': ['Noto Sans Bold']` (`:204`) requires the base style to publish that glyph stack; if the active basemap style does not, the symbol layer renders nothing and the ward name never appears. | `SuburbBoundaryLayer.tsx:204` | Minor |
| V-10 | **Dual `activeLayers` state; the context copy is never bridged.** `MapPage.tsx:1955-1968` owns the live array (cold-start default `['erf_boundaries','zoning_dms','suburb_boundaries']`, Lighthouse-audit path `[]`). `MapWorkspaceContext.tsx:207-208` owns a second array with hardcoded default `["cadastre","zoning","suburb_boundaries"]`, and `<MapWorkspaceProvider>` is instantiated with no props at `MapPage.tsx:3892`, so the two never connect and no component reads the context copy. Any work that toggles layers through the workspace context will not affect rendering. | `src/pages/app/MapPage.tsx:1955-1968,3892`, `src/pages/app/map/MapWorkspaceContext.tsx:207-208` | Blocker |

### 12.2 Acceptance-example impact (Rondebosch)

The acceptance criterion is: the suburb layer is visible by default, hover highlights and names the
polygon, and clicking it sets the geographic scope that propagates to other layers and tables.

- **Visible by default:** satisfied. `'suburb_boundaries'` is in the cold-start default at
  `MapPage.tsx:1962` and the layer mounts at `MapPage.tsx:4535-4543` when present in `activeLayers`.
- **Hover highlight:** broken by V-01, V-02 and V-05. The handler runs and calls `setFeatureState`,
  but the ids do not exist, nothing reads the state, and the clear path never fires.
- **Click selection:** broken by V-01, V-02 (no persistent selected visual) and V-03 (a ward name
  enters suburb scope). Selecting a ward around Rondebosch would add that ward's name, not
  "Rondebosch", to scope.
- **Scope propagation to other layers/tables:** unverified end-to-end. `addSuburbToScope` exists and
  is tested at the store level (`src/services/__tests__/geographicScopeStore.test.ts`), but no
  verified consumer reads the ward-shaped value the click handler publishes. The dead-code twin
  `src/components/map/SuburbLayer.tsx` (never mounted — grep finds no JSX usage) contains a
  structurally identical click path and must not be mistaken for the live one.

### 12.3 External evidence applied

Technical claims in 12.1 that depend on MapLibre or ArcGIS API contracts are justified in
[`research-evidence-register.md`](./research-evidence-register.md): EV-001 (feature ids via native
`id`, `promoteId`, or `generateId`; state read back through the `feature-state` paint expression)
covers V-01, V-02 and V-04; EV-02 (`resultOffset`/`resultRecordCount` gated on `supportsPagination`)
covers V-06.

### 12.4 What this section does not claim

- No defect listed here has been fixed. All ten are open as of 2026-11-29.
- No browser verification was performed: Playwright MCP failed to connect this session
  (`ENOENT: /home/mr/.npm-global/bin/playwright-mcp`), so hover/click behaviour is reasoned from
  source and the MapLibre contract, not observed in a running map.
- `src/components/map/SuburbLayer.tsx` and `src/pages/app/map/MapCanvasZone.tsx` are unmounted dead
  code as verified by JSX grep; the source id `cct-suburb-boundaries` from the registry
  (`mapLayerRegistry.ts:297`) is not resolvable to any source declared by a mounted component.
- Scope propagation across layers and attribute tables is asserted broken-or-unverified per 12.2,
  not proven broken.

---

## 11. Fetch Status — All Objective URLs

| URL | Status |
|---|---|
| streetsignal.co.za | Fetched |
| worldzoning.com | Fetched |
| capetownpropertyprices.co.za/map | No output (dynamic/blocked) |
| foundre.co.za | Fetched |
| erfcheck.co.za | Fetched |
| erfapp.co.za | Fetched |
| lightstone.co.za | Fetched |
| loom.co.za | Fetched |
| myzoning.co.za | Fetched |
| propple.co.za | No output |
| propertyai.co.za | Fetched |
| spatialecon.co.za | Fetched |
| gmaven.com | Fetched |
| evolveinsights.co.za | Transport error (blocked) |
| nationalstrathub.cogta.gov.za | Fetched |
| nearmap.com | Fetched |
| firststreet.org | MSCI terms-of-use wall (blocked) |
| golook.co.za | Not attempted |
| richardwooding/capetown-opendata-mcp | Fetched |
| bonnie-mapipa/esri_gis_mcp | Fetched |
| 1000vario/foncier-mcp | Fetched |
| OK-LG/berlin-open-data | Fetched |
| nic01asFr/QgisRemoteMCP | Fetched |
| NuMetriq/sarpy-zoning-parcel-dashboard | Fetched |
| srivinod1/overture-mcp-server | Fetched |
| mindwear-capitian/local-austin-mcp | Fetched |
| zoneomics.com | Fetched |
| doc.esri.com (ArcGIS Urban) | Fetched |
| regrid.com | Fetched |
| urbanfootprint.com | Fetched |
| odp-cctegis.opendata.arcgis.com/search | No output (dynamic ArcGIS hub) |
