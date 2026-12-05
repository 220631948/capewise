<!-- FILE: docs/planning/2026-11-08-drawer-modularization-design.md | PURPOSE: Design document for P2 drawer redesign — Option B: modular drawer panels splitting RightDetailDrawer into focused section components. | LAST-VERIFIED: 2026-11-12 | CHANGE NOTES: Draft resolved all Goldfish findings G-001 through G-010; Stage 9 Implementation Readiness passed; pending user approval for implementation. 2026-11-12: annotated §7 tab labels with the implemented label set (visible "Enviro", full name on aria-label/title) — the design's press-and-hold tooltip never shipped. -->

# Drawer Modularization Design — Option B

**Date:** 2026-11-08
**Author:** Elephant (planning architect)
**Approver:** Goldfish review pipeline
**Branch:** `feat/security-token-compliance` (active); target workstream on `feat/map-workspace-redesign-v2`
**Scope:** `src/components/map/RightDetailDrawer.tsx` + `src/components/map/drawer/*`
**P2 Gate:** Goldfish review → Elephant resolution → Stage 9 Implementation Readiness → user approval → implementation

---

## 1. Problem Statement

`RightDetailDrawer.tsx` is a 1,070-line monolith with 31 props that handles all five parcel sections (overview/planning/valuation/environment/deals) plus the drawer shell (tabs, open/close, focus management, glassmorphism shell). The P1 drawer deep-audit (subagent session `ses_e45f610e0ffe3p5AM51xhUyUVW`, completed; findings in session context) identified:

- **Monolith bloat:** 1,070 lines, ~31 props, mixed concerns (shell + 5 section contents)
- **Section crowding:** All five sections render conditionally within one component; no lazy loading
- **Prop drilling:** 31 props passed through shell to section content
- **No section-level ownership:** Editing one section risks regressing others
- **z-index violations:** Drawer scrim uses raw `z-50` (P1 overlay audit, Phase 5)
- **surface-950 violations:** Drawer header/note uses `surface-950` outside `.public-editorial` (LPD-005, P1 token audit)
- **Inconsistent button sizing:** ~12 buttons with slightly different padding (P1 consistency audit)

---

## 2. Goals

1. Split `RightDetailDrawer` into a shell component + 5 focused section panels
2. Each section owns its data, layout, and validation; shell owns open/close/tabs/store sync
3. Lazy-load section content so unused sections don't parse at mount
4. Preserve all existing selection modes, parcel identity, and drawer workflows
5. Zero GIS/statutory/calculation changes (P1 guardrails)
6. All gates green: tsc, eslint, test:quality, z-index ratchet, governance

---

## 3. Non-Goals (explicitly out of scope for P2)

- Converting drawer to dock objects (Option C — deferred)
- GIS/statutory calculation changes
- New persistence writers (capewise_map_session_state remains authoritative)
- Map canvas refactor (P3)
- Design token creation beyond existing `primary-*`/`surface-*`/`state-*`/`focus-ring`

---

## 4. Current State (RightDetailDrawer)

| Element | Detail |
|---------|--------|
| File | `src/components/map/RightDetailDrawer.tsx` |
| Lines | 1,070 |
| Props | 31 (per P1 drawer audit) |
| Sections | overview, planning, valuation, environment, deals |
| Shell | Header, tabs, footer, glassmorphism, open/close, focus restore |
| z-index | Raw `z-50` scrim (line 940), `surface-950` header (line 679) |
| Store | `drawerOpen`, `rightDrawerTab`, `selectedErf`, `selectedParcelsList` (MapPage state) |

---

## 5. Target Architecture

### 5.1 Component tree

```
RightDetailDrawer (shell)
├── DrawerShell (primitive: header + tabs + footer + glassmorphism + close)
│   ├── OverviewSection (parcel overview content)
│   ├── PlanningSection (zoning/planning intelligence)
│   ├── ValuationSection (rates/valuation)
│   ├── EnvironmentSection (environmental overlays)
│   └── DealsSection (deal pipeline)
```

### 5.2 Responsibilities

| Component | Owns |
|-----------|------|
| `RightDetailDrawer` | open/close state, `selectedErf`/`selectedParcelsList` from MapPage, `parcelSection` routing, store sync, focus management, mount/unmount |
| `DrawerShell` | glassmorphism shell, header title, tab row, close button, footer actions, ARIA structure |
| `*Section` | section-specific content, data fetching (via existing hooks), empty/error/loading states, section-specific validation |

