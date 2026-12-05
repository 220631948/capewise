<!--
FILE: DESIGN.md
PURPOSE: Evidence-based description of the CapeWise interface as the repository source implements it today - the real tokens, real layout shell, real map workspace anatomy, real interaction and error-state coverage, and the accessibility and performance evidence that exists. Design-INTENT record; src/index.css remains the token source of truth, docs/DESIGN_SYSTEM.md remains the proposal baseline, and docs/engineering/domains/design-tokens.md is the token contract.
LAST-VERIFIED: 2026-11-29 (repository source inspection)
CHANGE NOTES:
  - 2026-11-29: full rewrite from repository source inspection. The previous content was the supplied v0.2 proposal baseline (2026-10-07 snapshot, reconciled 2026-10-09) and is SUPERSEDED by this file. That baseline self-declared itself "not a repository verification", named component names and visual values that required confirmation against the source tree, and asserted no per-row file:line evidence. Every status below is re-derived from source; claims that cannot be traced are labelled NOT IMPLEMENTED, NOT VERIFIED, or DEFECT.
-->

# CapeWise Product & Interface Design

**Status:** source-verified against the repository working tree on **2026-11-29**. This file supersedes the supplied v0.2 proposal baseline that previously occupied it (see CHANGE NOTES above).

**What this file is:** the design record of what the shipped interface actually is — navigation shell, map workspace anatomy, tokens, primitives, state coverage, accessibility and motion.
**What it is not:** requirements (`docs/REQUIREMENTS.md`), product identity and scope (`docs/PRODUCT.md`), the contract for tokens (`docs/engineering/domains/design-tokens.md`), or the v0.2 proposal baseline (`docs/DESIGN_SYSTEM.md`, `docs/DESIGN.md`). Where those owners disagree with this file, source code is the arbiter and the disagreement is flagged in §13 rather than silently reconciled.

Every fact cites `path:line` from the working tree inspected 2026-11-29. `src/index.css` and `src/pages/app/MapPage.tsx` were under concurrent edit during inspection; line anchors for those two files are given from the version inspected and may drift by a few lines, so those rows cite the symbol or token name as well.

---

## 1. What the product is

CapeWise is a **map-first spatial intelligence workspace**: an authenticated GIS portal (`/app/*`) wrapped around a public marketing and statutory-information front door (`/`), where a Cape Town parcel is selected on the map and interrogated against municipal cadastre, zoning, valuation, environmental and planning evidence.

Route table, verbatim from `src/App.tsx`:

| Shell | Routes | Source |
|---|---|---|
| Public (`PublicLayout`) | `/` landing, `/sign-in` + `/signin` alias, `/sign-up` + `/signup` alias, `/register-tenant` | `src/App.tsx:297`, `:298`, `:299`, `:300`, `:301`, `:302` |
| Evidence / compliance | `/sources`, `/sources/:sourceId`, `/verify`, `/verify/:sealId`, `/rates`, `/privacy`, `/paia`, `/terms`, `/support`, `/pilot` | `src/App.tsx:303`, `:304`, `:306`, `:307`, `:308`, `:309`, `:310`, `:311`, `:312`, `:316` |
| Fallback | `*` → `NotFoundPage` | `src/App.tsx:319` |
| Authenticated (`AppLayout`) | `/app` with children including `map`, `map3d`, `analytics` | `src/App.tsx:323`, `:325`, `:329`, `:344` |

Public-page and app-shell page components are all `React.lazy` code-split (`src/App.tsx:113-172`), so the public landing chunk graph carries no Firebase vendor (`src/App.tsx:268` defers the Firestore diagnostics import to `/app` only; the rationale is the change note at `src/App.tsx:207`).

Two products in one shell: the public front door sells and proves provenance (`/sources`, `/verify/:sealId` — a seal-verification route, `src/App.tsx:307`), and the authenticated workspace does the work.

## 2. Who it serves

Derived from the surfaces that exist, not from a persona table. The sidebar groups are the clearest statement of audience — `src/components/layout/CollapsibleSidebar.tsx`:

| Group | Line | Who it addresses |
|---|---|---|
| Spatial & Planning | `:176-186` | Anyone operating the map: `/app/map`, `/app/planning` (Planning Observatory), `/app/map3d`, `/app/areas`, `/app/appeals`. The only group with `public: true` map entries (`:178`, `:180`). |
| Pipelines & Work | `:187+` | Deal/acquisition operators: `Command Center`, `Deal Board`, `Projects & Tasks`. |
| Tenant Admin Suite | `:162-169` | Tenant admins: `Org Settings`, `Team`, `Roles & Security`, `Permissions Catalog`. |
| Super Admin Suite | `:148-155` | Platform operators: admin dashboard, tenants, users, roles, impersonation logs. |

Surface-specific personas that are real:

- **Valuer / ratepayer** — `/rates` public calculator (`src/App.tsx:308`, `src/pages/RatesCalculatorPage.tsx:80` landmark) and the `Valuation & Rates` drawer tab (`src/components/map/drawer/DrawerTabBar.tsx:66`).
- **Planning applicant / consultant** — `Planning & Rights` and `Zoning Screen` tabs (`src/components/map/drawer/DrawerTabBar.tsx:63`, `:64`), Planning Observatory, appeals workflow (`/app/appeals`).
- **Evidence auditor / third party** — `/verify/:sealId` (`src/App.tsx:307`) plus `ConfidenceBadge`, `SourceBadge`, `ProvenanceCard`, `DataFreshnessPill` (`src/components/ui/ConfidenceBadge.tsx:58`, `SourceBadge.tsx`, `ProvenanceCard.tsx`, `DataFreshnessPill.tsx:49`) — provenance is a first-class audience, not a footnote.
- **Guest / unauthenticated browser** — `public: true` on the map nav entries (`CollapsibleSidebar.tsx:178`, `:180`) and `/app/map guest` Lighthouse samples in `docs/qa/PERFORMANCE_BASELINE.md:21`, so the guest is a designed-for case.

