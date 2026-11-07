<!--
FILE: docs/ui-ux/roadmap.md
PURPOSE: UI/UX design document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise UI/UX Modernization Roadmap

**Date:** 2026-08-04
**Precondition:** Audit complete — see `audit.md` (same folder).
**Constraint:** Phases run **sequentially with approval gates**. No phase begins until the previous phase's artifacts are reviewed and approved. Each phase preserves existing business logic/functionality; changes are behavior-preserving refactors unless explicitly flagged.

---

## Phase 0 — Design Token Foundation (single source of truth)

**Goal:** One live, correct design system before any component work.

### Work items
1. Reconcile the three primary-blue definitions → pick one canonical value and remove the other two.
2. Delete or wire `src/theme/colors.ts` + `src/theme/capeTownPalette.ts` (dead, non-compiling).
3. Remove ~105 invalid utility classes (`zinc-850`, `surface-950`, `red-650`, etc.).
4. Define the semantic token set in `src/index.css` `@theme` (surfaces, primary, semantic status, focus ring) and document the naming convention in `AGENTS.md`/`HANDOVER.md`.

### Reasoning
Every downstream phase (dark mode, primitives, a11y contrast) depends on tokens being correct and unique. Invalid classes silently no-op today — fixing them first prevents compounding wrong colors into new components.

### Complexity: **Medium** (large surface, mechanical search/replace)
### Impact: **High** (correctness + future-proofing)
### Dependencies: none (pure design-system work)
### Risks
- **Low:** search/replace on 105 invalid classes could hit valid-like patterns → verified per-occurrence.
- Deleting `src/theme/*` must confirm zero imports (already confirmed unused).

---

## Phase 1 — Shared UI Primitive Library

**Goal:** Kill duplication by adding the missing primitives and migrating the highest-value usages.

### Work items
1. Add shadcn-standard primitives: **AlertDialog, Toast, Table, Label, Form, DropdownMenu, Tooltip, Switch, Checkbox, RadioGroup, Separator, Breadcrumb, Spinner** (align with existing `components.json` style).
2. Replace ~22 `window.confirm()` → shared `ConfirmDialog` (AlertDialog wrapper).
3. Introduce a global `ToastProvider`; migrate ~46 `window.alert()` + ad-hoc toasts (incl. inline mini-toast in `PermissionToggle.tsx`).
4. Consolidate ~13 hand-rolled modals → existing `Dialog`/`Sheet`/`Drawer` wrappers (map + compare + app pages).
5. Add shared `DataTable` wrapper; migrate ~15 raw `<table>` implementations incrementally.
6. Replace hand-rolled spinners with one shared spinner.

### Reasoning
Highest ROI: 13 modal implementations, 15 tables, 4+ toast systems, 68 native dialogs all collapse into tested shared components. This is the foundation for consistent UX feedback (Phase 3) and a11y semantics (Phase 4).

### Complexity: **High** (many files touched)
### Impact: **Very High** (consistency, maintainability, a11y base)
### Dependencies: Phase 0 (tokens); add Radix packages (`@radix-ui/react-alert-dialog`, `react-dropdown-menu`, `react-tooltip`, `react-switch`, `react-checkbox`, `react-radio-group`) + toast lib.
### Risks
- **Medium:** modal/confirm migrations must preserve exact business logic → one file at a time, read + verify after each.
- Duplicate toast libs: pick one (e.g., `sonner` or a light custom provider) and remove the rest.
- `framer-motion`/`motion` dual runtime → consolidate to one in this phase.

---

## Phase 2 — Dark Mode & Color Reconciliation

**Goal:** Every surface flips correctly; no hardcoded dark shells.

### Work items
1. Fix ~60 hardcoded-dark files (sidebar, header, public/auth/landing, map HUD) → token-driven surfaces.
2. Replace the 1,064 non-flipping `white`/`black` usages with semantic tokens.
3. Eliminate dual neutral palette (surface vs zinc/slate) → one scale.
4. Align auth pages' `slate/cyan` scheme with the app's token language (continuity across sign-in→app).

### Reasoning
Dark-mode breakage is the most visible inconsistency: toggling theme currently leaves ~60 surfaces stuck dark. Land fixed before adding new features.

### Complexity: **High** (60+ files, but mechanical)
### Impact: **High** (largest visual inconsistency resolved)
### Dependencies: Phase 0 (tokens), Phase 1 (if surfaces need new primitives)
### Risks
- **Medium:** map HUD surfaces may be *intentionally* dark (map overlay contrast) → introduce an explicit `map-dark` surface variant rather than force-flipping.
- Visual regression risk in high-density files (`MapPage.tsx`) → screenshot/eyeball pass per file.

---

## Phase 3 — UX & Workflow Integrity

**Goal:** Honest, safe, guided user flows.

### Work items
1. **Data honesty:** Either wire dashboard/analytics to real Firestore data **or** clearly label sample data; remove the "Contact Admin notified" fake call and persist revoke actions (or relabel as non-persistent).
2. **Remove dev tooling from onboarding** (`OnboardPage.tsx` entitlement bypass, `runAuthDiagnostics()` on sign-in path) and demo-credential presets on `SignInPage.tsx`.
3. Replace hardcoded-admin-email role gating with claim-based checks (align with AGENTS.md §3).
4. Unsaved-changes guards on settings/profile/tenant CRUD forms.
5. Breadcrumbs + parent-route nav highlighting + per-route `document.title`.
6. Centralized success/error feedback via Phase 1 Toast; friendly error copy instead of raw `err.message`.
7. Remove orphaned route + unused `GlobeSection`.

