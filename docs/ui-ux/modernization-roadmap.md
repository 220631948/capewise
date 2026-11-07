<!--
FILE: docs/ui-ux/modernization-roadmap.md
PURPOSE: UI/UX design document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise — Phased Modernization Roadmap

Date: 2026-08-04 · Companion doc: `audit.md` in the same folder (all findings + evidence).

Guiding principles: preserve business logic; token-clean, a11y-correct, mobile-capable,
perf-sane UI; validate every phase in the Firebase Emulator before deploying; **each phase is
gated on explicit approval before implementation begins.**

## Dependency graph

```
Phase 1 ──► Phase 2 ──► Phase 3 ──► Phase 4 ──► Phase 5
```

(Phase 1 is the only entry point; the rest are sequential with a single pipeline of approval.)

---

## Phase 1 — Integrity, Auth, Tokens, and Truth

**Goal:** stop lying to users and the data layer; establish a bulletproof token foundation before
any visual work.

### 1.1 Data integrity (CRITICAL C1)
- Replace `useDeals` fabricated-localStorage fallback with explicit error + empty state; never
  synthesize records. Add a `dataSource: 'live' | 'error'` marker surfaced in the UI (toast/banner).
- **Complexity:** L · **Impact:** Critical (trust) · **Risk:** low.
- **Verify (emulator):** kill Firestore read → UI shows error state, no fake deals; restore → live.

### 1.2 Authorization posture (H8)
- Route all 8 unprotected `/app/*` routes through `RequireAuth` + `TenantAuthGuard`, consistent
  with the other 26.
- **Complexity:** S · **Impact:** High (security) · **Risk:** low; confirm no legitimately-anonymous
  route exists.

### 1.3 Honest dashboards (H17)
- Replace hardcoded dashboard statistics with live queries; `DataStatusDashboard` computes from
  Firestore. Add skeleton loading + empty states.
- **Complexity:** M · **Impact:** High (trust/operations) · **Risk:** medium — query budget; batch
  reads, cache, and cap card counts.

### 1.4 Token hardening (H3, H4, H5, L1)
- Define `--surface-950` (and any other referenced shade) in `@theme` + both roots.
- Unify the two divergent dark definitions (single source: `index.css`).
- Purge dead `capeTownPalette.ts` (`CAPE_TOWN_CSS_TOKENS`) and its imports.
- Fix dark-theme contrast to ≥4.5:1 for text surfaces (recompute `surface-300/400/500` pairs).
- Migrate ~90 invalid shade classes + raw red/white/slate/zinc to tokens; delete ~100+
  raw-color bypasses. Keep `primary-*`/`surface-*`/`state-*` only.
- **Complexity:** L (token) + M (migration) · **Impact:** High · **Risk:** medium (wide blast
  radius) — do token+contrast first, migration is mostly mechanical find/replace verified by
  screenshots + contrast checker.

**Phase 1 exit:** no fabricated data; uniform authz; live dashboards; no undefined tokens;
dark mode passes AA.

---

## Phase 2 — Accessibility Foundation

**Goal:** WCAG 2.1 AA baseline and consistent feedback.

- **2.1** Skip link (first tab stop → `#main-content`). **[H2]**
- **2.2** Toast system (`ui/toast.tsx`, Radix + `aria-live=polite`) + `Alert` primitive; replace
  46 `alert()` calls and 16 `window.confirm` with toast + styled confirm dialog; add delete
  confirmations. **[H6, H7]**
- **2.3** DealsPage modal + mobile drawer: focus trap, Escape, return-focus (adopt Radix Dialog).
  **[H12]**
- **2.4** `DialogContent` max-height + overflow; bump icon-only close buttons to 44 px touch
  targets. **[H13, H14]**
- **2.5** Wrap app in `MotionConfig reducedMotion="user"`; convert the 5 hand-rolled
  `useReducedMotion` sites to the config. **[H15]**
- **2.6** Live regions for async status (load, filter, save) via shared `LiveStatus`/toast. **[H16]**
- **2.7** aria pass: `aria-invalid`/`aria-describedby`/`role=alert` on forms; `role=switch` on
  PermissionToggle; `role=progressbar` + `aria-valuenow` on Progress; `aria-busy` on loading
  Button; `aria-label` on icon-only buttons. **[M6, M7]**
- **2.8** Shared PageHeader component → consistent h1/semantics per page. **[M14]**

**Complexity:** M per item · **Impact:** High (a11y + UX consistency) · **Risks:** low-medium;
toast swap touches every page (wide but mechanical). Emulator/browser-verify with keyboard-only +
screen-reader pass.

---

## Phase 3 — MapPage, Mobile & Responsiveness

**Goal:** first-class mobile map experience; eliminate rendering storm.

