<!--
FILE: docs/superpowers/specs/2026-11-30-cadastral-symbology-and-map-furniture-design.md
PURPOSE: Approval-gated design for the first implementation slice of the CapeWise
         Spatial Intelligence Expansion — cadastral symbology configuration plus the
         map furniture set — with the MapPage decomposition that must precede it.
LAST-VERIFIED: 2026-11-30 (Stage 1 extraction 3/10 landed: 11885b20, bdf8f65f, cdda2408)
AUTHORITY: OWNER-APPROVED FOR IMPLEMENTATION 2026-11-30 — owner decisions recorded in §12;
           Stage 1 is executing hook-by-hook with per-commit gates. Stage 2/3 not started.
DEPENDS-ON: docs/superpowers/specs/2026-11-29-spatial-intelligence-expansion-phase0-reconciliation.md
-->

# Cadastral Symbology & Map Furniture — Design Doc (Slice 1)

**Parent:** `HEL-24` / `CW-NF-000` (Spatial Intelligence Expansion)
**Status:** PROPOSED FOR OWNER APPROVAL — no code written, no branch cut
**Governing ADRs:** `ADR-NNNN` *(to be drafted if this design is approved — see §10)*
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

Because Stage 2 touches these exact rows, it is the cheapest moment to convert them to
`primary-*`/`state-*`/`surface-*` tokens. The conversion is a mechanical find-replace plus a visual
check in both themes, and it is **optional** — a token-compliance reviewer pass after Stage 2 will
find them anyway. Recommendation: include it, scoped to the ten rows on the whitelisted layers
only, and leave the other 54 rows for a dedicated token sweep.

---

## 5. Stage 3 — Map furniture

The brief names six items. Current state, measured:

| Item | Spec requirement | Current state | Stage 3 work |
|---|---|---|---|
| **North arrow** | Rotates with bearing; reset-to-north | not present as workspace furniture | new primitive in `src/components/map/`; reads bearing from the existing viewState; reset-to-north action in the existing controls area |
| **Inset map** | Lightweight, reuse `OverviewMiniMap`, **not** a second MapLibre instance | `OverviewMiniMap` exists | wire it as a workspace panel; no new renderer |
| **Scale bar** | `ScaleControl` from MapLibre, metric, no hard-coded length | not present | enable the built-in control; no custom component |
| **Map title** | Workspace heading distinct from printable title | workspace heading exists | keep; ensure the print/export path carries its own title (the export modal owns it, not the canvas) |
| **Legend** | Reuse `MapLegend`; matches the actual renderer; hides disabled layers | `MapLegend` exists | fix the two known mismatches — it must not claim a layer that is off, and it must reflect symbology config, not registry defaults |
| **Attribution** | Present on the map | present via the renderer | no change; verify it survives any furniture work |

Derived rules: no furniture item may introduce an imperative map mutation (invariant §7 of the
reconciliation); every item uses existing design tokens; the inset map is SVG, not a second canvas.

---

## 6. Architecture & interface specifications

### 6.1 Files touched, by stage

| Stage | Create | Modify |
|---|---|---|
| 1 | `src/pages/app/map/useMapViewportState.ts`, `useMapSessionBinding.ts`, `useParcelSelection.ts`, `useDrawSession.ts`, `useBufferAnalysis.ts`, `useSuburbIntelligence.ts`, `useOpenDataRuntime.ts`, `useMapRuntime.ts`, `useMapChromeState.ts`, `useGisAgentShell.ts` (+ one unit test each) | `src/pages/app/MapPage.tsx` (composition only) |
| 2 | *(none)* | `src/registry/mapLayerRegistry.ts` (rights rows), `src/components/map/__tests__/symbologyExpressions.test.ts` (fixture rewrite), `src/components/map/SymbologyPanel.tsx` (copy), `docs/planning/08-licence-registry.json` (back-reference) |
| 3 | north-arrow primitive, inset-map panel wiring | `src/components/map/MapCanvas.tsx` (ScaleControl + attribution survivors), `src/components/map/MapLegend.tsx` (two fixes) |

Every created source file carries the `FILE:` header block (AGENTS.md §8).

### 6.2 Interfaces that must not change

- `layerDataRights(layerId) → 'approved' | 'restricted' | 'unverified'` — same naming, same
  fail-closed default for unknown ids.
- `LayerDataRights` union — unchanged.
- `useLayerSymbology` localStorage key and Firestore doc path — unchanged (a change would orphan
  every saved style).
- `MapPage` remains the default export consumed by the router; no route changes.
- `OVERLAY_REGISTRY` stays the single layer-state owner. No second registry, no second coordinator.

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
   `ActiveVectorLayer.tsx` already rebuilds expressions from config; the Jenks/quantile
   implementation must be memoised on `(attribute, method, breaks)`, not on render.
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

---

## 9. Test strategy & acceptance gates

### 9.1 Gates that run on every stage

```bash
npx tsc --noEmit
npx eslint "src/" --quiet
npm run test:quality
```

### 9.2 Tests this design adds

| Test | Proves |
|---|---|
| `symbologyExpressions.test.ts` fixture rewrite | whitelist is explicit **and** the fail-closed default still holds |
| one unit test per Stage 1 hook | each extracted concern returns the same shape and the same initial values as the inline version |
| MapPage composition smoke | the component still renders with all ten hooks consumed (existing `MapWorkspacePanels` test pattern) |
| rights-notice test | `restricted` and `unverified` render the same copy, differing only in tone |
| legend-hides-disabled test | a disabled layer produces no legend row |
| north-arrow bearing test | arrow rotation tracks viewState bearing; reset-to-north zeroes it |

### 9.3 Acceptance criteria per stage

- **Stage 1:** `MapPage.tsx` shrinks measurably; every extracted hook has a passing unit test; zero
  behavioural diff (no prop, state name, render output or persistence change); all gates green.
- **Stage 2:** `erf_boundaries` symbology is configurable and persists across reload for the same
  user; the gate test proves the whitelist is explicit and the default still fails closed; the
  neutral notice is what both tones render.
- **Stage 3:** all six furniture items present, none introduces a second MapLibre instance or an
  imperative paint call, all use tokens, legend matches the renderer.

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

**ADR:** if approved, one ADR records the decision "extract-then-style, per-layer rights records
are the gate, no second registry, no imperative paint". No ADR is written before approval.

---

## 11. What this design deliberately does not do

- No new route, no new full-page module (Decision 2).
- No second layer registry, overlay coordinator, persistence system, PDF generator, property-report
  engine, AI execution loop, parcel identifier system or map session store.
- No rights-register consolidation tool (§4.3 records the decision; consolidation is separate).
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
| 5 | `useOpenDataRuntime` | **LANDED** — this commit (+ unit test, 3/3) |
| 6–10 | C (draw session), A (viewport + session), D (buffer), J (GIS agent shell), G (fold into owners) | pending — each lands as its own commit with gates re-checked against live HEAD |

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
3. **Per-hook unit tests.** Hook 1 (concurrent session) landed without the §9.2 test; hooks 2–5
   each carry one (jsdom + createRoot + act, mirrored from `RatesCalculatorPage.unit.test.ts`).
   A retroactive hook-1 test is queued for the Stage 1 close-out commit.

---

*All behaviour claims above were verified against source on 2026-11-29/30. Claims not verifiable in
the repository are labelled as decisions to take, not facts.*