Freshness pill and confidence badge are the surfaces that make the provenance audience real: `DataFreshnessPill` renders `role="status"` / `aria-live="polite"` at `src/components/ui/DataFreshnessPill.tsx:65-66`; `ConfidenceBadge` renders `role="status"` at `:107` with the export at `:58`.

## 3. Design principles that are actually enforced by tooling

Each principle below is enforced by an executable gate, not by prose. Gates live in `package.json`:

| Principle | Enforcing gate | Evidence |
|---|---|---|
| No off-contract colour, invalid shade, raw hex, or unlabelled icon button | `npm run ui:tokens` → `scripts/qa/verify-ui-ux-static-tokens.mjs` | `package.json:24`; the script parses tokens out of `src/index.css:302`, `:312`, `:405`, `:415` so it cannot drift from the runtime (`scripts/qa/verify-ui-ux-static-tokens.mjs:1-30`) |
| LEDGER (warn) classes (`surface-950` outside `.public-editorial`, `white`/`black` surface utilities) are tracked, not promoted | same script, LEDGER class | `scripts/qa/verify-ui-ux-static-tokens.mjs:14-16` |
| Token contract enforced at edit time, not only at CI | `scripts/hooks/ui-token-guard.sh` PostToolUse hook | `scripts/hooks/ui-token-guard.sh:15-25` runs `npm run ui:tokens` on `src/` writes and blocks on FAIL; the script documents that `ui:tokens` is **not** in CI and **not** in pre-push, so the hook is the only live enforcement |
| No governance markers leak into user-reachable text | `npm run governance:gate` → `scripts/qa/verify-user-facing-governance-leaks.mjs` | `package.json:40` |
| Overlay collisions prevented | `npm run ui:hud` → `scripts/qa/verify-hud-exclusivity.mjs` | `package.json:27` |
| Lint + zero unused imports | `npm run lint` → `eslint src/ && tsc --noEmit` | `package.json:13` |
| Landmark contract (exactly one `<main id="main-content">` per rendered shell) | `scripts/qa/verify-main-landmark-contract.test.mjs` | named as the guard at `src/App.tsx:54` |
| Contrast of documented text/surface pairs computed, not assumed | inside `verify-ui-ux-static-tokens.mjs` | `scripts/qa/verify-ui-ux-static-tokens.mjs:1` (KEY ELEMENTS) |

The token rules themselves are described in adapters under `.claude/rules/design-tokens.md` and `.claude/rules/frontend.md`; both state they compress an upstream chain and introduce no facts. The canonical contract owner is `docs/engineering/domains/design-tokens.md`, and `src/components/AGENTS.md:11-19` states the surface/primary/state rules including the `surface-950` carve-out with its runtime pin.

**Stated-but-not-gated:** "virtualize lists over 100 items" (`src/components/AGENTS.md:39-41`) has no scripted gate; `@tanstack/react-virtual` is imported by only 4 tree-wide sites (`src/components/map/CadastreDataTableModal.tsx`, `src/components/map/selection/FeatureAttributeTable.tsx`, `src/components/map/selection/SelectionWorkbench.tsx`, plus the instruction file itself), so it is a convention, not a verified invariant.

## 4. Information architecture

Two shells, exactly two `<main>` landmarks, and **no landmark inside Suspense fallbacks**.

**Authenticated shell** — `src/layouts/AppLayout.tsx`:
- Skip link `#main-content` at `:231`, sidebar `CollapsibleSidebar` at `:239` and `:278` (desktop + mobile drawer), `ImpersonationBanner` at `:300`, header with `OmniSearchPalette` at `:349` and Cmd/Ctrl+K (`:94` change note), connectivity status pill with `aria-label` derived from live network state at `:404`, `ThemeToggle` at `:428`, alerts dropdown at `:436`, account menu at `:450`.
- Landmark: `<main id="main-content" role="main" tabIndex={-1} ...>` at `:493`. `CompareTray` sits inside the main at `:509`.
- Offline strips and impersonation/profile-error banners are rendered by this layout (`src/layouts/AppLayout.tsx:14` responsibility).

**Public shell** — `src/layouts/PublicLayout.tsx`:
- Root is `<div className="dark public-editorial min-h-screen ... bg-surface-950 text-surface-50 ...">` at `:73` — the public tree is **pinned dark-editorial in both themes**.
- Skip link at `:75`, desktop `nav aria-label="Primary"` at `:92`, mobile `nav aria-label="Mobile"` at `:133`, `<main id="main-content" tabIndex={-1}>` at `:172`, footer at `:176`.

**Landmark contract:**
- Both shells render exactly one `<main id="main-content">` with `tabIndex={-1}` (`src/layouts/AppLayout.tsx:493`, `src/layouts/PublicLayout.tsx:172`), and `src/hooks/useRouteFocusReset.ts:43` moves focus there on pathname change (registered in both layouts — `AppLayout.tsx:106`, `PublicLayout.tsx:39`).
- The outer `<Suspense>` route fallback no longer renders a `<main>`; it mounts *inside* the layout landmark. The reason is recorded at `src/App.tsx:43-48`: because `PublicLayout` has no inner boundary, every public lazy swap used to nest a second `<main role="main">` inside `PublicLayout`'s. This is a 2026-11-29 fix and is the contract to preserve.
- Five public pages additionally render their own `<main id="main-content">` (`src/pages/PaiaPage.tsx:65`, `PilotInterestPage.tsx:154`, `PrivacyPage.tsx:74`, `RatesCalculatorPage.tsx:80`, `SupportPage.tsx:136`) — this is inconsistent with the landmark contract above and is logged as a defect in §13, not fixed here.
- Several public pages are `.public-editorial` roots (`PublicLayout.tsx:73`, `src/pages/PilotInterestPage.tsx`, `RatesCalculatorPage.tsx`, `PaiaPage.tsx`, `TermsPage.tsx`, `SourceDetailPage.tsx`, and the dialog/Sheet primitives at `src/components/ui/Dialog.tsx`, `Sheet.tsx`).