- **3.1** Decompose `MapPage.tsx` (1500 lines) into focused hooks/components (map core,
  layers, panels, selection, drawing). **[C2]** Introduce a guard/dedup so `moveLayer`+style
  restyle runs at most once per data change (debounce `styledata`). **[C2]**
- **3.2** Responsive floating panels: all map panels get `sm/md/lg` width + mobile sheet/bottom
  behavior; `OsintDrawer` mobile width; stacked panel/map fixed. **[H10, M17]**
- **3.3** `DataStatusDashboard` + `RightDetailDrawer` horizontal scroll wrappers. **[H11, M18]**
- **3.4** Mobile header nav (hamburger + drawer) so map routes are navigable on phones. **[H1]**
- **3.5** Add `2xl:` tier and apply to desktop-heavy pages (map, analytics, dashboards). **[M16]**
- **3.6** Touch-target pass (≥44 px) on map FABs/toolbars, TasksPage rows, header icons. **[§8]**

**Complexity:** H · **Impact:** Very high (primary UX) · **Risks:** high — map is the core
surface; keep GIS logic intact, refactor behind behavior-preserving tests + screenshot diffs;
emulator-verify Firestore interactions unchanged.

---

## Phase 4 — Performance & Code-Splitting

**Goal:** fast first paint, route-aware loading.

- **4.1** Fix `manualChunks` so the GIS split (vendor-gis: deck.gl/maplibre/@vis.gl) actually
  emits; keep maplibre off the landing route. **[C3]**
- **4.2** Route-level `lazy()` for map pages (Map, Map3D, Deal, Analytics) + `React.Suspense`
  fallbacks; remove `pdf-lib`/`d3`/`recharts` from the global path (dynamic import on-demand).
  **[C3, H9]**
- **4.3** Defer Google Maps script (`APIProvider` load) until a route actually needs it. **[C3]**
- **4.4** Memoize context providers (`Theme`, `Environmental`, `Workspace`, `Compare`,
  `Impersonation`). **[M10]**
- **4.5** Reduce `useProfile` listeners (batch/selective) + local cache update instead of full
  re-fetch. **[M9]**
- **4.6** Image optimization: dimensions + `loading=lazy`; font via preloaded `link` with
  `display=swap`; SW precache runtime assets. **[L7, L8]**

**Complexity:** M–H · **Impact:** High (LCP, INP, data cost) · **Risks:** medium — route splitting
can change load-order timing; gate bundle-size regressions in CI (compare `dist/` sizes).

---

## Phase 5 — Component Library & Consistency

**Goal:** one set of primitives, one set of patterns.

- **5.1** Button/Badge variant taxonomy fix (dedupe `default`≡`primary`; align Badge variants to
  Button). **[M1]**
- **5.2** Add `tailwindcss-animate` (restores Dialog/Drawer/Sheet/select animations). **[M4]**
- **5.3** `Card` → `cn`/`tailwind-merge`; fix Badge/Sheet `surface-950`. **[M5]**
- **5.4** Consolidate duplicates: `CollapsibleSidebar` (layout vs workspace), `WorkspaceLayout`,
  `StreetViewCard`, `PriceForecastChart`; remove dead `FloatingLayerRegistry`; adopt or prune the
  11 dead `ui/` primitives. **[M2, M3]**
- **5.5** Shared Spinner; unify 4 loading patterns. **[M7]**
- **5.6** Consolidate 6 bespoke search/autocomplete into one shared combobox. **[M8]**
- **5.7** Typography: enforce scale (kill `text-[7-11px]`), reduce `transition-all` → targeted
  properties. **[M11, M12]**
- **5.8** Add missing primitives as needed (Table, Tooltip, DropdownMenu, Popover, Avatar,
  DatePicker, FileUpload) and migrate bespoke inlines. **[§5]**
- **5.9** Virtualize large lists (tasks, parcels, annotations, deals). **[M13]**

**Complexity:** M per item · **Impact:** High (maintainability + consistency) · **Risks:** low-
medium; wide but mechanical. Verify visually + eslint `--quiet` per AGENTS.md.

---

## Cross-cutting

- **Testing/verification discipline (all phases):** lint → unit → emulator (Auth/Firestore/Storage/
  Functions/rules/indexes/triggers) → browser replay → regression. Changes land only after the
  emulator pass and a visual/contrast check.
- **Chunk-size regression guard** introduced in Phase 4 and enforced afterward.

---

## Approval gates

- Phase 1 → get explicit approval before coding.
- Phase 2 → after Phase 1 verified & merged.
- Phase 3 → after Phase 2.
- Phase 4 → after Phase 3.
- Phase 5 → after Phase 4.

Each gate: present what changed, verification evidence, and the diff summary.
