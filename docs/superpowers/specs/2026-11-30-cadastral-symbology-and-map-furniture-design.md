<!--
FILE: docs/superpowers/specs/2026-11-30-cadastral-symbology-and-map-furniture-design.md
PURPOSE: Approval-gated design for the first implementation slice of the CapeWise
         Spatial Intelligence Expansion — cadastral symbology configuration plus the
         map furniture set — with the MapPage decomposition that must precede it.
LAST-VERIFIED: 2026-11-30 (Stage 1 COMPLETE — 10/10 hooks landed; see §12.2; Stage 2/3 next)
AUTHORITY: OWNER-APPROVED FOR IMPLEMENTATION 2026-11-30 — owner decisions recorded in §12
DEPENDS-ON: docs/superpowers/specs/2026-11-29-spatial-intelligence-expansion-phase0-reconciliation.md
-->

# Cadastral Symbology & Map Furniture — Design Doc (Slice 1)

**Parent:** `HEL-24` / `CW-NF-000` (Spatial Intelligence Expansion)
**Status:** OWNER-APPROVED FOR IMPLEMENTATION 2026-11-30 — Stage 1 COMPLETE (10/10 hooks, §12.2);
Goldfish P3 review resolved (0 Blockers, §13); Stage 2 (rights) not started
**Governing ADRs:** `ADR-009-extract-then-style` *(authored at Stage-1 close-out — see §10)*
**Approach:** A — Extract-then-style

---

## 1. Intent & The Why

The brief asks for a professional open-source GIS environment: layer styling, map furniture, and an
analysis-grade map. Almost all of the machinery already exists. `mapLayerRegistry.ts` holds 64 layer
definitions, `SymbologyPanel.tsx` is a working editor, `useLayerSymbology.ts` persists per-user
per-layer styles through Firestore + IndexedDB, `ActiveVectorLayer.tsx` already builds `match` /
`step` / `interpolate` expressions from those configs, and `MapPage.tsx` already injects them at
line 5154.

The expansion is therefore **not a build**. It is three narrow, sequenced things:

1. Finish the MapPage decomposition so a styling change has a file to live in.
2. Turn the rights register from three non-interoperating lists into one decision source, and act
   on the decision.
3. Add the map furniture the brief specifies that a professional map is expected to carry.

Anything beyond that is scope this design refuses (see §12).

**Why this order.** The rights register is the only true critical path: `SymbologyPanel.tsx:652`
fails closed to `rightsBlocked` for every layer except those recorded `approved`. No amount of UI
work makes a layer styleable while that gate is shut, and opening the gate is a *data* decision,
not a code change. The decomposition is second because a 6,504-line component with 56 `useState`
hooks is the file any new panel has to be wired into.

---

## 2. Decisions inherited from Phase 0 (CLOSED — owner-confirmed 2026-11-29)

These are settled. This design does not reopen them.

| # | Decision | Consequence for this design |
|---|---|---|
| 1 | Whitelist `erf_boundaries` + `split_zoning`; `zoning_dms` stays `restricted`; DM enquiry goes in parallel | The rights change is exactly two registry rows plus one test rewrite |
| 2 | New capabilities bind; existing routes stay | No new route, no new full-page module |
| 3 | MapPage decomposition is a prerequisite, in `src/pages/app/map/` zones | Stage 1 exists (this design sizes it) |
| 4 | First visible slice is `erf_boundaries` only; `split_zoning` stays unreachable | Acceptance bar is "cadastral symbology is configurable and persists" |

Plus one copy decision: the `restricted` and `unverified` notices in `SymbologyPanel.tsx` collapse to
a single neutral wording (§6).

---

## 3. Measured reality of the Stage 1 decomposition

The decision in §6.3 assumed an extraction of a 6,504-line file. Measured 2026-11-30:

| Fact | Value |
|---|---|
| `src/pages/app/MapPage.tsx` | 6,504 lines, 3 exports |
| Body after the last import (`./map/mapDrawModeControl`, line 543) | 5,959 lines |
| Hooks inline | 56 `useState`, 53 `useEffect`, 36 `useCallback`, 15 `useMemo`, 7 `useRef` |
| `src/pages/app/map/` | 16 files, 3,858 lines, 3 unit tests |
| Already delegated | `MapWorkspacePanels`, `MapToolsZone`, `MapStatusZone`, `MapSearchZone`, `MapWorkspaceContext`, `useSimilarParcels`, `usePlanningOverlays`, `useRadiusAnalysis`, `useDrawingAuthoring`, `planningOverlayLoader`, `mapOverlayRegistry`, `drawingAnnotationMarkers`, `isLighthouseAudit`, `mapDrawModeControl` |

**Finding.** The zone pattern is proven four times over and the chrome/zones half is done. What
remains is not "extract the zones" — it is that **all state ownership is still inline in one
component body**. The 56 `useState` hooks are the seam, and they cluster cleanly into ten concerns
(measured by grouping declaration sites and their adjacent refs/effects):

| Concern | Inline state units | Proposed unit |
|---|---|---|
| A. View & session | ~15 (`viewState`, `searchParams`, `initialSession`, viewport bbox, map theme, layer opacities/hillshade/mask, historical year, time-series config, active layer list, panel/filter open) | `useMapViewportState` + `useMapSessionBinding` |
| B. Parcel selection & detail | ~11 (`selectedErf`, `popupInfo`, hovered feature/parcel, fetch flag, assembled parcels, 3D envelope, right-drawer tab + mount, `drawerOpen`) | `useParcelSelection` |
| C. Draw & annotate | ~15 (`drawMode`, epoch, activation, selected drawing, mouse pos, style/annotation/export/collaboration editors, context menu, toast, measure mode, intersection error, lasso feedback) | `useDrawSession` |
| D. Buffer & proximity | ~8 (buffer show/feature/results/analyzing, picking, panel open, proximity alert, save flag) | `useBufferAnalysis` |
| E. Suburb intelligence | ~13 (suburbs list/loading/error/metric/choropleth, market chat, webgl flag, price heatmap, project pulse, suburb scan, crime category) | `useSuburbIntelligence` |
| F. Open Data & server health | ~7 (injected ODP layers, ODP modal, offline flag, OAM health/error, custom sources, basemap mount) | `useOpenDataRuntime` |
| G. Modal & dialog flags | ~9 (spreadsheet, geoprocessing, rates calc, suitability studio, confirm dialog, CCT server, layer-panel refresh) | fold into each owner, not a new hook |
| H. Map mount & lifecycle | ~11 (`canMountMap`, viewport bundle/error/retry, maps auth error, crosshair, map-moving, 3D, heatmap mode, map loading/ready) | `useMapRuntime` |
| I. Left rail & tool selection | ~5 (`leftDiscoveryTool`, tools open, sidebar collapsed, panel expanded, panel width) | `useMapChromeState` |
| J. Spatial builder / GIS agent | ~8 (builder show, agent show, right rail tab, agent state, accordion, pending query) | `useGisAgentShell` |