**Navigation model:** sidebar-driven with a modal command palette (`OmniSearchPalette`, mounted in the header — `AppLayout.tsx:349`) and a per-page 6-tab drawer (`src/components/map/drawer/DrawerTabBar.tsx:62-67`). Route-level search surfaces are mutually exclusive by store invariant: `OmniSearch XOR SpatialQuery XOR AI builder` (`src/store/overlayRegistryStore.ts:15`).

## 5. Key user journeys

Traced through real component composition.

1. **Front door → sign-in → workspace.** `/` renders `LandingPage` (`src/App.tsx:297`) inside the dark-editorial public shell (`PublicLayout.tsx:73`); `/sign-in` (`src/App.tsx:298`) hands off to `AppLayout` (`:323`), whose sidebar exposes the `public: true` map entries even before sign-in (`CollapsibleSidebar.tsx:178`, `:180`).
2. **Parcel selection → evidence drawer.** `MapPage` (`src/pages/app/MapPage.tsx`) owns viewState and fetching; selection opens `RightDetailDrawer`, whose six canonical tabs are pinned by test contract: `overview`, `planning`, `zoning`, `valuation`, `environment`, `deals` (`src/components/map/drawer/DrawerTabBar.tsx:62-67`; "Do not rename, reorder or remove tabs" per `docs/qa/UNSLOP-AUDIT-2026-11-29.md:27`).
3. **Valuation → rates.** The `Valuation & Rates` tab (`DrawerTabBar.tsx:66`) is the surface behind the `/rates` public calculator (`src/pages/RatesCalculatorPage.tsx`). Rates delegate to the canonical municipal entry; no figure is hardcoded in the UI (contract in `docs/engineering/domains/municipal-valuation.md`, hardcode debt listed in `.claude/rules/municipal-valuation.md`).
4. **Spatial constraint → tool strip.** `MapSearchZone` morphs from the command bar into the active tool's parameter strip (`src/pages/app/map/MapSearchZone.tsx:5-9`, `:21`), tool state lives in the overlay registry with single-primary-tool exclusivity `select XOR draw XOR measure XOR buffer XOR drag` (`src/store/overlayRegistryStore.ts:13`).
5. **Symbology loop (closed on this branch).** `LayerPanel` writes a symmology config into a Zustand store; `MapPage` reads `layerSymbologyConfigs` (`src/pages/app/MapPage.tsx:371`, `:593`) and passes each layer's `symbologyConfig` into `ActiveVectorLayer` (`:5150`), which is the step the change note at `:156` identifies as previously missing. The bridge store documents itself as the reason a configured renderer reaches the paint (`src/store/layerSymbologyStore.ts:1-30`). Configurable symbology is gated on recorded data rights: `rightsBlocked = layerRights !== 'approved'` renders a `role="note"` block and withholds the controls (`src/components/map/SymbologyPanel.tsx:660-688`), and rights default to `unverified` so a layer absent from the registry cannot inherit a permission (`src/registry/mapLayerRegistry.ts:1637-1646`).
6. **Evidence export → verification.** `/verify/:sealId` (`src/App.tsx:307`) re-verifies a sealed report; the sealing/verification suite is the `pbi033` quality test (`package.json` `test:quality` script list).
7. **Appeals.** `/app/appeals` (`CollapsibleSidebar.tsx:185`) drives `ValuationAppealsPage`, one of the four major overlays the registry tracks (`src/store/overlayRegistryStore.ts:12`).

## 6. Workspace anatomy — `/app/map`

`MapPage.tsx` is one large page whose anatomy is decomposed into extracted zone orchestrators plus store-driven composition.

**Zones** (`src/pages/app/map/`, each an orchestrator receiving props and mutating no map state):

| Zone | Purpose | Source |
|---|---|---|
| `MapCanvasZone` | Canvas host: MapLibre GL mount, WebGL-unavailable fallback, unified map container with auto-resize, crosshairs/feature popup/canvas status overlay | `src/pages/app/map/MapCanvasZone.tsx:9-15`; `src/components/map/CoreMapViewer.tsx` |
| `MapToolsZone` | Draw / Buffer / Measure / Selection / Geoprocessing parameter surfaces, measurement HUD, intersection results, single-expanded-contextual-tool exclusivity | `src/pages/app/map/MapToolsZone.tsx:10-16`, `:61-62` |
| `MapStatusZone` | Right/bottom control stack, viewport status bar (EPSG:4326 coordinates, zoom, scale), legend, attribution | `src/pages/app/map/MapStatusZone.tsx:11-19`; the 2026-11-29 duplicate-overlay fix is the change note at `:54` |
| `MapSearchZone` | Top-center morphing strip: command bar ↔ active-tool parameters | `src/pages/app/map/MapSearchZone.tsx:5-9`, change notes `:36-39` |
| `MapWorkspacePanels` | Left discovery panel: 5 collapsible accordions + quick-action rail with 44px targets | `src/pages/app/map/MapWorkspacePanels.tsx:44-45` |
| `MapWorkspaceContext` | State-management root composing the four zones | `src/pages/app/map/MapWorkspaceContext.tsx:11-15` |

