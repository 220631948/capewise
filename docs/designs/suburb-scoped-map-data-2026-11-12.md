<!--
FILE: docs/designs/suburb-scoped-map-data-2026-11-12.md
PURPOSE:
  Design for making suburb selection a real geographic scope: official suburb
  polygons from a live catalog fetch, one canonical scope owner, URL-query
  persistence, and renderer-derived thematics that reuse the existing Phase 3
  Cartography services.
LAST-VERIFIED: 2026-11-29
CHANGE NOTES:
  - 2026-11-13: EGM review (Stages 5-8) resolved; evidence artifacts live at the
    repository root (`consolidated_review_report.md`, `goldfish_review_report.md`),
    not beside this file. Post-review docs audit pass: removed a fabricated
    `SourceManager.registerRuntimeLayer` API and a non-existent
    `metadata.runtimeMounted` flag (actual registry metadata is
    `isRenderable: false, isQueryable: true`); replaced the JSX sketch with the
    real mount contract (`visible`/`bbox`/`themeKey`/`onStatusChange`); named the
    existing `onStatusChange` partial-failure mechanism instead of the
    non-existent `SuburbBoundaryErrorState`; corrected `omni:select-property`,
    `MapLegend.tsx` line range and `handleToggleLayer` citation; gave
    hover/click selection an owning file; marked the §9 paint-site counts as
    unverified.
    Recorded already-shipped components as existing work; scoped the proposal
    to the URL-persistence delta; added Alternatives Considered; named the
    single scope owner; rewrote Risks with security/scalability/composability;
    corrected the false "classification absent" claim; fixed the header and the
    index-page path.
  - 2026-11-12: Created from three read-only audits.
  - 2026-11-29: ⚠️ §2's defect premise is now STALE. Re-verified against branch
    `feat/gis-workbench-suburb-address-layers` and added §2.1: the toggle works today
    (the mounted component is `SuburbBoundaryLayer` at `MapPage.tsx:4520`, not the
    registry `sourceId` path §2 traced). §1's "toggle does nothing" must not be quoted
    as current behaviour. Surfaced three surviving defects: a write-only zombie
    `activeLayers` array in `MapWorkspaceContext.tsx:207` holding two phantom layer ids
    (`cadastre`, `zoning` are not registry ids), ward data routed into a suburb-named
    scope contract (`WARD_NAME` → `addSuburbToScope`), and zero interaction tests. The
    unresolved `cct-suburb-boundaries` sourceId gap is unchanged and separate. Full
    evidence: `docs/research/2026-11-29-gis-workbench-capability-verification.md`.
CHANGE NOTES:
  - 2026-11-13: EGM review (Stages 5-8) resolved; evidence artifacts live at the
    repository root (`consolidated_review_report.md`, `goldfish_review_report.md`),
    not beside this file. Post-review docs audit pass: removed a fabricated
    `SourceManager.registerRuntimeLayer` API and a non-existent
    `metadata.runtimeMounted` flag (actual registry metadata is
    `isRenderable: false, isQueryable: true`); replaced the JSX sketch with the
    real mount contract (`visible`/`bbox`/`themeKey`/`onStatusChange`); named the
    existing `onStatusChange` partial-failure mechanism instead of the
    non-existent `SuburbBoundaryErrorState`; corrected `omni:select-property`,
    `MapLegend.tsx` line range and `handleToggleLayer` citation; gave
    hover/click selection an owning file; marked the §9 paint-site counts as
    unverified.
    Recorded already-shipped components as existing work; scoped the proposal
    to the URL-persistence delta; added Alternatives Considered; named the
    single scope owner; rewrote Risks with security/scalability/composability;
    corrected the false "classification absent" claim; fixed the header and the
    index-page path.
  - 2026-11-12: Created from three read-only audits.
-->

# Suburb Boundaries, Selection and Scoped Map Data — Design

Status: DRAFT for approval (EGM-reviewed 2026-11-13). Date: 2026-11-12.
Branch: `fix/live-audit-remediation-2026-11-12`.

## 1. Intent