### 5.3 Data flow

```
MapPage state (drawerOpen, selectedErf, selectedParcelsList, rightDrawerTab)
  → RightDetailDrawer (shell props)
    → DrawerShell (isOpen, onClose, title, tabs, activeTab, onTabChange)
      → active Section (erf/parcels, store reads only)
```

Store reads only — sections do not write to MapPage state directly; they call existing callbacks (`onSelectSingleParcel`, `onRemoveParcel`, etc.) passed from MapPage through the drawer. `rightDrawerTab` is the MapPage state field for the active drawer tab; sections route via `rightDrawerTab` (drawer-local `parcelSection` maps 1:1).

### 5.4 Lazy loading

Each section is behind `React.lazy` + `Suspense`. Shell renders a `SkeletonBlock` fallback while the section chunk loads. `React.lazy` caches resolved modules, so repeated tab switches do not re-fetch; sections load once per session. Section chunks load on first tab switch.

---

## 6. File Inventory

### New files

| Path | Purpose |
|------|---------|
| `src/components/map/drawer/DrawerShell.tsx` | Shared drawer shell primitive (header, tabs, footer, glassmorphism, ARIA) |
| `src/components/map/drawer/sections/OverviewSection.tsx` | Overview parcel content |
| `src/components/map/drawer/sections/PlanningSection.tsx` | Planning & zoning content |
| `src/components/map/drawer/sections/ValuationSection.tsx` | Valuation & rates content |
| `src/components/map/drawer/sections/EnvironmentSection.tsx` | Environmental overlays content |
| `src/components/map/drawer/sections/DealsSection.tsx` | Deal pipeline content |

### Modified files

| Path | Change |
|------|--------|
| `src/components/map/RightDetailDrawer.tsx` | Reduce from 1,070 lines to shell (~200 lines); delegate sections to lazy components; remove raw `z-50` → `z-[var(--z-drawer,50)]`; remove `surface-950` → `surface-900` |

### Unchanged files (read-only reference)

- `src/components/map/drawer/*` existing child components (reused where applicable)
- `src/components/map/SpatialSuitabilityStudioDrawer.tsx` (separate concern, P3)
- `src/pages/app/MapPage.tsx` (drawerOpen/rightDrawerTab state unchanged)
- `src/store/map/mapWorkspaceStore.ts` (no change)

---

## 7. Interaction Design

| State | Behavior |
|-------|----------|
| Closed | Drawer unmounted (existing behavior preserved) |
| Loading | Shell mounts with skeleton; section content loading via SkeletonBlock |
| Success | Section content rendered with parcel data |
| Empty | Section renders `EmptyState` with section-specific copy |
| Error | Section renders `ErrorState` with retry action |
| Error - Unauthorized (401) | ApiErrorBanner renders Unauthorized state; drawer remains open |
| Error - Forbidden (403) | ApiErrorBanner renders Forbidden state; drawer remains open |
| Offline | Shell shows offline indicator; section content shows cached/empty state |
| Slow network | Shell shows "Still loading…" indicator via `useSlowNetwork` |
| Retry | User-initiated retry re-fetches section content via existing callbacks |
| Partial failure | Section renders partial content with error banner for failed subsection |
| Tab switch | Section lazy-loads via `React.lazy` + `Suspense`; SkeletonBlock fallback |
| Close | Shell unmounts sections; focus returns to trigger (existing behavior) |

### Tab labels (per contract `docs/planning/2026-11-08-map-workspace-v2-contract.md` §9.1 resolved decision)

Short labels everywhere with press-and-hold tooltip: `Overview`, `Planning`, `Valuation`, `Environment`, `Deals`.

> **Implemented 2026-11-12 (`754bd9ec`) — supersedes the sentence above.** The tab bar stacks an
> icon over a 10px short label and uses the native `title` attribute, not a press-and-hold tooltip.
> Visible short labels are `Overview`, `Planning`, `Valuation`, **`Enviro`**, `Deals` — "Enviro" is
> shortened so no tab truncates at 390px; the full `Environment` string lives on `aria-label` and
> `title`. `src/components/map/drawer/DrawerTabBar.tsx` is the source of truth.

