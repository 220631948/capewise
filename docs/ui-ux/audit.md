<!--
FILE: docs/ui-ux/audit.md
PURPOSE: UI/UX design document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise — UI/UX & Engineering Audit

Date: 2026-08-04
Scope: Visual design system, component library, page/workflow structure, accessibility,
responsiveness, performance, and data-integrity correctness of the CapeWise frontend
(`/home/mr/Desktop/firebase-project`).

Severity legend: **CRITICAL** (correctness/data-integrity/safety, or blocks usable mobile UX) ·
**HIGH** (significant quality, a11y, or perf debt with user-visible impact) · **MEDIUM** (consistency,
maintainability, moderate UX debt) · **LOW** (polish, cleanup).

---

## 1. Executive Summary

CapeWise has a strong architecture foundation: a complete route registry, a provider-driven
feature shell, a Radix-based primitive layer, and disciplined Firestore listeners. However, the
frontend is currently a **desktop-first, engineering-quality artifact** rather than a
**production SaaS product**. The audit surfaced:

- **3 CRITICAL** issues — one is a silent data-integrity failure (fake "deals" are manufactured when
  Firestore reads fail), one is a real rendering-storm risk on the primary map page, one is an
  unbounded bundle (3.55 MB raw / ~1 MB gzip) executing on every route including the marketing
  landing page.
- **~20 HIGH** issues spanning mobile navigation unreachability, WCAG 2.1 AA contrast failures,
  no skip-link, 46 `alert()` calls, dark-mode token mismatches, and a broken code-splitting intent.
- A large **MEDIUM** tail (duplicate components, dead code, fragmented loading/empty/error
  patterns, hardcoded dashboard data) that is low-risk, high-craft work.

Every finding below was verified by reading the source; line references point at the decisive
location. No implementation has been performed — this document and the accompanying roadmap are
for approval before any code changes.

---

## 2. Methodology

Six parallel exploration passes (read-only) covered: design system; component library;
pages & workflows; accessibility; responsiveness; performance & build. Findings were cross-checked
across passes to remove false positives and to attach concrete `file:line` evidence.

---

## 3. Severity-Ranked Findings

### CRITICAL

| # | Finding | Evidence |
|---|---------|----------|
| C1 | **Silent fake-data fallback corrupts trust.** `useDeals` fabricates deals into `localStorage` when the Firestore read throws, and the UI labels them as real deals. Any transient Firestore error silently shows manufactured data as if real — a data-integrity violation for a property-intelligence product. | `src/hooks/useDeals.ts` (catch → `localStorage` seed + success-style set) |
| C2 | **Map rendering storm.** `MapPage` subscribes to `styledata` + `idle` events and repeatedly calls `moveLayer` for every style/data change; combined with 30+ `useState` / 15+ `useEffect` / 10+ `useMemo` on a single ~1500-line component, this can trigger unbounded style recalculation during buffer/parcel operations. | `src/pages/app/MapPage.tsx` (map event handlers; 30+ state hooks) |
| C3 | **Unbounded eager bundle + eager Google Maps script.** Shipped build contains a single 3,551,682 B (≈1,015,322 B gzip) `vendor-firebase-*.js` chunk containing maplibre-gl, d3, recharts, pdf-lib, motion, cobe, turf, algoliasearch, lucide-react — modulepreloaded on **every** route including `/` (landing). `APIProvider` additionally injects the full Google Maps JS (~1 MB) eagerly for all users. The intended `manualChunks` GIS split was never emitted. | `dist/` inspection vs `vite.config.ts:16-33`; `src/App.tsx:122-131` eager `APIProvider` |

### HIGH