CapeWise shows a suburb layer toggle that does nothing. Selecting a suburb must become a
real geographic scope: property points, statistics and thematic layers must then represent
that suburb only, and clearing selection must restore citywide scope without disturbing
anything else. ArcGIS Pro and ArcGIS Urban are the functional reference for behaviour only
(clean-room; no proprietary code, assets or branding).

## 2. Verified current behaviour (three read-only audits, 2026-11-12; re-verified 2026-11-13)

Not assumptions — each line is file:line evidence.

- `src/components/map/LayerPanel.tsx:585,592` — the suburb toggle calls `onToggleLayer`,
  prop-threaded from `src/pages/app/MapPage.tsx:4101` as `handleToggleLayer`, which mutates
  MapPage-local state (`MapPage.tsx:1908,1922`).
- `src/pages/app/map/MapWorkspaceContext.tsx:207-209` — a *different* `activeLayers` array,
  initialised to `["cadastre","zoning","suburb_boundaries"]`, is what the workspace holds.
- The array that reaches the map is built at `MapPage.tsx:1941-1943` from the MapPage-local
  array and handed to `SourceManager` at `MapPage.tsx:4639`. The context array never
  contributes, so `suburb_boundaries` is written and dropped.
- `src/registry/mapLayerRegistry.ts:279-298` declares the layer with `sourceId`
  `coct-suburb-boundaries`, but no source contract with that id exists in any
  `src/sources/*.ts`; `SourceManager.tsx:96-127` iterates only the sources it is given, so
  the layer could not render even if the id arrived.
- `src/components/map/SuburbLayer.tsx` is a complete implementation (dissolve, fill, line,
  symbol label at minzoom 11, `feature-state` hover/selection, `capewise:suburb-selected`
  event, full cleanup) that is mounted only from `src/pages/app/map/MapCanvasZone.tsx`,
  which has zero importers. MapPage inlines its own `<Map>`.
- That implementation derives polygons by turf-unioning the parcel store on the `suburb`
  string, not from official suburb geometry.
- `src/hooks/useGeographicScope.ts:81-148` is the existing scope owner (`activeSuburbs`,
  `addSuburb`, `removeSuburb`, `clearScope`, `isCitywide`, per-suburb result cache). It
  holds scope in component-local `useState` — no URL, no persistence.
- At audit time the only renderer patterns were the zoning unique-value domain
  (`src/components/map/ThematicStyles.ts:73`) and flat per-layer paint
  (`src/components/map/ActiveVectorLayer.tsx:370-383`). Since the audit, Phase 3
  Cartography added `src/services/classificationService.ts`,
  `src/services/graduatedColoursRendererService.ts` and `src/services/legendService.ts`
  (see §6.4).
- Classification mathematics is no longer absent: jenks (natural breaks), quantile,
  equal-interval, geometric-interval, standard-deviation and manual classification all
  exist in `src/services/classificationService.ts` (`calculateBreaks`, `getClassIndex`,
  `formatBreakLabel`). At audit time (three read-only audits, 2026-11-12) they were absent.
- `src/components/map/MapLegend.tsx:223-336` lists 15 hardcoded layer groups; a layer
  outside that list has no legend. The declared `gradient` legend type
  (`src/registry/mapLayerRegistry.ts:143`) is never rendered. Text drift exists:
  `MapLegend.tsx:231-233` says fill-opacity 0.06 where the paint is 0.12.
- `src/components/map/CadastreDataTableModal.tsx` is a capable attribute table
  (sort, per-column filter, virtualisation over 500 rows, export). Map→table selection does
  not exist; table→map is wired — MapPage registers `omni:select-property` at
  `src/pages/app/MapPage.tsx:2968` with `handleOmniSelect` (`:2957-2967`), which selects
  the erf, zooms and opens the drawer.
- `src/components/suburb/SuburbChoroplethLayer.tsx:119-121` emits a synthetic
  `{"type":"Point","coordinates":[0,0]}` feature when geometry is missing.
- `src/pages/app/SuburbIndexPage.tsx` fetches `GET /api/suburbs`, which no handler
  serves, and is not routed in `src/App.tsx`.