Mount points in the page: `<WorkspacePanelLayout>` at `MapPage.tsx:3926`, `<MapWorkspacePanels>` at `:3959`, `<MapSearchZone>` at `:4054`, `<MapToolsZone>` at `:4061`, `<ActiveVectorLayer>` at `:5150`, `<MapStatusZone>` at `:5674`.

**Panel system.** `WorkspacePanelLayout` wraps CollapsibleSidebar / LayerPanel / map viewport / RightDetailDrawer in one `react-resizable-panels` group with percentage constraints (left 15-16% min, 30-35% max; LayerPanel 15-25%; map ≥30%; drawer 20-45%, collapsible to 0%), a cookie/localStorage hybrid storage adapter with hydration guard, accessible resize handle, pointer shielding of the WebGL canvas during drag, and `map.resize()` on every expand/collapse/drag; `<1024px` becomes slide-over sheets isolated from desktop persistence (`src/components/layout/WorkspacePanelLayout.tsx:13-25`).

**Overlay composition.** A canonical `OverlayRegistry` state machine owns zoning, priority and mutual exclusivity (`src/store/overlayRegistryStore.ts:1-30`); `DockedHUDToolbar` consolidates the previously-fragmented floating toolbars into one docked bar with 44px targets and portalled mode menus (`src/components/map/DockedHUDToolbar.tsx:1-32`).

**Canvas layer order** is declarative, not index-churned: `background -> raster basemap -> raster overlays -> vector fills/lines -> vector points/clusters -> symbology -> draw -> selection highlight`, with the legacy `moveLayer` draw-on-top hack gated behind `isStyleLoaded` (`src/components/map/MapCanvas.tsx:15-17`, `:59-61`, hack retained at `:418`, `:447`). Loading / error / empty overlays on the canvas are driven by layer-status events with retry hooks (`:229`, `:254`, `:324`, `:351`).

**Recent branch work (this branch, `feat/symbology-loop-and-map-furniture`)** — verified from working-tree sources and change-note headers, not from commit metadata:
- Symbology loop closed: panel → store → `ActiveVectorLayer` paint (`src/store/layerSymbologyStore.ts:1-30`, `src/pages/app/MapPage.tsx:156`).
- Configurable symbology gated behind recorded data rights with an explanatory notice (`src/components/map/SymbologyPanel.tsx:655-688`, `src/registry/mapLayerRegistry.ts:1637-1646`).
- Furniture filled: a visible map-title badge (previously only an sr-only h1), a working locate-me control that populates a previously-dead `userLocation` source, and a single `SpatialDiagnosticsOverlay` mount with responsive positioning (`src/pages/app/MapPage.tsx:156`); duplicate HUD pill removed (`src/pages/app/map/MapStatusZone.tsx:50`).
- Two "unslop" de-slopping passes on the visible chrome: de-shouted labels, dropped AI sparkles, removed coloured glows, migrated purple accents to sanctioned tokens, raised sub-11px chrome to 11px, replaced emoji-as-icons, named transition properties instead of `transition-all` (`docs/qa/UNSLOP-AUDIT-2026-11-29.md:17-19`; component-level notes e.g. `src/pages/app/map/MapSearchZone.tsx:36-39`, `src/components/map/DockedHUDToolbar.tsx:36-38`).
- 42 unslop findings remain open by audit count (`docs/qa/UNSLOP-AUDIT-2026-11-29.md:9-10`) — the de-slopping is **not** complete.

## 7. Design tokens and shared primitives

### 7.1 Token source

`src/index.css` is the single source of truth, combining `@theme` (`:113`), `:root` (`:312`), `.dark` (`:405`), and the `.public-editorial` carve-out (`:626-652`, selector at `:628`, `--color-surface-950: #020617` at `:639`). Archived `src/theme/*.ts` files were removed 2026-08-04 and must not be restored (`src/index.css:36` change note, `.claude/rules/design-tokens.md`).

Surface literals are declared in `:root` (`:345-354`) and flipped in `.dark` (`:448-457`); the `.public-editorial` block re-pins them to the light literals (`:629-651`) so the public tree stays dark-editorial even under `html.dark`. Every other component resolves surfaces via `@theme` indirection (`src/index.css:248-256`). **Gaps in the mapping are silent:** `--color-surface-950` aliases `var(--surface-950)` in `@theme` (`:257`), but `--surface-950` is only defined inside `.public-editorial` (`:639`) — it was deliberately removed from `:root`/`.dark` on 2026-11-07 (`:64`), so outside that root the variable is unresolved. Shades outside 50-950 do not exist and yield no styling rather than a compile error (`src/index.css:37`).

### 7.2 Colour

| Category | Tokens | Source | Note |
|---|---|---|---|
| Primary ramp | `primary-50..950` | `src/index.css:118-128` | `@theme` `primary-500 = #0e98d9` (`:123`) |
| Primary live value | `:root` re-pins `--color-primary-500: #006699` and `--color-primary-600: #004e73` (`src/index.css:369`, `:370`); `.dark` re-pins `--color-primary-500: #56b7e4` (`:507`) | | Contrast-driven split; `:root` comment at `:336-351` records the measured ratios |
| Surfaces | `surface-50..900`, flipped by `.dark` (`:303-312`, `:406-415`); `surface-950` only in `.public-editorial` (`:639`) | `src/index.css:248-256`, `:632-641` | `src/components/AGENTS.md:11-14` |
| Semantic status | `state-success`, `state-warning`, `state-error`, `state-info`, `focus-ring` | `:260-264`; values pinned in `:root` `:389-393`, `.dark` `:517`, and re-pinned to the light set inside `.public-editorial` `:647-651` | WCAG-AA text contrast rationale recorded at `:357-362` and the residual-gap log at `:385-386` |
| Fynbos accents | `fynbos-green`, `fynbos-gold` | `src/index.css:131-132` | |
| Zoning categorical ramp | `zoning-residential / commercial / industrial / mixed-use / open-space` | `src/index.css:159-163`; `.dark` re-pin from `:475` | Hue-only signal by design; every zoning badge must also carry its category text label (`src/index.css:152`) |
| Layer category ramp | `layer-cadastre / zoning / landuse / infrastructure / environment / risk / transport` | `src/index.css:199-205`; `.dark` re-pin `:489-495` | |
| Landing accents (landing-only) | `accent-cyan-200..500`, `accent-emerald-200..500`, `accent-amber-200..500`, `accent-rose-300/500/600` | `src/index.css:217-231` | Landing page category accents only, values copied verbatim from Tailwind's own `theme.css` so the re-key is pixel-identical (`src/index.css:185-197`) |
| `indigo-*` alias | full `indigo-50..950` mirror | `src/index.css:233-245` | **Alias, never to be used** — `.claude/rules/design-tokens.md` |
| Zoning dot helpers | `.zoning-residential`, `.zoning-business`, `.zoning-industrial`, `.zoning-mixed-use`, `.zoning-open-space` | `src/index.css:770-774` | Superseded by the ramp; tokens, not classes |