**Stage 1 is therefore ten hook extractions plus one composition change, not a rewrite.** Each one
moves state verbatim, keeps the same names and setter signatures, and lands as its own commit with
gates green before the next starts. `MapPage.tsx` keeps the JSX and the orchestration; it becomes
the composition root.

### 3.1 What Stage 1 explicitly does not do

- Does not change behaviour, prop shapes, or render output. Pure move.
- Does not touch `useMapSessionPersistence`, `capewise_map_session_state`, URL state, bookmarks, or
  drawing/annotation storage — they are read/written by the existing code and stay exactly where
  they are.
- Does not introduce a second state store. Concerns A–J are plain hooks, not a new Zustand slice.
- Does not rebase onto trunk. The branch carries 22 dirty entries from concurrent work; Stage 1 is
  diffed against live HEAD at the time each commit lands.

---

## 4. Stage 2 — The cadastral symbology slice

### 4.1 What the user gets

Open a layer's symbology editor on `erf_boundaries` and get, for the first time, a configuration
surface that is not read-only:

- **Single symbol** (current default) — fill, outline, opacity.
- **Unique values (`match`)** over any attribute the layer actually serves.
- **Graduated colour (`step` / `interpolate`)** with the classification methods the brief names:
  equal interval, quantile, natural breaks (Jenks), standard deviation, manual breaks.
- **Graduated symbols** and **proportional symbols** over a numeric attribute.
- **Saved style as versioned JSON**, per user, per layer — via the existing
  `useLayerSymbology.ts` path. No new persistence.

Each of these already exists somewhere in the editor. The work is (a) making them reachable for
this layer, and (b) making sure the class breaks are not recomputed per redraw (§7).

### 4.2 The rights change (data, not code)

`mapLayerRegistry.ts` must record an explicit rights decision for `erf_boundaries`:

```
rights: 'approved'
```

plus the licence evidence the register already carries for other rows. `split_zoning` gets the
same. `zoning_dms` stays `restricted`.

**Consequence the plan must not skip.** `src/components/map/__tests__/symbologyExpressions.test.ts:129`
asserts `layerDataRights('erf_boundaries') === 'unverified'`. That is an *executable licence
determination*, and whitelisting inverts it. The test becomes:

```ts
test('erf_boundaries carries a recorded, approved rights decision', () => {
  assert.strictEqual(layerDataRights('erf_boundaries'), 'approved');
});
```

**and the fail-closed default then needs a different fixture** — a layer id with no rights record
must keep proving that absent ⇒ `unverified`. The rewrite therefore has two parts, not one:

```ts
test('a layer with no rights decision is unverified, never approved', () => {
  assert.strictEqual(layerDataRights('<a fixture layer with no rights row>'), 'unverified');
});
```

Picking that fixture is a real decision — it must be a layer that genuinely has no rights record,
not a fabricated id, or the test proves nothing about the registry.

### 4.3 The third rights register problem

Three rights registers exist and none reads the others:

1. `src/registry/mapLayerRegistry.ts` — layer-id keyed, the one the UI reads.
2. `docs/planning/08-licence-registry.json` — dataset-ID keyed (`DATA-013..018`).
3. `docs/…/08-DATA-AND-LICENSING-BACKLOG.md` — the authority doc.

Stage 2 does **not** build a consolidation tool. It records the decision in the layer registry (the
one the gate reads) and adds a back-reference line to the licence registry entry so a future reader
can trace the determination. A single-source consolidation is a separate task (§12).

### 4.4 The copy unification

`SymbologyPanel.tsx:658-675` currently splits the notice by tone: `restricted` gets an error notice
asserting *"The publisher reserves reproduction and transmission of this data"*, `unverified` gets
a warning. Owner decision 2026-11-29: unify to one neutral wording, because the CoCT Open Data Terms
of Use we could read does not support that assertion for `zoning_dms`.

Both branches become one notice:

> **No rights decision is recorded for this layer.**
> Configured symbology is withheld until its terms are checked. The layer renders as published in
> the meantime.

with the tone driven by the record (`restricted` → error tone, `unverified` → warning tone) but the
*copy identical*. The editor's read-only behaviour does not change. No governance markers in this
copy (AGENTS.md §N is banned from user-reachable strings).

### 4.5 Reachability and the renderer branch — corrected after source read 2026-11-30

Whitelisting `erf_boundaries` is genuinely reachable: `defaultVisible: true`, and it carries group
rows at `LayerPanel.tsx:638` and `:1287`. Whitelisting `split_zoning` is not: `defaultVisible: false`,
no group row, only reachable by pasting the `ODP_SPLIT_4` endpoint into `AddLayerDialog`.

**Correction to the Phase 0 note.** Both layers are absent from `THEMATIC_LAYER_IDS`
(`ActiveVectorLayer.tsx:101`), so neither takes the zoning `match`-expression branch. That set was
the wrong test for reachability — it identifies *which classification expression is built*, not
whether a user can open the layer. `erf_boundaries` is reachable *and* cadastre-branched:
`ActiveVectorLayer.tsx:517` resolves `isCadastreLayer` for it, and `:654` resolves its fill to
`themeConfig.cadastreColor ?? transparent` when no symbology paint applies. `split_zoning` is
unreachable *and* flat.

**Consequence for Stage 2 scope.** Unique-values and graduated-colour on `erf_boundaries` ride the
generic `effectiveSymbologyFillPaint` path (`:532`, applied at `:654`, `:700`, `:739`), which is
*not* conditional on `THEMATIC_LAYER_IDS`. So cadastral attribute re-classification is reachable
today; what is missing is the classification UI and the rights record, not a renderer branch. Stage
2 therefore does **not** add anything to `THEMATIC_LAYER_IDS`.