- PostGIS is dormant: no `ST_*` call in application code. No server-side spatial filter
  endpoint exists. The reusable spatial client is `queryOpenDatasetGeoJson`
  (`src/services/openDataCatalogService.ts`), building an ArcGIS geometry envelope with
  `spatialRel=esriSpatialRelIntersects` and `inSR=4326`, reached through `/api/proxy` — the
  allowlisted proxy route that forwards those requests to the ArcGIS FeatureServer.

### 2.1 Re-verification on 2026-11-29 — §2's defect premise is now STALE

Re-read against branch `feat/gis-workbench-suburb-address-layers`. The full evidence
register is `docs/research/2026-11-29-gis-workbench-capability-verification.md`.

Structural claim — **confirmed**: two independent `activeLayers` arrays exist
(`MapPage.tsx:1939` and `MapWorkspaceContext.tsx:207`).

Consequence claim — **no longer reproducible**. The toggle works end to end today:

- `<MapWorkspaceProvider>` at `MapPage.tsx:3876` is instantiated with no props, so the
  context array is never bridged — but no component reads it either. `MapStatusZone`
  (`:80,113,143-150`), `MapToolsZone` (`:154-163`), `UnifiedMapControlStack`
  (`:168,223`) and `MapWorkspacePanels` all receive `activeLayers` as a **prop** and call
  `useMapWorkspace()` only for `rightOffset` / `showSpatialBuilder`.
- The mounted layer is `<SuburbBoundaryLayer visible={activeLayers.includes('suburb_boundaries')} ...>`
  at `MapPage.tsx:4520`, reading MapPage's own array — **not** the registry `sourceId`
  path §2 traces through `SourceManager`.

Two of §2's citations are superseded by the current mount path, and one is a
mis-transcription: `coct-suburb-boundaries` appears nowhere in the tree; the registry
declares `cct-suburb-boundaries` (`mapLayerRegistry.ts:297`), which still has **no**
resolving source contract. That gap is real and remains open, but it is a separate
concern from the toggle.

Three defects survive re-verification and are in scope for this design:

1. **A write-only zombie array.** `MapWorkspaceContext.tsx:207` defaults to
   `["cadastre","zoning","suburb_boundaries"]`. Neither `cadastre` nor `zoning` is a
   registry id — the real ids are `erf_boundaries` (`mapLayerRegistry.ts:207`) and
   `zoning_dms` (`:352`). The array is read by nothing and disagrees with MapPage's real
   default. Do not build on it.
2. **Ward data under a suburb contract.** `SuburbBoundaryLayer` renders the CoCT **Wards**
   FeatureServer (`ODP_SPLIT_5/FeatureServer/6`, "118 wards" per
   `mapLayerRegistry.ts:289-298`) and routes `props.WARD_NAME` into
   `addSuburbToScope()` (`geographicScopeStore.ts:49`) while publishing a `suburbName`
   field in `capewise:suburb-selected`. This is the real threat to the Rondebosch
   acceptance example.
3. **Zero interaction tests.** All 8 tests in
   `src/components/map/__tests__/SuburbBoundaryLayer.test.ts` cover geometry validation
   and one cold-start default string match. There is no hover, no click, and no
   scope-propagation coverage.

**Therefore §1's premise "CapeWise shows a suburb layer toggle that does nothing" is
false for the toggle itself and must not be quoted as current behaviour.** The accurate
current statement is: *the toggle works; the value it feeds into geographic scope is a
ward name presented as a suburb, the scope store has no consumer contract for that
distinction, and no test exercises the interaction.*

## 3. Goals and non-goals

Goals:

- The suburb toggle toggles the suburb layer.
- Official suburb polygons render by default, independently of every other toggle.
- Hover highlights and names; click selects by stable canonical id.
- Selection composes as `geographic scope AND attribute filters AND analysis filters`,
  applied client-side as visual filtering — not as an authorization boundary (§4).
- Clear selection restores citywide scope, leaving unrelated preferences untouched.
- Renderers for single-symbol, unique-values and graduated-colour, with classification,
  built on the existing renderer/legend services.
- A renderer-derived legend that cannot drift from the paint.
- Everything new reads design tokens; no raw hex in new map paint.