| # | Finding | Evidence |
|---|---------|----------|
| H1 | **Mobile navigation unreachable on map routes.** On route-map pages the header nav is hidden, so mobile users on `/app/map` have no hamburger, no back affordance, and no way to reach other sections. | `src/layouts/AppLayout.tsx` (conditional header hiding) |
| H2 | **No skip link.** Keyboard and screen-reader users must tab through nav on every page; no `skip-to-content` exists. | global search (none found) |
| H3 | **Dark-mode contrast failures (WCAG AA).** Verified ratios: `surface-400 #636056` on `#282826` = **2.36:1**; `surface-400` on `#1c1c1b` = 2.76:1; `surface-300 #4d4b43` on `#1c1c1b` = **1.97:1**; `surface-500 #7e7b70` on `#f5f5f3` = 3.82:1; `zinc-500 #71717a` on `#09090b` = 4.17:1. Body text and secondary labels fail 4.5:1. | `src/index.css:103-112` (dark vars) + contrast math |
| H4 | **`--surface-950` token does not exist.** The `@theme` block and both light/dark roots define `surface-50…900` only; 30+ usages of `surface-950` (e.g. `text-surface-950`, `bg-surface-950`) are silently dropped by Tailwind v4. Any dark text on light cards therefore falls back to inherited color. | `src/index.css:41-50`; grep across `src` |
| H5 | **Two divergent "dark" definitions.** `src/theme/colors.ts` defines a dark theme that is inconsistent with `src/index.css .dark`, and `CAPE_TOWN_CSS_TOKENS` in `src/theme/capeTownPalette.ts:67-77` is **dead code** (never injected/consumed). Theme intent is ambiguous. | `src/theme/colors.ts` vs `src/index.css` |
| H6 | **46 raw `alert()` calls** (incl. success alerts) — violates the AGENTS.md rule to use toast/visual feedback; several fire during normal flows (e.g. after delete). | grep `alert(` across `src` (46 hits) |
| H7 | **No Toast system and no confirm component.** Feedback is fragmented: alerts, inline banners, `window.confirm` (16 call sites). Destructive actions in Deals/Drawings/Annotations delete without confirmation. | grep; `src/components/...` delete handlers |
| H8 | **Unprotected app routes.** 8 `/app/*` routes are reachable without `RequireAuth` (they rely only on the shell guard), inconsistent with the remaining 26. Authz posture is uneven. | `src/App.tsx` route table |
| H9 | **Eager third-party dependency surface.** Every route (incl. landing) pulls 46 `motion/react` importers, deck.gl suite (5 packages), recharts, d3, pdf-lib, cobe, turf, algoliasearch. No route-level dynamic import exists. | `vite.config.ts` manualChunks vs `dist/` |
| H10 | **Map floating panels hard-code widths with no mobile override** (LayerPanel, FilterPanel, RightDetailDrawer, FeaturePopup, AnnotationEditor, FloatingMapFAB, DrawToolbar, DrawingStyleEditor, SpatialDiagnosticsOverlay, RecentActivityPanel, OsintDrawer `sm:w-80`). On phones panels overflow or push the map below the fold. | `src/components/map/*` |
| H11 | **`DataStatusDashboard` table has no horizontal scroll wrapper** — columns clipped on small viewports. | DataStatusDashboard page |
| H12 | **Custom DealsPage modal & mobile drawer lack focus management** (no focus trap, no Escape handling, no return-focus). The platform uses Radix for Dialog/Select/Tabs, but the deals modal is hand-rolled. | `src/pages/app/DealsPage.tsx` |
| H13 | **`DialogContent` has no max-height/scroll** — tall dialogs (multi-section forms) become unreachable on phones. | `src/components/ui/dialog.tsx` |
| H14 | **Icon-only close buttons sized 16–24 px** across Dialog/Sheet/Drawer/feature popups — below the 44 px touch target. | dialog.tsx, sheet.tsx, drawer.tsx, map popups |
| H15 | **`useReducedMotion` used in only 5 of 46 `motion/react` files.** All JS-driven animations ignore the user's reduced-motion preference (CSS media query caps CSS transitions only). No `MotionConfig reducedMotion="user"`. | grep across `src` |
| H16 | **Only 2 live regions in the entire app** (`EmptyState.tsx:36-37`, `ErrorState.tsx:27-28`). Async status changes (load, filter results, save confirmation) are announced to no one. | grep `aria-live` |
| H17 | **Hardcoded dashboard statistics** in TenantDashboard and SuperAdminDashboard, and a fully static `DataStatusDashboard` — numbers don't reflect live data. | dashboard pages |

### MEDIUM