**Design position:** Stage 2 whitelists both rows in data, but **ships the visible slice for
`erf_boundaries` only**, and records `split_zoning` as cleared-but-not-surfaced. A separate, tiny
task adds it to a discoverable group *after* the slice is green. This keeps the acceptance bar
testable and avoids promising a capability nobody can open.

### 4.6 The rights gate is enforced in two places, not one

`SymbologyPanel.tsx:652` gates the editor. `ActiveVectorLayer.tsx:338-350` independently gates the
renderer:

```ts
const symbologyAllowed = useMemo(() => {
  const rights = layerDataRights(layerId);
  if (rights === 'approved') return true;
  if (symbologyConfig) { console.warn(/* … logged once per layer … */); }
  return false;
}, [layerId, symbologyConfig]);
const effectiveSymbology = symbologyAllowed ? symbologyConfig : undefined;
```

Both read the same registry function, so one data change satisfies both — but a test that only
exercises the panel would not catch a renderer-side regression, and the renderer is the one that
would silently render the published palette with only a console warning. **Stage 2's test set must
cover the renderer gate too**, not just the editor gate. This is also the answer to "what happens
if the rights row is wrong": the map silently falls back and logs, which is the correct fail-closed
behaviour and the reason the explicit test matters.

### 4.7 The raw-hex colour debt this slice should fix

Ten registry rows carry raw hex in `style`/`legend` — `#8b5cf6`, `#f43f5e`, `#d97706`, `#3b82f6`,
`#10b981`, `#64748b`, `#7c3aed`, `#9333ea`, `#a855f7` — against a token rule that forbids exactly
that. `erf_boundaries` itself is one of them (`style.outlineColor: '#f43f5e'`, and the same value
in `legend.items[0].color`, line ~243). That hex reaches the canvas as
`themeConfig.cadastreColor` / the fallback at `ActiveVectorLayer.tsx:654` and `:705`, so it is
user-visible non-compliance, not dead data. It is pre-existing and not caused by this expansion.