Non-goals:

- No server-side spatial SQL. PostGIS stays dormant this campaign.
- No server-side authorization enforcement of suburb scope; scope is visual filtering only
  and must never widen visible parcels (§8).
- No synthetic or approximate substitute geometry where official geometry was requested.
- No migration of the pre-existing raw-hex paint sites or the forbidden Tailwind classes in
  existing map components (tracked as debt; see §9).
- No build of the suburb comparison dashboard route (suburbs index page).
- No PostGIS provisioning, no schema change, no deployment.

## 4. Decisions taken by the owner (2026-11-12; reviewed 2026-11-13)

| Decision | Choice |
| --- | --- |
| Suburb polygon geometry | Live fetch through the existing catalog client and `/api/proxy` |
| Filtering substrate | Hybrid as originally chosen: server route for large datasets, client for on-screen geometry |
| Property points | Both CoCT parcels and Firestore overlays, labelled by source |
| Null-Island placeholder and orphaned route | Fix both now |
| Suburb layer strategy | `SuburbBoundaryLayer.tsx` exists and is mounted; retire the dead `SuburbLayer.tsx` prototype |
| Scope owner | `src/hooks/useGeographicScope.ts` is the single canonical scope owner; new work is URL-query persistence only |
| Scope authority | Client-side visual filtering only this campaign (not an authorization boundary); server-side enforcement deferred while PostGIS is dormant |
| Feature naming | One owner for suburb boundaries; the valuation-anomaly layer keeps its own identity |
| Token compliance | New code is token-based, plus legend truthfulness is repaired |
| Fetch failure | Error state, no synthetic fallback |

## 5. Alternatives considered

Per the Feature Specification Standard, each major decision was evaluated against viable
alternatives; the trade-offs below are why the chosen option won.

| Decision | Alternative | Why rejected |
| --- | --- | --- |
| Geometry source | Derive polygons by turf-unioning the parcel store (the `SuburbLayer.tsx` approach) | Produces approximate boundaries from parcel dissolves, not official municipality geometry; was mounted only from dead code. Rejected: data truth — a plausible-looking boundary that is not a boundary. |
| Geometry source | Register a tile-style source contract in `src/sources/*.ts` and let `SourceManager` mount it | Would require a tile endpoint that does not exist for runtime-fetched GeoJSON; `SourceManager.tsx:96-127` gates on top-level `isRenderable && mapLibreSource`, so a contract with neither keys leaves the layer inactive. Rejected: registry precedent for `mapLibreSource: null` (`CctSources.ts`) already documents imperative mounting for exactly this case. |
| Scope storage | URL query state (`?suburb=…`) | **Chosen** — survives reload, shareable, no store wiring; cost is router sync (debounced ≥2000ms, matching `useMapSessionPersistence`). |
| Scope storage | Zustand store | Larger change: new store, providers, tests, for persistence `useMapSessionPersistence` already gives for other map state. Rejected: unneeded machinery. |
| Scope storage | Component-local `useState` (current state) | Unreloadable and unshareable; fails acceptance criterion 3 (scope must survive reload). Rejected. |
| Scope owner | New scope layer / component in MapPage | `useGeographicScope.ts` already exposes `activeSuburbs`/`addSuburb`/`clearScope` and is consumed by `GeographicScopeBar`, `DevelopmentCapacityCard`, and `developmentCapacityAnalysisService`. Rejected: duplicate owner; the second `activeLayers` owner is already the root defect. |
| Classification and renderers | New classification / renderer / legend modules | `src/services/classificationService.ts`, `graduatedColoursRendererService.ts` and `legendService.ts` already implement all six classification methods, paint expressions, and a renderer-derived legend. Rejected: two implementation paths for one behaviour; reuse instead. |

## 6. Architecture

### 6.1 Layer and source

`src/components/map/SuburbBoundaryLayer.tsx` (present, lazy-imported at `MapPage.tsx:389`
and rendered behind `activeLayers.includes('suburb_boundaries')` in its own `<Suspense>`)
renders fill, line and a symbol label layer, mounted from MapPage's own `<Map>` block. Its
geometry comes from a live catalog fetch through `/api/proxy`, never from the parcel store.