| # | Finding | Evidence |
|---|---------|----------|
| M1 | **Button variant taxonomy broken.** `default` and `primary` variants are byte-for-byte identical; Badge uses a different variant set than Button (`default|secondary|outline|destructive|success`). `primary` semantics leak into raw `bg-primary-*` in ~100+ files. | `Button.tsx:18` vs `Button.tsx:22`; `Badge.tsx` |
| M2 | **Duplicate components.** `CollapsibleSidebar` exists in both `layout/` and `workspace/`; `WorkspaceLayout` duplicated; `StreetViewCard` ×2; `PriceForecastChart` ×2; `FloatingLayerRegistry` is dead code. | grep across `src/components` |
| M3 | **11 of 31 `ui/` primitives are currently dead** (Tabs, Sheet, Drawer, select, AnimatedSection, and others) — either unused or referenced only by unused parents. Kept likely for future work, but they must be wired into the build (they are: they ship in the bundle) — prune or adopt. | component usage scan |
| M4 | **`tailwindcss-animate` plugin missing.** `data-state`/animate-* classes used by Dialog/Drawer/Sheet/select resolve to nothing → silent animation loss. | `tailwind.config.*` / `vite.config.ts` plugin list |
| M5 | **`Card` doesn't use `cn`/`tailwind-merge`** — variant/class overrides are fragile. Badge/Sheet use `text-surface-950` (undefined, see H4). | `Card.tsx`, `Badge.tsx` |
| M6 | **Zero `aria-invalid`/`aria-describedby`/`role=alert`** in page-level forms; error rendering is visual-only. `PermissionToggle` isn't `role="switch"`; `Progress` has no `role="progressbar"`. | form pages, `PermissionToggle.tsx`, `Progress.tsx` |
| M7 | **114 inline `Loader2` spinners** with no shared Spinner primitive and no announced loading state. 4 different loading patterns coexist (centered, inline, skeletons, none). | grep `Loader2` |
| M8 | **6 bespoke search/autocomplete implementations** (Algolia, parcel, address, user, source, annotation) with no shared pattern. | `src/components/**/search*` |
| M9 | **`useProfile` opens 12+ concurrent Firestore `onSnapshot` listeners**; mutations do full re-fetch (N+1) instead of local cache update. | `src/hooks/useProfile*` |
| M10 | **Context values not memoized** in Theme, Environmental, Workspace, Compare, Impersonation providers — consumers re-render on every provider render. | `src/contexts/*` |
| M11 | **`transition-all` dominant (303 vs 240 targeted)** — animates layout properties; custom `duration-300` in ~160 places. | grep across `src` |
| M12 | **1,196 arbitrary `text-[7-11px]` classes** — typography scale is not enforced; tiny type harms readability on mobile. | grep `text-\[` |
| M13 | **No virtualization** on large lists (tasks, parcels, annotations, deals). | list renderers |
| M14 | **Page headers hand-rolled in 3 variants** instead of a shared PageHeader; h1 hierarchy is inconsistent (multiple h1s / missing h1s per page). | across `src/pages` |
| M15 | **EmptyState action API bloat** (3 aliases for one action) and inconsistent usage. | `EmptyState.tsx` |
| M16 | **`xl:` used 3× (OnboardStepper only), `2xl:` never** — no tiers above `lg`; desktop layouts are `lg`-driven. | grep responsive prefixes |
| M17 | **Map stacked panel pushes map below the fold on mobile** (panel+map both full-width stacked). | map page layout |
| M18 | **`RightDetailDrawer` variance table clipped** without scroll. | `RightDetailDrawer.tsx` |

### LOW

| # | Finding | Evidence |
|---|---------|----------|
| L1 | Badge `destructive` uses raw red classes instead of `state-error` token. | `Badge.tsx` |
| L2 | Arbitrary z-index values scattered (no z-token scale). | grep `z-\[` / `z-50` |
| L3 | `DealsPage` exports default inconsistently with other pages (named exports). `Map3DPage` double-export. | page files |
| L4 | `RegisterTenantPage` raw `<input>`s, `catch (err: any)`; inconsistent form patterns vs Radix `Input`. | `RegisterTenantPage.tsx` |
| L5 | `DataFreshnessPill` accepts an unused prop. | component file |
| L6 | `main.tsx` custom root-render re-mount hack; suboptimal for HMR/SSR future. | `src/main.tsx` |
| L7 | Service worker ships but never precaches; no offline cache strategy. | `public/` + SW registration |
| L8 | **Imaging/CLS**: 24 `<img>` without width/height; zero `loading="lazy"`; render-blocking Google Fonts `@import`. | grep across `src` |