### 7.3 Typography, spacing, elevation, layering

- Fonts self-hosted: `--font-sans` Inter, `--font-display` Space Grotesk, `--font-mono` JetBrains Mono, latin woff2 from `public/assets/fonts/`, no third-party origin (`src/index.css:114-116`, `:19-20`, `:26`).
- Semantic type scale: `--text-display-xl/lg/md`, `--text-h1/h2/h3`, `--text-body/small/meta` with paired `--line-height` and `--letter-spacing` (`src/index.css:282-293`; `--text-body: 1rem` at `:288`).
- Workspace spacing scale `--spacing-workspace-xs..4xl` (`:298-307`; `--spacing-workspace-xs` at `:298`).
- Panel dimension tokens `--panel-left-width: 360px`, `--panel-left-collapsed: 56px`, `--panel-right-width: 480px` (`src/index.css:308-313`; `--panel-left-width` at `:308`, `--panel-right-width` at `:310`).
- Radius scale `--radius-sm/md/lg/xl/2xl/full` (`:315-321`; `--radius-sm` at `:315`).
- Elevation scale `--shadow-elevation-1/2/3` → `--elevation-*` (`:324-326`), strengthened in `.dark`.
- Z-index scale `--z-canvas/status/overlays/controls/tool-strip/rail/dock/drawer/dialog/modal/toast` (`src/index.css:331-341`; `--z-canvas: 0` at `:331`) — components consume these rather than ad-hoc `z-[50]`, e.g. `src/pages/app/map/MapSearchZone.tsx:84` uses `z-[var(--z-tool-strip,30)]`.
- MapLibre controls are styled in the same file: 44px minimum width/height (`src/index.css:580-584`), `focus-visible` outline using `var(--focus-ring)` (`:585-586`), responsive margins at 768/390 (`:38` change note).

### 7.4 Shared primitives

`src/components/ui/` is the kit; `Button` is the reference implementation (both for the shell primitive and for the header block, per `.claude/rules/documentation-headers.md`). Verified primitives include:

`Button` — variant map at `src/components/ui/Button.tsx:81-83` with `default` = `primary` (`:78`), size map at `:91-95` (`min-h-[44px]` on default/sm/icon), base styles at `:79` (`focus-visible:ring-focus-ring`, `focus-visible:ring-offset-surface-50`), `loading` → `aria-busy` at `:105`, and `asChild` via Radix `Slot` (`:66`, PAGE RATIONALE at `:39`); plus `IconButton`, `Input`, `Textarea`, `Label`, `Select`, `Checkbox`, `Switch`, `Tabs`, `Table`, `Dialog`, `AlertDialog`, `Sheet`, `Drawer`, `DropdownMenu`, `Tooltip`, `Toast`, `Toaster`, `useToast`, `ConfirmDialog`, `Spinner`, `Skeleton`, `SkeletonBlock`, `EmptyState`, `ErrorState`, `ApiErrorBanner`, `DataStatusBanner`, `DataFreshnessPill`, `ConnectionDashboard`, `Badge`, `ConfidenceBadge`, `SourceBadge`, `ProvenanceCard`, `Card`, `DepthCard`, `TiltCard`, `Breadcrumb`, `Separator`, `progress`, `ObservedChartContainer`, `PermissionToggle`, `WebGLBackground`, `MapFlythrough`, `ScrollScene`, `AnimatedSection`, `FloatingElement` (all under `src/components/ui/`).

State-specific primitives: `ErrorState` renders `role="alert"` with optional retry (`src/components/ui/ErrorState.tsx:19`, `:20`, `:24`, `:32`) and was migrated from raw red to `state-error` tokens (`:33-34`); `SkeletonBlock` renders pulsing placeholders with pulse disabled under reduced motion (`src/components/ui/SkeletonBlock.tsx:23`, `:32`).

## 8. Interaction and error-state matrix — the ten core states

Requirement text: the ten-state list is stated in `src/components/AGENTS.md:33-35` (Loading, Success, Empty, Error, Unauthorized, Forbidden, Offline, Slow network, Retry, Partial failure). Debounce discipline (never debounce pan/zoom/draw/sliders; debounce search ≥300 ms and viewport persistence ≥2000 ms) is stated at `src/components/AGENTS.md:36-38`.