The actual mount in `MapPage.tsx:4692-4698` (verified against the shipped code):

```tsx
{activeLayers.includes('suburb_boundaries') && (
  <Suspense fallback={null}>
    <SuburbBoundaryLayer
      visible={activeLayers.includes('suburb_boundaries')}
      bbox={viewportBBox}
      themeKey={mapTheme}
    />
  </Suspense>
)}
```

The prop contract is the shipped `SuburbBoundaryLayerProps`
(`src/components/map/SuburbBoundaryLayer.tsx:77-84`): `visible`, optional `bbox`
(`[minLng, minLat, maxLng, maxLat]`, EPSG:4326), optional `themeKey`, optional
`onStatusChange`. Layer visibility is driven directly by the `activeLayers` array, not by
`SourceManager` activity. No `registerRuntimeLayer` API exists and no `runtimeMounted` flag
is read by anything — neither is required for the layer to render, and inventing them would
be dead code.

No static source contract is registered, by design: runtime-fetched GeoJSON is mounted
imperatively by its own component, matching the existing CoCT sources that ship
`mapLibreSource: null` and `mapLibreLayers: []`. The registry entry at
`src/registry/mapLayerRegistry.ts:279-298` declares
`metadata.isRenderable: false, metadata.isQueryable: true` — the exact queryable-only
pattern this section prescribes; `metadata.isRenderable` is enforced by
`getAllVectorLayerConfigs()`, which drops such layers from the generic vector path, while
`SourceManager.tsx:96-127` reads the top-level source fields instead.
Discoverability by legend, persistence and toggle comes from the registry id
(`coct-suburb-boundaries`) plus the `activeLayers` array, both of which already flow.

### 6.2 One state owner

`src/hooks/useGeographicScope.ts` is the single canonical scope owner
(`activeSuburbs`, `addSuburb`, `removeSuburb`, `clearScope`, `isCitywide`, per-suburb result
cache). Scope is separate from layer visibility.

`src/pages/app/MapPage.tsx` is the single canonical owner of the `activeLayers` array that
feeds `SourceManager`. The toggle (in `LayerPanel.tsx`) writes to this array only.
`src/pages/app/map/MapWorkspaceContext.tsx` is a **consumer**, not an owner: it reads the
canonical `activeLayers` from MapPage via context and re-renders; it does not maintain an
independent copy. Canonicalisation (suburb ids trimmed, lower-cased, deduplicated) runs on
every write to MapPage's array, so the id that reaches `SourceManager` is always the id the
toggle wrote. Toggling visibility never clears scope.

### 6.3 Geographic scope

`useGeographicScope.ts` already owns in-memory scope; the new work is URL-query
persistence only, handled by `useSuburbScope` (a thin hook wrapping
`useGeographicScope`):

- `useSuburbScope` parses `?suburb=…` from `useSearchParams` on mount, comma-separated
  canonical ids for multiple suburbs, validates against known suburb ids; unknown or
  invalid ids produce an empty scope, not a citywide result.
- Writes are debounced ≥2000ms, matching the `useMapSessionPersistence` precedent.
- Synchronisation is single-path: URL ↔ `useGeographicScope` state via `useSuburbScope`;
  `SourceManager` layer ids are never written by scope.
- Composition (scope AND attribute AND analysis filters) is evaluated where parcels are
  drawn, as visual filtering only (§4).

### 6.4 Renderers and classification

Reuse the existing Phase 3 Cartography services instead of building new ones:

- `src/services/classificationService.ts` — `calculateBreaks`, `getClassIndex`,
  `formatBreakLabel`; jenks/natural-breaks, quantile, equal-interval, geometric-interval,
  standard-deviation, manual.
- `src/services/graduatedColoursRendererService.ts` — `buildStepExpression`,
  `buildMatchExpression`, `buildInterpolateExpression`, `GraduatedColoursRenderer`
  (`getPaint`, `getLegendItems`).
- `src/services/legendService.ts` — `LegendService` builds legend descriptors from renderer
  classification breaks and colours.