---

## 4. Domain Detail — Design System

**Canonical sources of truth (correct per AGENTS.md):** `src/index.css` `@theme` + CSS vars;
`src/theme/colors.ts`. `src/theme/capeTownPalette.ts` is a legacy anchor file whose exported
`CAPE_TOWN_CSS_TOKENS` string (lines 67–77) is never consumed — safe to delete in Phase 1.

- `colors.ts` defines 9 full 50–950 scales: `primary` (ocean blues), `neutral` (mountain slate),
  `success` (winelands emerald), `warning` (fynbos gold), `error` (fynbos rose), `info`, `accent1`
  (GIS purple), `accent2` (OSINT amber), `accent3` (emerald), plus data1–8 (lines 136–145).
- **Violation load:** ~100+ files bypass tokens with raw Tailwind colors
  (`bg-white`, `text-black`, `border-slate-*`, `bg-zinc-*`, `bg-gray-*`). Top offenders (by count):
  MapPage, DealsPage, ParcelDetailPage, DataStatusDashboard, LayerPanel, FilterPanel,
  RightDetailDrawer, AnalyticsPage.
- **Undefined tokens in use:** `surface-950` (30+), plus ~90 occurrences of non-existent shades
  like `zinc-850` / `surface-150` style values that silently no-op.
- **Key hardcoded color smell:** `ErrorState` and `Badge` hardcode `text-red-*` / `bg-red-*` —
  `state-error` should be used so dark mode stays correct.
- **Typography:** inter font via render-blocking `@import` in CSS (should be `<link rel=preload>` +
  `display=swap`); 1,196 arbitrary text-size classes defeat the type scale.

---

## 5. Domain Detail — Component Library

- **31 components** in `src/components/ui/` + `index.ts`, Radix-backed.
- **Radix surface:** only `@radix-ui/react-dialog`, `react-select`, `react-slot`, `react-tabs`.
- **Missing primitives (needed for the roadmap):** `Table`, `Form` (React Hook Form + Zod),
  `Toast`, `Alert`, `Tooltip`, `Accordion`, `DropdownMenu`, `Popover`, `Avatar`, `DatePicker`,
  `FileUpload`. Several already exist as bespoke inlines (tooltips, dropdowns, popovers) that
  should be consolidated.
- **Duplication:** `CollapsibleSidebar` (layout/ + workspace/), `WorkspaceLayout`, `StreetViewCard`
  ×2, `PriceForecastChart` ×2; dead `FloatingLayerRegistry`.
- **`Button`** uses `@radix-ui/react-slot` (`asChild`) — good. Loading state disables + dims but
  lacks `aria-busy`/`aria-disabled`.
- **`Badge`** is a plain span, no `forwardRef`, variant set diverges from Button.

---

## 6. Domain Detail — Pages & Workflows

- **Provider stack** (`App.tsx:122-131`): APIProvider → Auth → Workspace → ConnectionHealth →
  Compare → Environmental → Impersonation → Theme (`defaultTheme="light"`) → Router. All providers
  render eagerly at the root (see C3 perf cost of APIProvider).
- **Routes:** 6 public eager routes via PublicLayout (`/`, `/sign-in`, `/sign-up`,
  `/register-tenant`, `/sources`, `/sources/:sourceId`); 1 standalone eager `/auth/onboard`
  (RequireAuth, outside AppLayout); 34 app routes via TenantAuthGuard + AppLayout. 8 `/app/*`
  routes lack `RequireAuth` (H8).
- **Workflows reviewed:** auth (sign-in/up/register-tenant/onboard), tenant onboarding, workspace
  management, map & parcel detail, deals, tasks, analytics, data status, feature verification,
  tenant permissions, profile, settings, importer. All CRUD flows exist; feedback and confirmation
  are inconsistent (H6/H7).
- **Landing.tsx** uses `<main>` with `overflow-x-hidden` — fine, but it also executes the full
  app bundle (C3).

---

## 7. Domain Detail — Accessibility

- **Good already:** global `focus-visible` ring (index.css:139-140) applied to button/input/select/
  textarea/a; global reduced-motion transition cap (index.css:142-148); Radix Dialog/Tabs/Select
  give focus + ARIA for free.