| State | Implemented? | Where |
|---|---|---|
| **Loading** | Yes, two tiers | Spinner (`src/components/ui/Spinner.tsx`), skeletons sized to final content (`src/components/ui/SkeletonBlock.tsx`, `Skeleton.tsx`; contract at `src/components/AGENTS.md:39-41`), route-level `LoadingFallback` (`src/App.tsx:188-191` — `role="status"` + `aria-live="polite"`), auth gates (`src/components/RequireAuth.tsx:70-71`, `RequireRole.tsx:47`, `:58`, `:60`) |
| **Success** | Yes | Normal data render plus the canvas status overlay (`src/components/map/MapCanvas.tsx:229`) |
| **Empty** | Yes | `src/components/ui/EmptyState.tsx`; canvas empty path (`MapCanvas.tsx:400-401`) |
| **Error** | Yes | `src/components/ui/ErrorState.tsx:66` (`role="alert"`), `src/components/ui/ApiErrorBanner.tsx`, canvas error banner with retry (`MapCanvas.tsx:324`, `:351`) |
| **Unauthorized** | Yes | `src/components/RequireAuth.tsx:70-71` (loading gate keeps its live region), `src/components/TenantAuthGuard.tsx` |
| **Forbidden** | Yes | `src/components/RequireRole.tsx:62` (`role="alert"` after one claims refresh), tenant/permission surfaces |
| **Offline** | Yes, layered | `useNetworkStatus` (imported and wired in `src/layouts/AppLayout.tsx`); the connectivity pill separates browser-offline from remote-probe degradation — responsibility stated at `src/layouts/AppLayout.tsx:14`; `src/components/ui/ConnectionDashboard.tsx` |
| **Slow network** | Yes | `src/hooks/useSlowNetwork.ts` — 3000 ms threshold (`:43`), `registerRequest` (`:49`), `registerResponse` (`:64`), `isSlowNetwork` (`:69`) |
| **Retry** | Yes, explicitly | `ErrorState` renders a Retry button when `onRetry` is supplied (`src/components/ui/ErrorState.tsx:79-80`); the shared Button exposes `aria-busy` for its own loading state (`src/components/ui/Button.tsx:105`); the canvas retry affordance re-queries the failed layer (`src/components/map/MapCanvas.tsx:377`) |
| **Partial failure** | Not verified as a single dedicated surface | Layer-level degradation is modelled via `DataStatusBanner` and `ConnectionDashboard`, but **no single "partial failure" component, state name, or test asserting that label was found**. Marked **NOT IMPLEMENTED as a discrete state** |

## 9. Accessibility acceptance — what is real

Verified in source:

- **Landmarks:** one `<main id="main-content" role="main" tabIndex={-1}>` in the authenticated shell (`src/layouts/AppLayout.tsx:493`); `<main id="main-content" tabIndex={-1}>` in the public shell (`src/layouts/PublicLayout.tsx:172`). Suspense fallbacks deliberately carry no landmark (`src/App.tsx:43-48`).
- **Skip link:** both layouts (`AppLayout.tsx:231`, `PublicLayout.tsx:75`).
- **Focus management:** `useRouteFocusReset('#main-content')` on pathname change (`src/hooks/useRouteFocusReset.ts:43`, wired at `AppLayout.tsx:106`, `PublicLayout.tsx:39`).
- **Focus visibility:** `--focus-ring` token (`src/index.css:393` light, `:517` dark), applied to MapLibre controls via `focus-visible` (`src/index.css:585-586`), and required on landing roots through `focus-visible:outline-[var(--focus-ring)]` (requirement stated at `src/index.css:622`). Button's focus-ring offset uses `surface-50` rather than literal white (`src/components/ui/Button.tsx:38`, `:79`).
- **Touch targets:** 44px minima on MapLibre controls (`src/index.css:580-584`), on default/`sm`/`icon` button sizes (`src/components/ui/Button.tsx:91-95`), on quick-action canvas tools (`src/pages/app/map/MapWorkspacePanels.tsx:44-45`, with `min-h-[44px] min-w-[44px]` on the rail buttons at `:237`, `:248`, `:258`), and on the docked HUD toolbar (`src/components/map/DockedHUDToolbar.tsx:14`, with `min-h-[44px] min-w-[44px]` on every control at `:197`, `:222`, `:340`, `:358`, `:446`, `:465`, `:483`).
- **Live regions:** `aria-live="polite"` auth/role gates (`src/components/RequireAuth.tsx:70-71`, `src/components/RequireRole.tsx:47`, `:58`, `:60`), AI-generating panels (`src/components/ai/AreaSummaryPanel.tsx:209`, `src/components/ai/MarketChatPanel.tsx:167`), export status (`src/components/export/ExportChoiceDialog.tsx:474`), landing cinematic chapter announcements (`src/components/landing/cinematic/A11yManager.tsx:58-59`).
- **Icon-only controls:** the token gate fails unlabelled icon-only buttons, parsing with the TypeScript AST rather than a regex (`scripts/qa/verify-ui-ux-static-tokens.mjs:1-30`, CHANGE NOTES B2 at `:32-35`); `aria-label`s are present throughout the header (`src/layouts/AppLayout.tsx:404`, `:436`, `:450`, `:272`, `:329`, `:342`).
- **Colour-contrast evidence:** WCAG ratios for state, zoning and layer ramps are documented as comments with measured values in `src/index.css:362-377`, `:439-452`, `:134-157`, `:185-197`.

Audit reports are reports, not proof: `docs/qa/UI_UX_AUDIT.md`, `docs/qa/accessibility-audit.md`, `docs/qa/ACCESSIBILITY_AUDIT.md` (two similarly named files coexist), `docs/performance/03-ACCESSIBILITY-AUDIT.md`, `docs/qa/route-navigation-accessibility-20261102.md`. Treat all as dated claims.

**Not implemented / residual (stated, not fixed):**
- On the deeper inset shade `surface-200` (`#E2E8F0`), `state-success` is 4.07:1 and `state-warning` 4.26:1 — explicitly logged as a residual, unfixed gap in `src/index.css:385-386`.
- Portal-rendered content outside the `.public-editorial` root is not covered by the editorial pin; `src/index.css:609` classifies this as residual dark debt.
- Five public pages render their own duplicate `<main id="main-content">` inside `PublicLayout`'s landmark (§4).