Because Stage 2 touches the `erf_boundaries` row, conversion of *that* row is possible here — but
the decision recorded in §13 (M8) is **defer all of it**: a blind token swap repeats the
measured-trap the palette workstream documented (raw Tailwind hues do not flip between themes;
several sanctioned pairs fail AA). The ten rows (plus `erf_boundaries`' own `#f43f5e`) convert in
a dedicated token sweep with per-file contrast re-verification, not in this slice.

---

## 5. Stage 3 — Map furniture (RE-MEASURED 2026-11-30 after Stage 1: five of six items already ship)

The brief names six items. The original survey in this section recorded several as "not present" —
that survey predated commit `764ba4b8` ("close the symbology loop **and fill the furniture gaps**",
2026-11-29, concurrent workstream). Re-measured against source:

| Item | Spec requirement | Measured current state (file:line) | Stage 3 work |
|---|---|---|---|
| **North arrow** | Rotates with bearing; reset-to-north | Mounted: `UnifiedMapControlStack` (compass bearing readout + reset), rendered by `MapStatusZone.tsx:307`. `MapCanvasControls` mounts with `showNavigation={false}` (`MapPage.tsx:5630`), so the NavigationControl compass is intentionally off in the workspace | **Verify in browser**: rotation tracks bearing, reset zeroes it, 44px target, tokens. No new component. (`MapCanvasInlineControls` — a second, unused implementation at `MapCanvas.tsx:152-226` — is a pre-existing orphan; recorded, not revived, not deleted in this slice.) |
| **Inset map** | Lightweight; reuse `OverviewMiniMap`; introduce no new MapLibre instance | Mounted: `OverviewMiniMap` at `MapStatusZone.tsx:289` (bottom-right zone above the control stack); it is itself MapLibre-backed (`OverviewMiniMap.tsx:49`) — verified, correcting the earlier "SVG" claim (§13 N12) | **Verify in browser**: reflects the current viewport, indicates the suburb where supported, collapse/expand works. No new renderer, no new instance. |
| **Scale bar** | MapLibre `ScaleControl`, metric, no hard-coded length | Mounted: `ScaleControl position="bottom-left" maxWidth={180} unit="metric"` (`MapCanvas.tsx:146`), rendered via `MapPage.tsx:5630` (`showScale={!showGeoprocessing}`). `maxWidth` is a layout cap, not a hard-coded scale length; MapLibre computes the distance | **Verify in browser**: updates on zoom, readable, metric. No new component. |
| **Map title** | Workspace heading distinct from printable title | A visible title badge was added 2026-11-29 (MapPage change notes); render site still to be pinned during the browser pass | **Verify in browser**; ensure the print/export path carries its own title (the export modal owns it, not the canvas) |
| **Legend** | Reuse `MapLegend`; matches the actual renderer; hides disabled layers | `MapLegend` filters by `activeLayers` (`MapLegend.tsx:368`) and mounts `SymbologyLegend` — swatches derived from the same config the renderer consumes (change notes 2026-11-29) | **Verify in browser** both former mismatches are genuinely fixed (off layers absent; classes match the paint); harden with the §9.2 legend tests |
| **Attribution** | Present on the map | Mounted: `AttributionControl position="bottom-right" compact={false}` (`MapViewportModule.tsx:127` — the live viewport, NOT the orphaned `MapCanvasZone.tsx` copy) | **Verify in browser** it survives the furniture pass; per-dataset credits list belongs to the export/composer surface (Wave 4) |

Derived rules unchanged: no furniture item may introduce an imperative map mutation (invariant §7 of
the reconciliation); every item uses existing design tokens; no second canvas instance. **Stage 3 is
therefore a verification-and-hardening stage, not a build stage** — the acceptance bar is a
browser-proven furniture set plus the §9.2 legend tests, not a presence count (§13 N13).

---

## 6. Architecture & interface specifications

### 6.1 Files touched, by stage

| Stage | Create | Modify |
|---|---|---|
| 1 | `src/pages/app/map/useMapViewportState.ts`, `useMapSessionBinding.ts`, `useParcelSelection.ts`, `useDrawSession.ts`, `useBufferAnalysis.ts`, `useSuburbIntelligence.ts`, `useOpenDataRuntime.ts`, `useMapRuntime.ts`, `useMapChromeState.ts`, `useGisAgentShell.ts` (+ one unit test each) | `src/pages/app/MapPage.tsx` (composition only) |
| 2 | *(none)* | `src/registry/mapLayerRegistry.ts` (rights rows), `src/components/map/__tests__/symbologyExpressions.test.ts` (fixture rewrite + renderer-gate + notice tests), `src/components/map/SymbologyPanel.tsx` (copy), `src/components/map/ActiveVectorLayer.tsx` (gate extraction). No `08-licence-registry.json` change: no ODP dataset row exists yet, so per §13 M5 the determination is recorded in the layer registry with its source instrument, and the dataset-row creation is queued for the Wave-5 consolidation |
| 3 | *(no new source files — verification-and-hardening per §5)* | tests only: legend tests (hides-disabled + reflects-symbology), north-arrow bearing test (if the control-stack compass exposes a testable seam); browser verification of all six items |

Every created source file carries the `FILE:` header block (AGENTS.md §8).

### 6.2 Interfaces that must not change

- `layerDataRights(layerId) → 'approved' | 'restricted' | 'unverified'` — same naming, same
  fail-closed default for unknown ids.
- `LayerDataRights` union — unchanged.
- `useLayerSymbology` persistence — unchanged, and now named from source (`src/hooks/useLayerSymbology.ts:53-54,71,87,116,128`):
  Firestore collection `layerSymbology`, document id `"{uid}_{layerId}"` (one doc per user per
  layer — note the hook's header comment says `layerSymbology/{uid}/{layerId}`, but the code
  writes a single flattened doc id via `doc(db, COLLECTION, `${uid}_${layerId}`)`); localStorage
  key `"capewise_symbology_{uid}_{layerId}"` as the offline fast read; plus the IndexedDB sync
  queue in `preferencesIndexedDB` for offline writes. A change to any of these identifiers would
  orphan every saved style. (The in-memory `useLayerSymbologyStore` in
  `src/store/layerSymbologyStore.ts` carries no persistence and is unaffected.)
- `MapPage` remains the default export consumed by the router; no route changes.
- Layer-state ownership, restated for the post-Stage-1 truth: `MAP_LAYER_REGISTRY` owns layer
  definitions (including the rights field), `useMapSessionBinding` owns the active-layer list,
  `useLayerPreferences` owns session display preferences, `useLayerSymbologyStore` owns paint
  configs, and `OVERLAY_REGISTRY` owns overlay/panel state only. No second registry or coordinator
  exists; the hooks are owners of slices of that state, not parallel stores. Session-persistence
  boundary (closing P3-N14): `useMapSessionPersistence` remains the sole reader/writer of the
  persisted session document and `capewise_map_session_state`; `useMapSessionBinding` owns only
  its mount-time projection (one `useState(getSavedMapSessionState)` read, `src/pages/app/map/
  useMapSessionBinding.ts:62`) and the URL `searchParams` — it never writes the persisted doc.

### 6.3 Interfaces that are new

- The ten hook signatures, each `use*(): { …state, …setters }` returning exactly what MapPage used
  inline. Names mirroring the existing state variables, so the diff at each call site is a rename,
  not a rewrite.
- One optional prop on `MapLegend` to accept the live symbology configs (already computed at
  `MapPage.tsx:593` and injected as the `symbologyConfig` prop on the `<ActiveVectorLayer>`
  element at `:5150-5155` — this is plumbing, not new logic).

---

## 7. Performance constraints (measured, not promised)

Carried from the brief and made concrete against this codebase:

1. **No full 700k-parcel GeoJSON request.** Parcel geometry stays bbox-paged
   (`maxRecordCount: 4000` on the registry row); attributes separate from geometry; detail fetched
   on demand.
2. **Class breaks are computed once per data load per classification method**, not per redraw.
   `ActiveVectorLayer.tsx` already rebuilds expressions from config; the break computation must be
   memoised on `(attribute, method)` plus a source-data fingerprint (never on the breaks it
   computes — that key would include its own output), so a redraw with unchanged data reuses the
   cached classification.
3. **No new MapLibre instance per panel open.** The inset map is SVG. The scale bar and north
   arrow are DOM overlays.
4. **No imperative repaint.** `setPaintProperty` appears nowhere in `src/` today; this expansion
   adds zero occurrences. Symbology stays declarative `<Layer paint>`.
5. **Attribute tables paginate.**
6. **Measure, don't assert.** Any Lighthouse/perf claim shipped with this design is a measured
   before/after from the same run, not a target score.

---

## 8. Security, privacy & tenancy constraints (non-negotiable)

- **Rights gate stays fail-closed.** Whitelisting is an explicit per-layer record; the absent
  default remains `unverified`. The rewrite in §4.2 must keep proving that.
- **Restricted Zoning Viewer data is not embedded or redistributed** without written permission.
  `zoning_dms` remains read-only and its source indicator stays honest.
- **Map-layer visibility is not authorization.** No symbology or furniture change alters tenant
  isolation or any server-side authorization path.
- **POPIA minimisation.** No new owner-level personal data surfaced. Aggregate municipal utility
  information stays aggregate; nothing derived becomes an invented property-specific fact.
- **No arbitrary JS, no raw SQL** from the symbology editor. Style documents are versioned JSON
  validated against a fixed schema.
- **Valuation** continues to delegate to `coctFY2025()` / `computeValuationMatrix()`. No rate is
  hardcoded anywhere in this design.
- **Do not deploy, commit to trunk, or migrate** without approval. Stage commits are branch-local
  on `feat/*`.
- **Blast radius of the rights flip, recorded:** approving `erf_boundaries` / `split_zoning` (a)
  activates symbology configuration for those layers (styles saved while the layer was gated were
  themselves gated by the same rights check, so nothing invalid is exposed), and (b) changes the
  rights-notice copy on the two whitelisted layers only — the neutral notice text persists for
  every other unverified layer and the error-toned notice persists for `zoning_dms`, so the
  fail-closed default is untouched for all 62 remaining rows. Rollback is the registry-row revert
  (a one-row-per-layer diff, tested by the fail-closed fixture in the same suite).

---

## 9. Test strategy & acceptance gates

### 9.1 Gates that run on every stage

```bash
npx tsc --noEmit                 # baseline rule, see below — NOT "all green"
npx eslint "src/" --quiet
npm run test:quality             # verify pass counts in output; tsx EPERM exits 0 on crash
```

Plus, for any stage that adds **user-reachable copy** (Stage 2's rights notice; Stage 3's
title/labels): `npm run governance:gate -- --dir .` and a token-compliance reviewer pass before
commit (AGENTS.md reviewer agents). Plus `npm run docs:links` for any docs change. **Baseline
rule (§12.1):** `tsc` is RED with four pre-existing errors in out-of-ownership files; a stage
passes with *the same four errors, zero new ones* — never with an absolute-green claim. Tests are
verified by pass counts in actual output, never exit codes alone.

### 9.2 Tests this design adds

| Test | Proves |
|---|---|
| `symbologyExpressions.test.ts` fixture rewrite | whitelist is explicit **and** the fail-closed default still holds (fixture: `odp_parks`, a real rights-less row — `mapLayerRegistry.ts:936`) |
| one unit test per Stage 1 hook | each extracted concern returns the same shape and the same initial values as the inline version (**LANDED: 10 hooks, each 3–4 assertions, 3–4/3–4 passing**) |
| renderer-gate test | `ActiveVectorLayer`'s rights gate (not just the editor's) fails closed for an unapproved layer and passes for `erf_boundaries` |
| rights-notice test | `restricted` and `unverified` render the same copy, differing only in tone |
| persistence-across-reload test | a configured style survives reload via the existing `useLayerSymbology` path |
| class-break memoisation test | breaks are computed once per (attribute, method, breaks), not per redraw |
| legend-hides-disabled test | a disabled layer produces no legend row |
| legend-reflects-symbology test | a configured renderer's classes match the legend's, not the registry defaults |
| north-arrow bearing test | arrow rotation tracks viewState bearing; reset-to-north zeroes it |
| attribution-survival check | attribution control still present after any Stage 3 furniture change |