- **Gaps (HIGH):** no skip link (H2); no focus trap/Escape in DealsPage modal or mobile drawer
  (H12); no `aria-live` outside EmptyState/ErrorState (H16); contrast failures (H3); `surface-950`
  text dropped (H4); no `aria-busy` on loading Button; no `role=switch` on PermissionToggle; no
  `role=progressbar` on Progress; no `aria-invalid`/`aria-describedby` on forms (M6); motion ignores
  reduced-motion preference (H15); 16–24 px close buttons (H14); no form error announcement.
- **Semantics:** duplicated h1/h3 page-header variants (M14); dialog `Description` used as a label
  rather than description.

---

## 8. Domain Detail — Responsiveness

- **Prefix usage:** `sm:` 198 · `md:` 231 · `lg:` 91 · `xl:` 3 · `2xl:` 0. Above `lg` there is no
  layout tier at all.
- **~120 of ~200+ components have zero responsive prefixes** — desktop-only layouts render at
  small widths.
- **Zero-prefix pages:** `Map3DPage` (poor), `TenantPermissionsPage` (partial). Auth pages + Landing
  are fine (mobile-first single column).
- **Best coverage:** MapPage (30 prefixes), ParcelDetailPage (20), TenantSettings /
  FeatureVerification / Analytics (19 each), TasksPage.
- **Top offenders:** floating map panels (H10), DataStatusDashboard table (H11), dialogs (H13),
  touch targets 32–40 px (DrawToolbar, Map3D controls, TasksPage rows, header bell/hamburger),
  `text-[7-11px]` type (M12).

---

## 9. Domain Detail — Performance

- **Build intent vs reality:** `vite.config.ts:16-33` declares `manualChunks` for vendor-react,
  vendor-firebase, vendor-gis, vendor-others; shipped `dist/` contains only vendor-firebase +
  vendor-react — **the GIS split was never emitted**. All heavy libraries merged into one
  3,551,682 B (≈1,015,322 B gzip) chunk preloaded on every page (C3).
- **Config:** `minify: 'esbuild'`, `sourcemap: false`.
- **Framework:** React 19.
- **Map3DPage** mounts `@deck.gl` + `cobe` (DPR 2 continuous render) with no lazy boundaries.
- **`ThreeDMapBackground`** renders 200vw-wide planes on the landing hero — heavy on mobile.
- **Re-render risks:** MapPage event storm (C2); unmemoized context values (M10); 12+ listeners in
  useProfile (M9); full re-fetch after every mutation.
- **Assets:** no `loading=lazy`, no dimensions on 24 imgs (CLS), render-blocking font `@import`,
  SW with no precache (L7/L8).
- **Code hygiene:** `d3` full meta-package for 2 scales; 5 deck.gl packages for one page; 46
  `motion/react` importers; `pdf-lib` bundled globally for one page.

---

## 10. Data-Integrity & Correctness Flags

- **C1 (useDeals fabrication)** is the single most important product-integrity fix — do not ship
  or demo with silent manufactured deals. Fix in Phase 1; gate the deals UI on real data.
- Hardcoded dashboard stats (H17) mislead operators; DataStatusDashboard must compute live.
- 8 routes without `RequireAuth` (H8) create an inconsistent security posture.

---

## 11. Priority Summary (proposed ordering)

1. **Phase 1 — Data-integrity & correctness (C1, H8, H17):** stop fabricated data; lock authz;
   make dashboards truthful.
2. **Phase 1 — Design-token harden (H3, H4, H5, L1):** define `surface-950`, unify dark theme,
   fix contrast, purge dead token file.
3. **Phase 2 — Accessibility (H2, H6, H7, H12, H13, H14, H15, H16, M6):** skip link, toasts,
   focus management, reduced-motion config, live regions, aria on controls.
4. **Phase 3 — MapPage + responsive (C2, H1, H10, H11, H13, M16, M17, M18).**
5. **Phase 4 — Performance & code-splitting (C3, H9, M9, M10, L7, L8).**
6. **Phase 5 — Component library & consistency (M1-M8, M11-M15).**

Full sequencing, complexity/impact estimates, dependencies, and risks are in
`modernization-roadmap.md`.

---

*Compiled from six read-only exploration passes. No code changes made.*