## 10. Motion and performance budget

**Motion contract.**

- Global reduced-motion block collapses all animation/transition to 0.01ms (`src/index.css:789-802`; rationale at `:779-783`), with `animate-spin` exempt because it is the loading affordance inside a button (`:782-783`, `:799-802`).
- JS animations are handled by `MotionConfig reducedMotion="user"` wrapping the provider tree (`src/App.tsx:278-426`, rationale at `:74`).
- `useReducedMotion()` is used per-component on landing sections (`src/components/landing/HeroSection.tsx:222`, `CTASection.tsx:82`, `PricingSection.tsx:157`, `ArchitectureEngineeringSection.tsx:148`, `AppScreensExplorer.tsx:360`) and in `SkeletonBlock` (`src/components/ui/SkeletonBlock.tsx:57`).
- **Inert animation classes (defect, not fixed):** `Dialog`, `AlertDialog`, `Sheet` and `Drawer` content carry `animate-in / animate-out / zoom-in-95 / slide-in-*` classes that do nothing — there is no `tailwindcss-animate` plugin and no Tailwind config file in this project, so those overlays have never animated (computed `animation-duration: 0s`); the claim, the measurement, and the observation that the file headers are stale are all recorded at `src/index.css:786-788`.

**Performance evidence — this is the honest state of it.**

- No repository artifact contains the numbers "LCP 766 ms / CLS 0.28" for `/app/map`. A working-tree search of `docs/` and `artifacts/` for `766` and for a `0.28` CLS value returns no such pairing; the figure is recorded here as **previously asserted, artifact not located — NOT VERIFIED**, and it must not be promoted to a current measurement.
- The Lighthouse run folder `artifacts/lighthouse/` holds six raw reports — `report.json`, `landing-desktop.json`, `landing-mobile.json`, `signup-desktop.json`, `signin-desktop.json`, `local-dev-desktop.json` — and **every one of them is a public route** (`landing-desktop.json:6` `finalUrl: https://capewise-fd-dev.web.app/`; `local-dev-desktop.json:6` `finalUrl: http://localhost:3000/`). There is no `/app/map` run among them, so the authenticated workspace has no Lighthouse artifact in this repository at all.
- What those artifacts do contain, for the landing route on Lighthouse 13.5.0, fetched 2026-11-02T16:19:25Z (`artifacts/lighthouse/landing-desktop.json:2`, `:7`): desktop **LCP 4004 ms** (`:72`) and **CLS 0** (`:190`); mobile **LCP 5953 ms** (`artifacts/lighthouse/landing-mobile.json:70`) and **CLS 0** (`:188`).
- The canonical `/app/map` lab samples that *do* exist are dated 2026-11-02 and are explicitly labelled n=1 diagnostic samples on the dev deployment: `/app/map guest` — Performance 43, **LCP 5.6 s**, TBT 2,860 ms, **CLS 0**, A11y 96, SEO 100, with the note that the Lighthouse state is not authenticated and not representative of device-GPU usage (`docs/qa/PERFORMANCE_BASELINE.md:15-21`; same sample repeated in `docs/qa/CORE_WEB_VITALS.md:22-23`).
- Field Core Web Vitals are **NOT RUN** — the approved field target is p75 LCP ≤ 2.5 s across routes, but the doc records "NOT RUN / no data source evidenced" for field LCP, INP and CLS, with no real-user cohort or distribution (`docs/qa/CORE_WEB_VITALS.md:13-25`).
- Other Lighthouse artifacts under `docs/performance/artifacts/` carry far worse per-route values (e.g. `docs/performance/05-PAGE-AUDIT.md:163` records a mobile LCP of 12,804 ms on a route whose LCP element is a paragraph rather than the map canvas, and `:140-141` flags the reported subparts as an unresolved anomaly). These are different routes and dates; do not mix them into an `/app/map` claim.
- Budget text (limits, route inventory, bundle analysis) lives in `docs/performance/07-PERFORMANCE-BUDGET.md` and `docs/performance/01-ROUTE-INVENTORY.md`; a public landing metric must be stated per viewport because `docs/performance/02-BUNDLE-ANALYSIS.md:278` records that viewport, not a single landing number, governs.
- CLS design controls that are real: skeleton loaders sized to final content (`src/components/AGENTS.md:39-41`, `src/components/ui/SkeletonBlock.tsx`), horizontally-resizable panels that resize the canvas deterministically (`src/components/layout/WorkspacePanelLayout.tsx:22`), and viewport persistence debounced at 2000 ms (`src/components/AGENTS.md:36-38`).

## 11. Not implemented — what the v0.2 proposal wanted and the source does not have

Explicitly separated so nothing proposed reads as shipped.

1. **A second token set.** `docs/DESIGN_SYSTEM.md:16-31` proposes `--cw-*` variable names with values intentionally unset; those tokens do not exist in `src/index.css`, which implements the primary/surface/state system above. The proposal's own guard text says not to create a second token set.
2. **A shipped component list matching the proposal's names.** The v0.2 baseline named component names that required confirmation against the source tree; the shipped primitives are the ones in §7.4, which match neither the proposal naming nor a shadcn-only claim (`docs/DESIGN.md:22` says "shadcn/ui components"; the source is Radix primitives plus locally authored wrappers — `src/components/ui/Button.tsx:32-34`).
3. **A single, scripted performance budget gate.** `docs/qa/CORE_WEB_VITALS.md` records field data as NOT RUN and there is no script enforcing a performance budget route-by-route (§10).
4. **A discrete "Partial failure" state surface.** §8.
5. **Edge-case-correct geometry validation.** `docs/engineering/domains/spatial-and-projections.md` (via its adapter) records self-intersecting rings as detected today and crossing/orphan checks as pending; this is a correctness gap, not a design one.
6. **A removal of the duplicate accessibility audits / duplicate design docs.** Both exist side by side: `docs/qa/accessibility-audit.md` and `docs/qa/ACCESSIBILITY_AUDIT.md`, and root `DESIGN.md` with `docs/DESIGN.md` / `docs/DESIGN_SYSTEM.md` (§13).
7. **`surface-950` as a general surface.** Not implemented and explicitly out of contract (`src/components/AGENTS.md:11-14`).