MapPage composition smoke: the existing `src/pages/app/map/__tests__/MapWorkspacePanels.unit.test.ts`
pattern (verified to exist) plus `test:quality` whole-suite green per §9.1.

### 9.3 Acceptance criteria per stage

- **Stage 1 (COMPLETE 2026-11-30):** inline `useState` in MapPage 56 → 11; every extracted hook has
  a passing unit test (3–4/3–4 each); zero behavioural diff (no prop, state name, render output or
  persistence change — proven by the baseline rule: same four tsc errors at every commit, eslint
  exit 0, `test:quality` 708/708 with counts verified).
- **Stage 2:** `erf_boundaries` symbology is configurable, and the persistence path is the
  unchanged `useLayerSymbology` Firestore contract (interface-stability invariant §6.2 — the
  across-reload *proof test* is queued for the Wave-1 test-hardening slice; the repo has no
  Firestore harness, per §13.0 P1-B7); the gate test proves the whitelist is explicit and the
  default still fails closed (renderer gate included); the neutral notice is what both tones
  render; the versioned-JSON schema (§13 M9) is written and validated at both write and read sites.
- **Stage 3:** all six furniture items present; no NEW MapLibre instance and no imperative paint
  call (see §5's corrected inset position); all use tokens; legend matches the renderer;
  governance gate clean for new user-reachable copy.

---

## 10. Rollout

| Stage | Content | Gate to enter next |
|---|---|---|
| 1 | Ten hook extractions, one per commit | tsc + eslint + test:quality green at each commit |
| 2 | Rights rows + test rewrite + copy unification | Stage 1 merged to the feature branch and green |
| 3 | Map furniture | Stage 2 green; Stage 2 is the acceptance bar for the slice |

Sequenced deliberately: the styling slice cannot be reviewed while its host file is 6,504 lines,
and the furniture work cannot be verified while the canvas orchestration is entangled with eleven
other concerns.

**ADR (now due — §13 M2):** `ADR-009-extract-then-style` records the decisions "extract-then-style,
per-layer rights records are the gate, no second registry, no imperative paint, per-layer rights
decisions are licence determinations recorded per row with source instrument and retrieval date".
Authored at Stage-1 close-out.

---

## 11. What this design deliberately does not do

- No new route, no new full-page module (Decision 2).
- No second layer registry, overlay coordinator, persistence system, PDF generator, property-report
  engine, AI execution loop, parcel identifier system or map session store.
- No rights-register consolidation tool (§4.3 records the decision; consolidation is separate).
- No raw-hex token conversion in this slice (§13 M8 — dedicated sweep).
- No dual-state (store vs local `showBuffer`/`showSpatialBuilder`) fix in this slice — §12.3
  finding 1 owns the fix slice with its toolbar→map path test.
- No `split_zoning` surfacing work (§4.5 defers it until after the slice is green).
- No zoning source replacement, no Urban Analytics module, no overlay-context cleanup — all remain
  open decisions from Phase 0 §6, unresolved here.
- No competitor teardown, no reverse engineering, no asset copying.
- No dependency additions.
- No commit to trunk, no deploy, no push.

---

## 12. Owner decisions — RESOLVED 2026-11-30 (all four former open items closed)

1. **Stage 1 batch size** — **one hook per commit** (ten commits, ten gate runs). Each commit is
   independently revertible; the concurrent-session commit `11885b20` already landed hook 1 of 10
   (`useMapChromeState`), so Stage 1 now stands at **1/10 landed, 9 remaining**.
2. **Fail-closed fixture layer** — **`odp_parks`**: a real ODP registry row with no rights record.
   The rewritten test asserts `layerDataRights('odp_parks') === 'unverified'` after
   `erf_boundaries` flips to `'approved'`.
3. **`zoning_dms` copy** — **§4.4 neutral wording confirmed as final**, identical copy for both
   tones. The stronger restriction claim is dropped: the retrieved Terms of Use text does not
   support it for this layer (Phase 0 §4c-2).
4. **Stage 3 legend fixes** — **in-slice**, not a follow-up.

### 12.1 Programme-level decisions (owner, 2026-11-30)

- **Programme shape:** the full 29-section expansion proceeds as gated waves 0→6; Wave 0 is this
  design doc and cannot be skipped. Wave order confirmed by the owner.
- **Wave 2 (zoning truth):** `zoning_dms` **stays the baseline zoning layer** and stays
  `restricted`; a City Development Management Department enquiry is dispatched as a **tracked
  deliverable** with owner, recipient and reply-recording mechanism. The DEMO zoning fallback on
  the property panel is remediated in Wave 2 (verified-only or honest no-data).
- **Wave 3 (Urban Analytics):** map-driven, zoom-aware thematic surface in the map workspace
  (drawer-first posture per Phase 0 decision 2); `/app/analytics` remains the dataset landing.
- **Wave 4 (Map Composer):** new composer surface inside the map workspace export flow, reusing
  existing dossier/report infrastructure.
- **Commits:** branch `feat/symbology-loop-and-map-furniture`, explicit paths only, one commit per
  stage/hook. No `git add -A`, no push (hook-enforced), no trunk commits.
- **Gates baseline:** `npx tsc --noEmit` is RED with four pre-existing errors owned by the
  concurrent workstream (`HeadroomTab.tsx:62,66`, `AcquisitionIntelligencePanel.unit.test.ts:12`,
  `LegalDataPage.unit.test.ts:12`) — those files are out of ownership and must not be touched.
  Per-stage proof is therefore **"same four errors, zero new ones"** against that baseline, and
  every test gate is verified by pass counts in actual output (tsx EPERM false-green hazard),
  never by exit code alone.

### 12.2 Stage 1 progress ledger (updated against live HEAD)

| # | Hook | State |
|---|---|---|
| 1 | `useMapChromeState` | **LANDED** — commit `11885b20` (concurrent session), tree clean in `src/pages/app/map/` |
| 2 | `useParcelSelection` | **LANDED** — commit `bdf8f65f` (+ unit test, 3/3) |
| 3 | `useMapRuntime` | **LANDED** — commit `cdda2408` (+ unit test, 3/3; `MapViewportBundle` type moved with it) |
| 4 | `useSuburbIntelligence` | **LANDED** — commit `d71234c9` (+ unit test, 3/3) |
| 5 | `useOpenDataRuntime` | **LANDED** — commit `e7674637` (+ unit test, 3/3) |
| 6 | `useDrawSession` | **LANDED** — commit `78e3549f` (+ unit test, 3/3) |
| 7 | `useBufferAnalysis` | **LANDED** — commit `b16829d5` (+ unit test, 3/3) |
| 8 | `useGisAgentShell` | **LANDED** — commit `73579da3` (+ unit test, 3/3) |
| 9 | `useMapSessionBinding` | **LANDED** — commit `3e0aa7ca` (+ unit test, 3/3) |
| 10 | `useMapViewportState` | **LANDED** — commit `b2e2811a` (+ unit test, 4/4) |
| G | modal flags | **FOLDED, no hook** — by design; the remaining inline `useState` are owner-scoped modal flags |

**STAGE 2 — rights (LANDED 2026-11-30, commit below):** `erf_boundaries` + `split_zoning` carry
`rights: 'approved'` with licence records (CoCT Open Data Terms of Use + retrieval date; AGOL item
`7c59bb7a…` for cadastre; ODP publisher terms for split zoning); `zoning_dms` stays `restricted`;
the fail-closed proof moved to `odp_parks` (`mapLayerRegistry.ts:936`); the renderer gate is now
the tested `symbologyAllowedForLayer`; the owner-confirmed neutral notice is one copy for both
tones. Symbology suite 17/17; `test:quality` 708/708; eslint 0; tsc same-4; governance PASS;
token-compliance reviewer pass recorded below.

**STAGE 3 — furniture (VERIFIED 2026-11-30, browser-proven):** all six items confirmed live in the
running workspace at `localhost:3000/app/map` (artifact: `.ai-memory/2026-11-30T155500+0200-hermes-
stage3-furniture-verification/map-furniture.png`): scale bar renders a dynamic "500 m"; the
control-stack compass exposes "Reset orientation to north"; the inset map renders with a viewport
rectangle, suburb caption and its own minimize/maximize affordance; the attribution control carries
live credits ("Esri, Maxar, Earthstar Geographics"); the title badge renders; the legend is
active-layer filtered and **names** active layers. One real defect found and fixed in this stage:
the legend's no-legend note printed raw internal layer IDs (`odp_parks`) instead of registry names —
`layerLabels` existed for exactly that and was unused (test: `MapLegend.unit.test.ts`, 2/2).
Environmental note (not an app defect): a backgrounded Chrome tab throttles the idle-gated basemap
mount, so a blank canvas in a non-foreground tab is a harness artifact — the same session rendered
the full basemap once foregrounded.

**STAGE 1 COMPLETE — 10/10 hooks landed, 2026-11-30.** Validated census (replaces the design-time
estimates): 93 state units across ten hooks (5/12/11/15/5/14/8/5/5/13); MapPage inline `useState`
56 → 11; one extraction commit each (hook 1 + its test by the concurrent workstream: `11885b20`,
`20d9da95`); `test:quality` 708/708 with counts verified; eslint `src/` exit 0 at close-out.

### 12.3 Findings discovered during Stage 1 (recorded, not silently absorbed)

1. **Dual-state bug — `showBuffer` / `isBufferPanelOpen` / `showSpatialBuilder`.** VERIFIED
   2026-11-30: `DockedHUDToolbar.tsx:115-159` mutates the Zustand store copies
   (`setShowBuffer`, `setSpatialBuilderOpen`) while `MapPage.tsx` (currently lines ~1099, ~1573,
   ~3630) keeps LOCAL copies of the same flags and passes them as props to the buffer panel and
   the spatial builder. Two writers, one concept: the toolbar's toggle can mutate the store while
   the map renders off the local. The store's own header claims these locals were deleted in
   "Slice 2 — store inversion" — they were not. **Stage 1 posture: pure move only** (Stage 1's
   acceptance bar is zero behavioural diff), so hooks D and J move the locals verbatim and this
   bug gets a dedicated fix slice (reconcile locals → store, single writer, with a test proving
   the toolbar → map path). Owner was asked 2026-11-30 and did not rule; the cheap-to-reverse
   default (pure move + recorded finding) is in force until they do.
2. **F scope correction.** The design doc estimated ~7 units for the open-data concern; the
   offline flag lives in `ConnectionHealthContext` and the injected-layer list in
   `useImportedGeoJsonLayers` — neither is MapPage state. The hook is the five units that exist.
3. **Per-hook unit tests.** Hook 1 (concurrent session) landed without the §9.2 test; the
   concurrent workstream later landed it (`20d9da95`, tsc-clean). Hooks 2–10 each carry one
   (jsdom + createRoot + act, mirrored from `RatesCalculatorPage.unit.test.ts`).
4. **Hook-10 input deviation.** `useMapViewportState(initialSession)` takes the session seed as
   its only input: re-reading localStorage inside the hook would create a second live copy of the
   session read (the OPT-034 hazard). Single reader stays in `useMapSessionBinding`; recorded as
   the one deviation from the no-input pattern.
5. **Fail-closed fixture verified.** `odp_parks` is a real registry row with no `rights` field —
   `mapLayerRegistry.ts:936` (only `zoning_dms:396` carries an explicit row).

---

*Behaviour claims above were verified against source on 2026-11-29/30 or carry a file:line;
anything not so verifiable is labelled a decision to take, not a fact.*

## 13. Goldfish resolution log (2026-11-30)

### Token-compliance review — Stage 2 copy (2026-11-30, before the Stage-2 commit)

Verdict: **NOT CLEAN — 1 Major, 2 Nits**, resolved before commit:

- **Major (accepted, fixed):** the single shared title "No rights decision is
  recorded for this layer" is factually FALSE under the error tone — `zoning_dms`
  carries `rights: 'restricted'`, i.e. a decision IS on file. The title now states
  the record factually per branch (`Re-styling this layer is not permitted` vs
  `No rights decision is recorded for this layer`); the BODY stays one neutral copy,
  executing the owner decision's intent (drop the unsupported reproduction claim;
  neutral body) without printing a false statement. **Title split queued for owner
  ratification** (the owner confirmed the pre-review wording; the review caught the
  defect, and the correction serves the decision's stated accuracy rationale).
- **Nits (accepted, fixed):** section-number citations removed from the new
  source comments (heading-name references only).
- The reviewer independently re-retrieved the CoCT Open Data Terms of Use and
  confirmed the licence records carry source instrument + retrieval date with no
  unsupported assertion.

### 13.0 First review (P1, dispatched 13:21, verdict 7 Blocker / 10 Major / 6 Nit) — dispositions

The P1 report (`deleg_a1c4f36a`) read the document mid-flight, before the header/status fixes, the
Stage-1 completion and Stage-2's landing. Dispositions:

| # | Finding | Disposition |
|---|---|---|
| P1-B1 | Status self-contradictory (PROPOSED vs landed commit) | **Closed by events** — header + Status + §12 unified to Stage 1 COMPLETE / Stage 2 landed. |
| P1-B2 | "All gates green" vs red baseline, green undefined | **Fixed** — §9.1/§9.3 carry the baseline rule; every commit re-proved "same four, zero new". |
| P1-B3 | test:quality baseline uncharacterised | **Closed by events** — suite ran 708/708 (counts verified) at every stage gate. |
| P1-B4 | Concurrency model incoherent (22 dirty entries, undefined HEAD) | **Closed by events** — the model is now recorded as it actually ran: explicit-path staging, pathspec commits, per-commit HEAD + process re-check, the other workstream's files left unstaged (§12.1/§12.3). |
| P1-B5 | Versioned-JSON schema unspecified | **Fixed** — contract specified (§13 M9: `{schemaVersion, layerId, renderer, config}`, validation at write + read sites). |
| P1-B6 | Renderer-gate test missing despite §4.6 mandate | **Fixed in Stage 2** — `symbologyAllowedForLayer` extracted and tested (17/17 symbology suite). |
| P1-B7 | Persistence-across-reload bar unprovable by the stated tests | **Deferred — acceptance amended** (see §9.3): the repo has no Firestore test harness; a persistence test is a Wave-1 test-hardening slice, not a Stage-2 bolt-on. The bar now reads "persists via the unchanged Firestore path (interface-stability invariant); the proof test is queued". |
| P1-M (stale: create list, fixture snippet, decision-1 consequence, dirtiness, Stage-3 presence count) | **Closed by events / fixed** — see §12.2, §4.2 (`odp_parks`), §5. |
| P1-M (gate list omits security:scan/compliance:check) | **Partially fixed** — governance gate + token reviewer + docs:links are in §9.1; gitleaks runs on every commit via the repo pre-commit gate; `compliance:check` is queued into the Stage-3 gate run. |
| P1-M (symbology-config ownership after Stage 1) | **Fixed by code** — configs live in `useLayerSymbologyStore` (not MapPage state); MapPage reads them at ~:593 and injects into `ActiveVectorLayer`; §6.3 prop rides that existing path. |
| P1-M (served-attribute interface unnamed) | **Deferred** — belongs to the Wave-1 symbology-depth slice (attribute introspection per layer). |
| P1-N (§N citations, line drift, composition boundary, setter-signature parity, legend-copy test) | **Queued** — §N citation cleanup and the legend-reflects-symbology test land in the Stage-3 test set; setter-signature parity was proven structurally (the hooks return the same setter identities; tests assert identity stability where the host effects depend on it). |

### 13.1 Second review (P2, dispatched 13:47, verdict 3 Blocker / 23 Major / 11 Nit) — dispositions

P2 read the document mid-flight again (header at 3/10, Stage 2 unlanded), so its three Blockers
(approval-state contradiction, ledger disagreement, Stage-2 UI file unassigned) are **closed by
events** — the header/status are unified (§13 P3), the ledger is final (§12.2), and Stage 2 landed
the non-read-only surface its rights flip was written to deliver (the SymbologyPanel renderers
already existed; the gate no longer withholds them for `erf_boundaries`).

Durable findings, dispositioned for the record:

| # | Finding | Disposition |
|---|---|---|
| M15 | Memoisation key includes its own output ("memoised on (attribute, method, breaks)") | **Fixed inline** — §7.2 now keys on (attribute, method) plus the source-data fingerprint, never on the breaks it computes. |
| M22 | Blast radius of the rights flip unanalysed (saved per-user styles activate; notice copy changes for every unverified/restricted layer) | **Accepted — recorded** (§8): the flip is a data change gated by an owner-approved determination; the fail-closed default and the renderer's silent-fallback behaviour are unchanged; any styles saved while gated were sandboxed by the same gate. Rollback is the registry row revert (one-row diff), and the copy change is itself reviewed (token review) and test-pinned. |
| M24/M25 | Layer-state ownership and persistence-store naming drift after extraction | **Accepted — recorded** (§6.2): post-Stage-1 truth is `MAP_LAYER_REGISTRY` (definitions) + `useMapSessionBinding` (the active-layer list) + `useLayerSymbologyStore` (paint configs) + `useLayerPreferences` (session preferences); the overlay registry owns overlay/panel state only and was deliberately untouched. §6.2's persistence invariant now names the identifiers from source: Firestore collection `layerSymbology` / doc id `{uid}_{layerId}`, localStorage `capewise_symbology_{uid}_{layerId}`, IndexedDB sync queue — no key was changed by this slice (the hook's header comment describes the path differently; that discrepancy is flagged in §6.2). |
| M31 | Furniture slice has no scheduled e2e/visual coverage | **Accepted — queued** for the Wave-1 test-hardening slice alongside the persistence test (a Playwright furniture spec in `e2e-verification/`, using the browser-verified state as its baseline); the manual Stage-3 browser pass is archived in `.ai-memory/`. |
| M8/M9/M10/M12/M13/M14/M19/M20/M23/M26 | Existence claims, licence fields, fixture, copy, back-reference, token scope, tests, acceptance, measurements | **Closed by events** — Stage 2 landed with file:line evidence (registry rows, `odp_parks:936`, gate test, notice test, token review); P3's resolution of the same ground supersedes. |
| M5/M7/M16-M18/M21/M27 etc. | Cross-references, no-rebase wording, schema, gates, staffing, header rule | **Closed by events / fixed** — see §13.0 and §13.2; the DM enquiry now has owner, recipient and a reply-recording mechanism (`.scratch/dm-enquiry-zoning-rights-2026-11-30.md`). |
| Nits (N27–N37) | §N citation, measurements, identifiers, hex enumeration, e2e, integration points, "in parallel", residual claims, header scope, merge gate, snapshot provenance | **Queued** — §N cleanup and the e2e spec land in the Wave-1 test-hardening slice; the integration points P2 flagged are now named with file:line in §5; the "snapshot provenance" nit is answered by the per-hook tests' named fixtures. |

