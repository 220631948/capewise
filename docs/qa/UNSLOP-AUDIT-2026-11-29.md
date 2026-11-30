<!--
FILE: docs/qa/UNSLOP-AUDIT-2026-11-29.md
PURPOSE:
  Evidence-backed audit of the /app/map surface against the unslop criteria,
  with per-finding file:line, the fix, and test-risk flags. Work list for the
  remaining unslop passes after passes 1-7 landed.
LAST-VERIFIED: 2026-11-29
CHANGE NOTES:
  - 2026-11-29: Initial audit. 54 findings; 12 highest-visibility applied in
    pass 7 (commit 72500238). 42 remain here.
  - 2026-11-30: PASS 9 LANDED (motion, icons, gradients). transition-all →
    named `transition-[color,background-color,border-color,opacity,transform]`
    across 28 map files; non-live animate-ping removed everywhere except the
    live-traffic indicator (MapStatusZone), non-live animate-pulse removed on
    static icons (ShieldAlert/AlertTriangle/Compass/active-dot); 7 `<Sparkles>`
    removed with import cleanup; BaseMapToggle active gradient → solid option
    bg + shadow-sm; DrawToolbar active glow ring/scale-105 removed, tooltips
    de-shouted to text-[11px] font-mono; MapPage 💡 label emoji removed.
    Legit motion kept: skeletons, in-flight spinners, live-traffic ping.
    Gates: ui:tokens PASS, eslint 0 errors, tsc clean in touched files,
    targeted map tests 68 pass / 1 fail — the fail is PRE-EXISTING at HEAD
    (SuburbBoundaryLayer.test.ts:136 reads MapPage.tsx for a cold-start array
    that commit 11885b20 moved to MapCanvasZone/useMapSessionBinding).
    Remaining: pass 10 (copy C1–C7 + topbar placeholder/status pills) and
    pass 11 (layout/labels L1–L18 + LAYERS & CADASTRE header, 8/1000 zoom
    readout, Overview inset, mobile topbar overlap, drawer theme audit).
  - 2026-11-30: PASS 10 LANDED (copy). Status labels sentence-cased
    ('Systems normal', 'Gateway disrupted', 'Degraded performance',
    'Syncing gateways'); toast/visible 'Offline Mode'→'Offline',
    'Cached Sync Mode'→'Cached sync'; OmniSearchPalette placeholders lose
    trailing ellipsis and 'AI queries' phrasing; 'AI Spatial Query' tab →
    'AI spatial query' + Sparkles glyph removed; dossier-hash, AI-ask and
    custom-feed placeholders de-ellipsised. Header search aria-label
    'Search address, erf, AI spatial query, layers' LEFT UNTOUCHED — pinned
    by e2e (verification.spec.ts:1183, map-workstation-composition.spec.ts:160).
    Gates: ui:tokens PASS, eslint 0 errors on touched files, tsc clean outside
    3 pre-existing dirty-tree files, targeted tests 6/6.
  - 2026-11-30: PASS 11 LANDED (layout, labels, mobile header). Uppercase
    tracked 10px labels → sentence-case 11px semibold across MapWorkspacePanels
    (Select stat profile / Quick canvas tools / Linked notes), MapStatusZone
    (bearing pill), TimeSeriesSliderHUD, SpatialDiagnosticsOverlay (Render
    speed, Sync latency), DealsTab section headers, MapLegend body text,
    DrawerTabBar tab labels; compass labels North-East/North-West/... → NE/NW/
    SE/SW; LeftDiscoveryRail panel header no longer all-caps ('Layers &
    Cadastre'); account-menu role strip sentence-case ('standard user').
    Layout: mobile header crush fixed — connectivity health badge now
    hidden sm:inline-flex (it was a rounded-full pill overlapping the squashed
    search input at 390px), brand text icon-only below sm, drawer tab short
    'Valuation' → 'Value' (no truncation). GeographicScopeBar: removed the
    no-op disabled 'Already citywide' button (duplicated its own label).
    Verified: ui:tokens PASS, eslint 0 errors, tsc clean outside 3 pre-existing
    files, targeted tests 4/4, browser screenshots (desktop + mobile) confirm.
    Remaining after pass 11: periodic screenshot re-verification per pass; the
    Overview inset renders blank in this sandbox (no GPU/WebGL for the second
    MapLibre canvas) — environmental, not a code defect; PMTiles cadastre tile
    endpoint 503s locally (archive not uploaded) — pre-existing, unrelated;
    authenticated browser verification needs the seeded emulator + dotenv-loaded
    seed (scripts/emulator-seed.mjs reads DEV_TEST_* env).
-->

# /app/map unslop audit — remaining findings

Criteria: `/home/mr/.agents/skills/unslop/references/signs.md` and its SKILL.md.

**Already done (excluded here):** 5 accordion labels de-shouted and wrapped; 3 Sparkles replaced; an amber gradient removed; sub-11px visible chrome raised to 11px; all coloured glows removed; purple accent migrated to sanctioned tokens; all emoji-as-icons replaced; the layer-category ramp added and LayerPanel migrated onto it; 12 highest-visibility copy/motion/radius findings applied.

Cold-server verification after pass 7: 0 exclamation marks, 0 non-live `animate-pulse`, 0 off-system violet/indigo/purple, 0 clipped labels.

## Test contracts that constrain every edit

| Test | Constraint |
|---|---|
| `src/pages/app/map/__tests__/MapWorkspacePanels.unit.test.ts:86-105` | Pins 5 accordion labels plus `Universal GIS Lookup`, `Open Data`, `Table View`, and `Search addresses, erven, layers` verbatim. **Do not change those strings.** |
| `src/components/map/__tests__/MapShell.test.tsx` | Source must never contain `window`, `document`, `localStorage`, `maplibre`, `react-map-gl`. Pins `CapeWise Interactive Spatial Intelligence Map`, `Initializing GIS canvas` and 3 LCP sentences. |
| `src/components/map/drawer/__tests__/RightDetailDrawer.unit.test.ts` | Pins exactly 6 canonical tab ids, each with non-empty `label` and `short`. **Do not rename, reorder or remove tabs.** Class-only changes to `DrawerTabBar` are safe. |
| `src/components/map/__tests__/SuburbBoundaryLayer.test.ts:131-141` | Reads `MapPage.tsx` as text; the cold-start array must stay `['erf_boundaries','zoning_dms','suburb_boundaries']` in that order. |
| `src/services/planning/capewise-quality.regression.test.ts:1153-1157` | `MapPage.tsx` must contain `if (!topo.isValid)` and must not contain `!topo.isValid && topo.hasSelfIntersection`. |

## Pass 7 — Copy (4 remaining)

| # | file:line | Current | Fix |
|---|---|---|---|
| C1 | `src/pages/app/map/MapCanvasZone.tsx:212` | `Initializing GIS Map Canvas...` | `Initializing GIS map canvas` |
| C2 | `src/pages/app/map/MapWorkspacePanels.tsx:377` | `Loading filters...` (Suspense fallback) | `Loading filters` |
| C3 | `src/components/map/RightDetailDrawer.tsx:1039` | toast title `Dossier Unlocked` | `Dossier ready` — "Unlocked" is hype |
| C4 | `src/components/map/EarthEngineStatusBanner.tsx:64` | `Environmental Intelligence not enabled.` | drop trailing period |
| C5 | `src/components/map/GooglePlacePanel.tsx:204` | `Check listing for specific operating hours.` | drop trailing period |
| C6 | `src/components/map/MapController.tsx:260` | `Daily limits reached! Routing to local fallback cache.` | `Daily limits reached — routing to local fallback cache`. **Component has zero importers (dead code) — coordinate with its owner before editing.** |
| C7 | Wordy placeholders, drop ellipsis: `MunicipalitySelector.tsx:136`, `MapPresetSelector.tsx:336`, `AddBookmarkDialog.tsx:193/203`, `DrawingStyleEditor.tsx:171/222`, `OsintVerificationModal.tsx:171`, `SpatialSuitabilityStudioDrawer.tsx:760`, `AddLayerDialog.tsx:198` | e.g. `Search municipality...` | `Search municipality` |

## Pass 8 — Layout and details (18)

| # | file:line | Problem | Fix |
|---|---|---|---|
| L1 | `UnifiedMapControlStack.tsx:456,468` | quota pill's dot pulses whenever exceeded/nearing, not only in flight | dot static unless a request is genuinely running |
| L2 | `MapWorkspacePanels.tsx:318` | layer-count pill `rounded-full bg-surface-200/80 font-mono text-[10px]` | quiet mono text `text-[11px] font-mono tabular-nums text-surface-500` |
| L3 | `MapWorkspacePanels.tsx:369/397/470/585-589/608/422` | state pills `CADASTRE`, `{crimeCategory}` uppercase, `AI STUDIO`, `ON`/`OFF`, `{drawMode}` uppercase, `HIGH (HOTSPOT)` | quiet sentence-case mono, no fill |
| L4 | `MapToolsZone.tsx:291-293` | `{n} intersecting` in a filled `rounded-full bg-primary-600` pill | quiet mono text with a separator: `· 12 intersecting` |
| L5 | `MapWorkspacePanels.tsx:273,283` | `transition-all hover:scale-105` on Open Data / Table View | `transition-colors` + a `hover:bg-*` step, drop the scale |
| L6 | `MapWorkspacePanels.tsx:466,504` | `grid grid-cols-2 gap-2` of 7 identical `h-11` icon+truncate tiles | vary the grid: one full-width row, one lead tile, rest compact |
| L7 | `MapWorkspacePanels.tsx:624`, `drawer/ZoningTab.tsx:88`, `drawer/PropertyTab.tsx:209`, `drawer/ValuationTab.tsx:296`, `drawer/FloodWaterTableRiskCard.tsx:161`, `drawer/sections/ZoningSection.tsx:188/243` | equal-width tile grids, identical content shape | give the grid rhythm — one wide tile/row, rest compact |
| L8 | `drawer/DrawerTabBar.tsx:129` | count badge `rounded-full h-3.5 min-w-3.5 border bg-primary-100` | plain `tabular-nums` figure in the label, e.g. `Deals 3` |
| L9 | `ValuationTrendMiniChart.tsx:66-69` | `linearGradient` green fade fill on the valuation area chart | flat `fill` at ~12% opacity plus one 1.5px stroke in one accent |
| L10 | `MapStatusZone.tsx:187` | bearing caption `text-[10px] font-bold uppercase tracking-wider` `North`/`South-West` | sentence case, normal tracking |
| L11 | `UnifiedMapControlStack.tsx:300/315/348/375/402/424`, `MapLegend.tsx:400/408/440/451/485`, `MapStatusHUD.tsx:100` | `text-[10px] uppercase tracking-wider` label family | sentence case, normal tracking, ≥11px |
| L12 | `MapLegend.tsx:492-499` | `DEMO` / `ACTIVE` badges as filled `rounded-full` pills | quiet text suffix in muted mono: `Solar Irradiance Potential (demo)` |
| L13 | `TimeSeriesSliderHUD.tsx:218,277` | whole HUD `rounded-full px-4 py-1.5`; status badge `rounded-full uppercase tracking-wider` | control shell `rounded-xl`; badge quiet mono text |
| L14 | `DockedHUDToolbar.tsx:239` | outer `rounded-xl` with inner 36px buttons | verify inner radius ≤ 8 (12 − 4) |
| L15 | `SpatialActionPill.tsx:188` | outer `rounded-xl` `p-1.5` with inner `rounded-xl` at `:200/:220/:422/:523/:543` | inner radius = 12 − 6 = 6 → `rounded-md` (min 4) |
| L16 | `UnifiedMapControlStack.tsx:329/359/284` | `transition-all duration-300` on flyout and rows | named property (`transition-colors` / `transition-[transform,opacity]`) |
| L17 | `MapLegend.tsx:388/440/451`, `OverviewMiniMap.tsx:212`, `LayerAttributionBar.tsx:132/185`, `LayerPanel.tsx:225/745/758/846/886/954/1195`, `MapStatusZone.tsx:169/281/300`, `MapSearchZone.tsx:83`, `MapToolsZone.tsx:176/269/408`, `MapWorkspacePanels.tsx:310/361/389/412/427/441/462/484/498/511/520/530/546/560/574/599/631/646/661/676`, `SpatialActionPill.tsx:200/220/422/523/543`, `TimeSeriesSliderHUD.tsx:338/357/453/521`, `LeftDiscoveryRail.tsx:237-368`, `MapRightRail.tsx:187/205`, `DrawerTabBar.tsx:118`, `FeaturePopup.tsx:303/324/528/625/757/781/799` | `transition-all` everywhere | replace with the property each element actually changes. **Note pass 7 already fixed `FeaturePopup.tsx:476/490`.** |
| L18 | `drawer/DealsTab.tsx:398`, `SpatialDiagnosticsOverlay.tsx:498`, `ValuationTrendMiniChart.tsx:75/83` | `text-[9px]`/`text-[10px]` sub-chrome text | raise to ≥11px |

## Pass 9 — Motion and visuals (16)

| # | file:line | Problem | Fix |
|---|---|---|---|
| M1 | `MapToolsZone.tsx:429` | `<Sparkles animate-pulse />` on the Similar-Parcels HUD tile | static plain glyph, text-role colour |
| M2 | `LayerPanel.tsx:1248` | `<Sparkles animate-pulse />` group-header glyph | pass 7 swapped to `Layers`; confirm no pulse remains |
| M3 | `LayerPanel.tsx:1363-1364` | `animate-pulse` **and** `<Loader2 animate-spin />` on the same row | one spinner only |
| M4 | `MapPage.tsx:4508-4515` | similar-parcel map marker: `hover:scale-110 transition-all` + `<Sparkles animate-pulse />` + nested `%` pill | `transition-colors`, static glyph, merge score into one quiet mono readout |
| M5 | `FeaturePopup.tsx` — remaining `transition-all`/`hover:scale` sites | L17 covers most; check any residue | named transitions, no scale |
| M6 | `LayerPanel.tsx:758,745` | `hover:scale-110` on the layer-row icon button; `hover:translate-x-0.5` on the row | `transition-colors`, no scale, no nudge — icons must stay in one column |
| M7 | `MapSearchZone.tsx:98` | `group-hover:scale-110 transition-transform` on the search icon | `transition-colors` + `group-hover:text-primary-500` |
| M8 | `LayerAttributionBar.tsx:229` | `animate={{ height: 'auto', opacity: 1 }}` | animate opacity only |
| M9 | `UnifiedMapControlStack.tsx:477` | `animate={{ opacity: 1, height: 'auto' }}` quota flyout | opacity only |
| M10 | `UnifiedMapControlStack.tsx:491`, `MapController.tsx:249` | `transition-all duration-300` on the `width:` progress fill | `transition-[width]`, or keep width static and animate a transform |
| M11 | `MapCanvasZone.tsx:185` | `<AlertTriangle animate-pulse />` in the WebGL-unavailable state | static — an error icon is never live |
| M12 | `LayerAttributionBar.tsx:143`, `TimeSeriesSliderHUD.tsx:222`, `LayerPanel.tsx:994`, `MapPage.tsx:6441`, `FloodWaterTableRiskCard.tsx:183` | `animate-ping` rings that are neither live nor in flight | static dot. **Legitimate exception: `MapStatusZone.tsx:212` Google Live Traffic — keep.** |
| M13 | `ContextualSpatialActionBar.tsx:242/257/271/325` | `animate-pulse` on `CheckCircle2` for a 1.5s in-flight calculation | acceptable (in flight) but shorten to ≤600ms or use a spinner |
| M14 | `UnifiedMapControlStack.tsx:484` | `<Sparkles /> API Requests` — Sparkles on a non-AI metric | plain `Gauge`/`Activity` |
| M15 | Remaining Sparkles in rarely-opened surfaces: `SiteAssemblyStudio.tsx:257/454/467/479`, `ReportGeneratorPanel.tsx:112`, `TimeSeriesSliderHUD.tsx:537`, `drawer/DealsTab.tsx:393`, `EmbeddedAiIntelligenceView.tsx:195`, `SpatialSuitabilityStudioDrawer.tsx:632`, `Parcel3DMassingCard.tsx:383`, `RightDetailDrawer.tsx:788`, `ArcGisSpatialGeoprocessingHUD.tsx:614`, `FilterPanel.tsx:210`, `IntelligenceTab.tsx:74`, `drawer/ValuationTab.tsx:345`, `DockedHUDToolbar.tsx:467` | ✨ for anything AI | plain icon only where it explains something, otherwise remove |
| M16 | `ArcGisSpatialGeoprocessingHUD.tsx:735` | gradient card in a rarely-opened overlay | plain surface with a hairline — `SKILL.md` permits same-hue neutral scrims, but this is a card fill not a scrim |

## Visually clean (verified, do not re-audit)

No decorative blobs, orbs, glowing grids, glossy 3D shapes, or stock robot/glowing-brain art exist in the map scope. The only gradients reachable on-map are same-hue neutral scrims (`FeaturePopup.tsx:498`, `StreetViewPanel.tsx:97`, `ObliqueViewer.tsx:128`) which `SKILL.md` §2 explicitly permits; the one genuine violation is L9.

## Legitimate animation — do not remove

`MapCanvasZone.tsx:210` spinner, `MapShell.tsx:74/83/88` + `MapPage.tsx:5890/6006/6488` SSR skeletons, `MapPage.tsx:6114-6116` staggered dots, `MapStatusZone.tsx:212` live-traffic ring, `Loader2` spinners in loading rows, and quota health-check dots that pulse only while a probe runs.