## 12. Open design questions

These are unresolved because the source does not decide them; they are listed, not answered.

1. Which document owns design intent — root `DESIGN.md` (this file), `docs/DESIGN.md`, or `docs/DESIGN_SYSTEM.md`? `docs/DOCUMENTATION_MAP.md:73` registers all three for "Design intent + tokens contract".
2. Should the five public pages keep their own `<main id="main-content">` inside `PublicLayout`'s landmark, or should they conform to the single-landmark contract?
3. Does `--color-surface-950: var(--surface-950)` in `@theme` (`src/index.css:257`) deserve removal, given `--surface-950` only exists inside `.public-editorial` and the alias is therefore unresolvable everywhere else?
4. Is "partial failure" a distinct state to build, or is per-surface degradation (data status banner + connection dashboard) the accepted answer?
5. Should the inert overlay animation classes be wired to a real plugin, or stripped so file headers stop asserting animations that never run?
6. Should the 42 remaining unslop findings be cleared, and does the de-slopping standard apply to surfaces beyond `/app/map`?

## 13. Defects found in code or other docs (reported, not fixed)

1. **Duplicate `<main>` landmarks in public pages.** `src/pages/PaiaPage.tsx:65`, `src/pages/PilotInterestPage.tsx:154`, `src/pages/PrivacyPage.tsx:74`, `src/pages/RatesCalculatorPage.tsx:80`, `src/pages/SupportPage.tsx:136` each render `<main id="main-content">` while `src/layouts/PublicLayout.tsx:172` already renders one for the same subtree — a regression of the landmark contract fixed at `src/App.tsx:43-48`.
2. **`--color-surface-950` is an unresolvable alias outside `.public-editorial`.** `src/index.css:257` aliases a variable only defined at `src/index.css:639`. Silent no-op class of bug.
3. **Stale file headers on the overlay primitives.** `src/components/ui/Dialog.tsx`, `AlertDialog.tsx`, `Sheet.tsx`, `Drawer.tsx` claim slide/zoom enter-exit animations that cannot run; the measurement is recorded at `src/index.css:786-788`.
4. **Competing design documents.** Root `DESIGN.md`, `docs/DESIGN.md` (`LAST-VERIFIED: 2026-11-03`) and `docs/DESIGN_SYSTEM.md` (`LAST-VERIFIED: 2026-10-09`, "Edition 0.2 — Proposed conventions") all describe design; `docs/DOCUMENTATION_MAP.md:73` registers them together without a single owner.
5. **Competing accessibility audits.** `docs/qa/accessibility-audit.md` and `docs/qa/ACCESSIBILITY_AUDIT.md` both exist (case-distinct on a case-sensitive filesystem) plus `docs/performance/03-ACCESSIBILITY-AUDIT.md`.
6. **Unverifiable performance figure in circulation.** The "LCP 766 ms / CLS 0.28" figure cannot be located in any repository artifact; the only `/app/map` lab sample is 2026-11-02 LCP 5.6 s / CLS 0 / n=1 (`docs/qa/PERFORMANCE_BASELINE.md:21`). Any document or prompt carrying the former should be corrected to the latter or labelled unverified.
7. **Documented-date mismatch risk.** `src/index.css` and `src/pages/app/MapPage.tsx` were being edited by other work during this inspection, so line anchors cited here for those two files may drift; both files are cited by token/component symbol as well as line.
8. **Token-gate enforcement gap acknowledged in its own hook.** `scripts/hooks/ui-token-guard.sh:15-25` documents that `ui:tokens` is absent from CI and from pre-push, so the token contract currently depends on a local editor hook.
9. **Stale runtime-pin citation in the scoped instruction file.** `src/components/AGENTS.md:21` points the `.public-editorial` carve-out pin at `src/index.css:457-476`, but the block now lives at `src/index.css:626-652`. Same governance-marker problem in that line (`AGENTS.md` §7, LPD-005) — flagged, not fixed.
10. **Raw Tailwind palette still used on a map chrome tile.** `src/pages/app/map/MapWorkspacePanels.tsx:282` styles a quick-action button with `text-emerald-700 dark:text-emerald-300` and `bg-emerald-500/10` (and `:529` for a second tile) rather than `primary-*`/`state-*` tokens; the token gate's forbidden-palette list does not include `emerald-*`, so it passes `npm run ui:tokens`.
11. **No Lighthouse artifact exists for the authenticated workspace.** `artifacts/lighthouse/` holds only public-route runs (`report.json`, `landing-desktop.json`, `landing-mobile.json`, `signup-desktop.json`, `signin-desktop.json`, `local-dev-desktop.json`), so no `/app/map` measurement can be reproduced from this repository.
12. **Out-of-repo rule drift on `surface-950`.** The repo adapter sanctions `surface-950` inside `.public-editorial` (`.claude/rules/design-tokens.md`), matching `src/index.css:626-652`; the user-global rule at `/home/mr/.gemini/config/rules/design-tokens.md` still states it is "outside the documented usage range. Do not reach for it." The code and the repo adapter agree; the global copy is stale.