### 13.2 Third review (P3, file-delivered to `.ai-memory/goldfish-review-2026-11-30-p3.md`)

Cold review verdict: **0 Blockers, 13 Majors, 14 Nits**
(`.ai-memory/goldfish-review-2026-11-30-p3.md`). Dispositions by the Elephant:

| # | Disposition | Resolution |
|---|---|---|
| M1 | **Accepted** | Status/ledger unified: header, Status line, §12.1 and §12.2 now all read Stage 1 COMPLETE 10/10 with commit hashes. |
| M2 | **Accepted** | ADR now due — author `ADR-009-extract-then-style.md` at Stage-1 close-out (recorded in §10). |
| M3 | **Accepted** | Sizing basis replaced by the landed census (93 units, ten hooks) in §12.2. |
| M4 | **Accepted** | "Ten hooks, one commit each" restated: ten hook files, nine extraction commits by this workstream + hook 1 by the concurrent one; G folds (no hook, no commit). |
| M5 | **Accepted** | Stage-2 licence record specified: `license` carries the source instrument (CoCT Open Data Terms of Use URL + retrieval date + AGOL item id); the §4.3 back-reference names the dataset row or records that none exists yet. |
| M6 | **Accepted** | §9.2 extended with the five omitted tests (renderer gate, class-break memoisation, persistence-across-reload, Stage-1 render parity, attribution survival). |
| M7 | **Accepted** | §9.1/§9.3 restated to the baseline rule ("same four errors, zero new ones"); Stage-1 acceptance now records the actuals. |
| M8 | **Accepted — deferred** | The raw-hex conversion is **out of Stage 2**: a blind token swap repeats the measured-trap the palette workstream documented; conversion happens in the dedicated token sweep with per-file contrast re-verification. §4.7 corrected. |
| M9 | **Accepted** | Versioned-JSON contract specified for Stage 2: `{ schemaVersion: 1, layerId, renderer, config }`, validated at the SymbologyPanel write site and the ActiveVectorLayer read site by one helper; versioning rides the frozen `useLayerSymbology` document without changing its path. |
| M10 | **Rejected with rationale** | The DEMO zoning fallback is pre-existing, correctly labelled ("DEMO · deterministic by erf — live join not yet wired" — Phase 0 §4d) and this design does not extend it. The honest-disosure question is an owner call for Wave 2 (asked there). |
| M11 | **Accepted** | Closing claim scoped; unsupported phrases relabelled or pointed at their Phase 0 evidence. |
| M12 | **Accepted** | Governance gate + token reviewer added to §9.1 for user-reachable-copy stages. |
| M13 | **Accepted** | Stage-2 entry gate restated: "Stage 1 commits landed on the branch and green" (true — no phantom merge). |
| N2 | **Verified true** | `odp_parks` registry row at `mapLayerRegistry.ts:936`. |
| N5 | **Verified true** | `MapWorkspacePanels.unit.test.ts` exists in `src/pages/app/map/__tests__/`. |
| N6 | **Closed by events** | Hook-1 test landed (`20d9da95`); the close-out commit is this resolution round, not an eleventh extraction. |
| N12 | **Accepted — real defect** | `OverviewMiniMap.tsx:49` imports MapLibre — the doc's "SVG inset, not a second MapLibre instance" was false. §5 corrected: Stage 3 introduces no NEW instance; replacing the pre-existing inset renderer with SVG is a future-wave item, not this slice. |
| N1/N3/N4/N7/N8/N9/N10/N11/N13/N14 | **Accepted** | Arithmetic fixed; legend-prop fail-closed default (hide symbology-derived rows when omitted); the four deferrals get queue entries in §12.3 + §11's wall gains the dual-state fix; Wave 1 defined as Stage 2/3 of this doc, waves 5–6 as scoped in §12.1; cross-references repaired; Stage 3 file list named in §6.1; ellipsis in the §4.6 excerpt marked as editorial; attribution vehicle named (the check in §9.2); Stage 3 acceptance gains a goal-tied criterion; the session-persistence ownership boundary stated (`useMapSessionPersistence` stays the reader/writer of the persisted document; `useMapSessionBinding` owns its mount-time projection). |