### Reasoning
Items 1–3 are trust/security issues (misleading data, prod-path dev tooling, hardcoded authz). Items 4–7 are the standard UX polish the audit flagged.

### Complexity: **High** (touches business logic + UX; some items need product/data decisions)
### Impact: **Very High** (trust + safety + guidance)
### Dependencies: Phase 1 (Toast, ConfirmDialog, Breadcrumb); may need Firestore queries for item 1.
### Risks
- **High for item 1:** "wire real data" is a scope expansion (backend/data work). Recommended approach: **default to sample-data labeling now**, defer real wiring to a separate data track. Must confirm with product owner.
- **Medium:** removing demo credentials changes sign-in flow behavior → verify against test accounts.

---

## Phase 4 — Accessibility Pass

**Goal:** WCAG 2.1 AA baseline for the audited gaps.

### Work items
1. Convert 55 non-semantic clickables → real `<button>`s (with `role="button"` where necessary) + keyboard handlers.
2. Add `aria-label`/`aria-labelledby` to ~198 icon-only buttons (targeted high-traffic set first).
3. Add skip-to-content link; per-route `document.title`.
4. Bump `text-[8px]`–`text-[11px]` to ≥12px where it's content text (design-token size scale).
5. Enlarge `h-6`/`h-7`/`h-8` icon buttons to ≥40px touch targets where feasible (mobile).
6. Focus trap + escape + `aria-modal` on mobile drawer.

### Reasoning
The audit found concrete, fixable gaps: 55 divs acting as buttons, 198 unlabeled icon buttons, tiny text. These map 1:1 to WCAG success criteria (4.1.2, 2.1.1, 1.4.4, 2.4.7).

### Complexity: **Medium–High** (broad but mostly additive)
### Impact: **High** (keyboard/screen-reader users; also benefits all users)
### Dependencies: Phase 1 (shared components carry semantics), Phase 2 (tokens for focus/contrast)
### Risks
- **Low:** mostly attribute/role additions; test with keyboard + axe after each file batch.
- Touch-target enlargement may shift layouts in dense HUDs → verify per surface.

---

## Phase 5 — Responsive & Performance

**Goal:** No overflow at 375px; faster initial load.

### Work items
**Responsive**
1. Fix fixed-width overflows: `ExportDataModal` (w-[440px]), `PropertyComparisonModal` (w-[480px] cols), `RadiusResultsPanel` (w-[360px]), MapPage comparison drawer (w-[480px]) → `w-full max-w-*` / `sm:w-*`.
2. Label horizontal-scroll tables on mobile; add edge fade/scroll hint.

**Performance**
3. Split vendor chunks by route: move `recharts` out of the eager `vendor-firebase` chunk → lazy load with dashboards (target: cut initial JS below ~2.5 MB).
4. Scope Google Maps `APIProvider` to map routes only.
5. Font `@import` → `<link rel=preconnect>` + `display=swap`.
6. Memoize turf spatial pipelines in `MapPage.tsx`.
7. `loading="lazy"` on unsplash images; drop `GlobeSection`.

### Reasoning
Performance is structural (4.3 MB eager JS hurts every route); responsive fixes are quick wins with high visible payoff.

### Complexity: **Medium** (responsive) + **High** (bundle/perf)
### Impact: **High** (mobile usability + TTI)
### Dependencies: none blocking; perf chunking pairs with Phase 1 dedup (fewer duplicated libs).
### Risks
- **Medium:** chunk-split changes need build + smoke test (routes must still render after lazy boundary move).
- **Medium:** scoping APIProvider requires map components to accept context locally — verify map pages still load maps.

---

## Phase Progress

| Phase | Status | Notes |
|---|---|---|
| **0 — Design Token Foundation** | ✅ **Complete** (2026-08-04) | Reconciled to `#0e98d9`; deleted dead `src/theme/*`; fixed 59 distinct / 205 invalid utility classes (shade-mapped to nearest valid); removed 4 unused imports in MapPage; tsc 0 errors, eslint 0 errors, `vite build` passes; documented token contract in AGENTS.md §9 |
| **1 — Shared UI Primitives** | ⬜ Not started | Next phase — awaiting approval |
| **2 — Dark Mode & Color Reconcile** | ⬜ Not started | |
| **3 — UX & Workflow Integrity** | ⬜ Not started | Blocker: product decision on data honesty |
| **4 — Accessibility Pass** | ⬜ Not started | |
| **5 — Responsive & Performance** | ⬜ Not started | |

## Approval Gates

| Gate | Entered when | Blocking on |
|---|---|---|
| G0 → Phase 0 | Audit + roadmap reviewed | User approval |
| G1 → Phase 1 | Phase 0 tokens verified (build clean) | User approval |
| G2 → Phase 2 | Primitives + migrations merged | User approval |
| G3 → Phase 3 | Dark-mode pass complete | User approval + product decision on data-honesty track |
| G4 → Phase 4 | UX flows shipped | User approval |
| G5 → Phase 5 | A11y pass merged | User approval |

## Open product decisions (not blockers for Phases 0–2)
1. **Dashboard data:** wire real metrics vs. label sample data (Phase 3.1).
2. **Canonical primary blue:** pick `#0e98d9` (current live) vs `#0284c7` (dead theme files) — needs brand sign-off.
3. **Auth demo credentials:** remove entirely vs. keep behind a dev flag.