The truthful-legend mechanism is already structural: legend labels and colours derive from
the same breaks and colours that build the paint, so legend drift is impossible. The zoning
unique-value pattern in `ThematicStyles.ts` proves the same invariant for unique values and
extends rather than breaks. Remaining work: define the per-layer renderer description object
consumed by these services, and replace the hardcoded groups in `MapLegend.tsx:223-336` with
renderer-driven legend entries. Known-value classification fixtures go in
`src/services/__tests__/classification.fixtures.test.ts` (new), one fixture per method.

### 6.5 Failure handling

A failed, truncated or over-limit fetch renders no polygons. The shipped layer reports
every load outcome through its `onStatusChange(status, detail)` callback
(`src/components/map/SuburbBoundaryLayer.tsx:83,136-139,176-187`), emitting
`'idle' | 'loading' | 'ready' | 'partial' | 'empty' | 'error'`
(:69-75) with `featureCount`/`message` detail. The new work is the host-side renderer of
those statuses: a named partial-failure banner (with a `Retry` control that re-mounts the
layer) driven by `onStatusChange`. No `SuburbBoundaryErrorState` component exists today and
none is assumed to. No synthetic geometry is substituted —
`SuburbChoroplethLayer.tsx:119-121`'s existing `{"type":"Point","coordinates":[0,0]}`
fallback is removed (§7 Modified). No `[0,0]` coordinate is ever emitted by this layer.

## 7. Files

Already present: `src/components/map/SuburbBoundaryLayer.tsx` (mounted, renders
fill/line/symbol + fetch/status plumbing; **no pointer interaction yet**);
`src/services/classificationService.ts`, `src/services/graduatedColoursRendererService.ts`,
`src/services/legendService.ts`; `src/hooks/useGeographicScope.ts` and
`src/components/map/GeographicScopeBar.tsx` (scope owner and scope UI, already wired).

New: `src/services/__tests__/classification.fixtures.test.ts`; renderer/legend wiring tests
alongside.

Modified:
- `src/pages/app/MapPage.tsx` — single canonical owner of the `activeLayers` array that
  feeds `SourceManager`; keep `SuburbBoundaryLayer` default-on; imperative mount code
  (§6.1); render the partial-failure banner from `onStatusChange` (§6.5); pass the
  canonical suburb id down to the layer; interactive layer ids.
- `src/components/map/SuburbBoundaryLayer.tsx` — **owns goals §3 and acceptance criteria
  2-3** (hover + click): add `feature-state` hover highlight and a name readout, plus a
  click handler that selects by stable canonical id into `useGeographicScope.addSuburb`
  and reflects the scope in the URL. The shipped component today has no pointer handlers;
  without this change those acceptance criteria have no owning file.
- `src/hooks/useGeographicScope.ts` — add URL-query persistence via `useSuburbScope`
  (§6.3).
- `src/hooks/useSuburbScope.ts` (new) — thin hook wrapping `useGeographicScope` for
  `?suburb=` read/validate on mount (§6.3).
- `src/registry/mapLayerRegistry.ts` — renderer fields for the renderer-derived legend.
  No source-contract change and no metadata change: `metadata.isRenderable: false`,
  `metadata.isQueryable: true` (:297) already record the queryable-only pattern and stay
  as they are (§6.1).
- `src/components/map/MapLegend.tsx` — renderer-driven legend replacing the 15 hardcoded
  groups in the `:223-336` list.
- `src/components/map/LayerPanel.tsx` — toggle writes to MapPage's canonical `activeLayers`
  array only.
- `src/pages/app/map/MapWorkspaceContext.tsx` — consumer only; reads canonical
  `activeLayers` from MapPage via context, no independent copy (§6.2).
- `src/components/map/GeographicScopeBar.tsx` — URL back/forward wiring on top of the
  existing scope UI.
- `src/components/suburb/SuburbChoroplethLayer.tsx` — remove the synthetic `[0,0]`
  feature (§6.5).

Deleted, only after their replacements are mounted and green:
`src/pages/app/map/MapCanvasZone.tsx`, `src/components/map/SuburbLayer.tsx`. `useGeographicScope.ts` is retained and extended, not deleted; its live importers
(`src/components/map/GeographicScopeBar.tsx:41`,
`src/components/planning/DevelopmentCapacityCard.tsx:48`,
`src/services/planning/developmentCapacityAnalysisService.ts:63`) stay valid without
migration.