---

## 8. Accessibility Requirements (AGENTS.md + WCAG 2.2 AA)

| Requirement | Implementation |
|-------------|---------------|
| Semantic HTML | `<section role="region" aria-labelledby="...">` per section |
| Keyboard nav | Tab through drawer tabs; Escape closes drawer |
| Focus management | Focus returns to trigger on close (existing MapPage behavior preserved) |
| Screen-reader labels | `aria-label` on close button, `aria-labelledby` on section headers |
| Touch targets | 44px minimum on all interactive elements (existing audit finding) |
| Focus visibility | `focus-visible:ring-2 focus-visible:ring-focus-ring` tokens |
| Reduced motion | Respects `prefers-reduced-motion` via `MotionConfig` (existing) |

---

## 9. Token Compliance (LPD-005 + design system)

| Violation | Fix |
|-----------|-----|
| `surface-950` on drawer header (line 679) | → `surface-900` |
| Raw `z-50` scrim (line 940) | → `z-[var(--z-drawer)]` (matches existing `z-[var(--z-dock)]` pattern without fallback) |
| Raw hex / `indigo-*` / `slate-*` / `zinc-*` | → `primary-*` / `surface-*` / `state-*` tokens |
| Inconsistent button padding | → canonical `min-h-[44px] px-3 py-2 rounded-lg` |

---

## 10. Acceptance Criteria / Gates

| Gate | Criterion |
|------|-----------|
| G1 | `npx tsc --noEmit` → 0 errors |
| G2 | `npx eslint "src/components/map/drawer" "src/components/map/RightDetailDrawer.tsx" --quiet` → clean |
| G3 | `npm run test:quality` → 516 tests pass (no regression) |
| G4 | `scripts/qa/check-map-z-index.mjs` → PASS (no new raw z-index) |
| G5 | `npm run governance:gate -- --dir .` → PASS |
| G6 | Drawer opens/closes on all 7 viewports (1920/1440/1280/1024/768/390/360) |
| G7 | All 5 sections render with correct parcel data |
| G8 | Tab switch lazy-loads section (SkeletonBlock fallback visible) |
| G9 | Escape key closes drawer; focus restored |
| G10 | Axe-core a11y audit: 0 violations on drawer |

---

## 11. Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| Section content references removed props | Medium | High | Keep shell props minimal; sections read only from store + callbacks |
| Lazy-loading flash on tab switch | Low | Medium | SkeletonBlock fallback; test on slow network |
| Regression in existing drawer workflows | Medium | High | All 5 sections must pass existing e2e workflow tests |
| z-index token migration missed | Low | Medium | z-index ratchet gate (G4) catches regressions |

---

## 12. Implementation Plan (post-approval)

| Step | Action | Est. |
|------|--------|------|
| 1 | Create `DrawerShell.tsx` primitive | ~3 hrs |
| 2 | Create 5 section components | ~10 hrs (~2 hrs each) |
| 3 | Refactor `RightDetailDrawer.tsx` to shell | ~4 hrs |
| 4 | Run gates (tsc/eslint/test:quality/z-index/governance) | ~2 hrs |
| 5 | Playwright workflow verification (7 viewports) | ~4 hrs |
| 6 | Commit on feature branch | ~0.5 hrs |
| **Total** | **~23.5 hrs** | |

---

## 13. Open Questions (resolved)

1. **Lazy-loading strategy:** Sections are lazy-loaded individually via `React.lazy` per section (Section 5.4). `React.lazy` caches resolved modules, so repeated tab switches do not re-fetch. Decision: individual lazy-loading minimizes initial bundle and allows independent code-splitting.

2. **`DrawerShell` location:** `src/components/map/drawer/` — drawer-specific, not shared across features. If it proves reusable later, it can be promoted to `src/components/ui/` in P3+.

3. **Default tab:** `OverviewSection` remains the default tab on first open. Last-visited section memory is deferred to P3 (out of scope for P2 per Section 3 Non-Goals).

---

## 14. Stage 9 Implementation Readiness: ✅ PASSED

All Goldfish findings (G-001 through G-010) resolved. All acceptance criteria (G1–G10) defined. Implementation plan has quantitative estimates. Proceeding to implementation code upon user approval.

---

**End of design document. Stage 9 passed; ready for implementation.**