## 8. Risks

- Two `activeLayers` owners mean a partial fix can look correct while still dead; the toggle
  test must assert the id reaches `SourceManager`, not merely that state changed.
- `SuburbScanLayer` and suburb boundaries share the word "suburb" in UI and ids, so a reader
  can easily conflate them; naming must stay explicit.
- The attribute table's virtualisation hides rows from the DOM, so map→table sync needs the
  table scrolled and the row present before it can be observed.
- Playwright here launches Chromium with `--disable-gpu`, so WebGL output cannot be asserted;
  verification must read source data, layer state and feature counts through the page rather
  than pixels.
- Security: suburb scope is client-side visual filtering and is not an authorization
  boundary. Authentication ≠ authorization: a URL-settable `?suburb=…` must not widen visible
  parcels. Scope composes as an AND with existing auth/tenancy filters — it may only
  narrow. URL parameters are validated against the canonical id list before use (§8 risks
  scored in the review: unvalidated input reaching query construction).
- Scalability: the suburb geometry fetch envelope is capped
  (`MAX_FEATURE_REQUEST = 2000` in `SuburbBoundaryLayer.tsx`); beyond the envelope ArcGIS
  sets `exceededTransferLimit`, which must surface as a truncation/partial state, never
  silence. Property-point queries filtered client-side need a bounded parcel download and
  pagination, not a 900k-feature fetch.
- `/api/proxy` forwards ArcGIS requests; every debounced viewport change can refetch
  geometry, so pan/zoom QPS against the municipal FeatureServer must be budgeted
  (`useDebouncedValue`, 400ms, already in the layer).
- Composability failure modes: scope AND attribute AND analysis filters. An empty
  intersection must produce a named empty state, and a filter referencing a field absent
  from the current scope must never silently drop the scope constraint (acceptance
  criterion 5).
- No cross-session cache for suburb geometry; refresh re-fetches. Accepted cost; the last
  scope id persists via `useMapSessionPersistence`.

## 9. Logged debt, explicitly not this campaign

Unverified 2026-11-12 estimates, not re-derived since: roughly forty raw-hex paint sites
across `src/components/map/ActiveVectorLayer.tsx`, `src/pages/app/MapPage.tsx`,
`src/pages/app/map/mapOverlayRegistry.ts`, `src/components/map/SuburbLayer.tsx`,
`src/components/map/SuburbScanLayer.tsx`, `src/components/map/DrawControl.tsx`,
`src/components/suburb/SuburbChoroplethLayer.tsx` and
`src/components/neighborhood/NeighborhoodMapLayers.tsx`; 167 forbidden Tailwind classes in
`src/components/map/**` and `src/pages/app/map/**`;
`src/components/map/EnvironmentalLegend.tsx` static scale labels that read no paint; the
suburb comparison dashboard endpoint and route.

## 10. Acceptance criteria

1. The suburb toggle turns the suburb layer on and off, verified against the rendered layer
   list, not against a React state value.
2. Default state shows suburb polygons with no interaction.
3. Hover highlights and shows a name; click selects and the scope is reflected in the URL.
4. With one suburb selected, a property-point query returns only parcels whose suburb field
   matches — asserted against the response body, never against polygon colour.
5. Composition: a suburb scope plus an attribute filter returns the intersection, and the
   suburb constraint is not dropped.
6. Clearing selection returns citywide counts while other preferences persist.
7. Selecting invalid or unknown suburb ids produces an empty state, not an error or a
   citywide result.
8. A failed geometry fetch shows a partial-failure state and emits no `[0,0]` coordinate.
9. Each classification method produces class breaks asserted against the known-value
   fixtures in `src/services/__tests__/classification.fixtures.test.ts`.
10. The legend matches the renderer it was given, including gradient stops.
11. Gates: `npx tsc --noEmit`, `npx eslint "src/" --quiet`, `npm run test:quality`,
    `npm run build` all green, output tails recorded.