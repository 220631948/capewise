# Master Plan: CapeWise `/app/map` Remediation (plan.md)

## Phase 1: Exploration, Baseline Auditing & Reproduction
- [x] Unblock ESLint configuration and run baseline lint diagnostics.
- [ ] Run baseline TypeScript and Vite production build check.
- [ ] Audit R1: Auth & Multi-Tenant security (AuthContext, Firestore rules, tenancy checks, super_admin impersonation).
- [ ] Audit R2: WebGIS Engine & Spatial Data Integrity (MapLibre, Deck.gl, Google Maps, EPSG invariants, CoCT rate calculations, Turf operations).
- [ ] Audit R3: Visual Layout, UX/UI, and Responsive Design (src/index.css tokens, Z-index stacking, panel collision, responsive breakpoints).
- [ ] Audit R4: Accessibility (WCAG 2.1 AA, keyboard focus traps, ARIA roles, focus-ring).
- [ ] Audit R5: Performance, Telemetry & Persistence (Firestore userPreferences debounce >=2000ms, memory leaks, render loops).
- [ ] Document audit baselines in artifacts `02-security-audit.md` through `06-perf-telemetry.md`.

## Phase 2: Security & Multi-Tenancy Remediation (R1)
- [ ] Fix AuthContext, SignInPage, and tenancy verification logic.
- [ ] Verify `firestore.rules` custom claims, tenant isolation, and zero cross-tenant leakage.
- [ ] Implement robust error handling for unhandled Firestore permission failures.

## Phase 3: Spatial Engine & Rate Calculation Remediation (R2)
- [ ] Enforce EPSG:4326 for all Firestore records, APIs, Turf.js computations, and storage.
- [ ] Enforce Null-Island rejection `[0,0]`.
- [ ] Enforce EPSG:3857 for visual canvas rendering.
- [ ] Fix CoCT municipal valuation tier rate calculation formulas according to statutory schedules.
- [ ] Repair layer stack and Vector/Raster overlays.

## Phase 4: UI / UX / Layout & Accessibility Remediation (R3, R4)
- [ ] Align all colors and surfaces to `src/index.css` canonical tokens (`primary-500` #0e98d9, `surface-*`).
- [ ] Fix responsive layouts for 375px, 768px, 1280px, 1440px, 1920px.
- [ ] Fix z-index collisions, panel clipping, and pointer interception issues.
- [ ] Implement full WCAG 2.1 AA compliance: ARIA names, keyboard navigation, focus rings, Escape dismissibility.

## Phase 5: Telemetry, State Persistence & Performance Remediation (R5)
- [ ] Implement debounced (>=2000ms) synchronization of MapView state to `userPreferences/{uid}`.
- [ ] Eliminate re-render loops and resource leaks.

## Phase 6: Code Quality, Documentation Headers & Verification (R6)
- [ ] Fix all ESLint errors (`npx eslint --quiet "src/"` passes cleanly).
- [ ] Add/update mandatory `FILE:` documentation headers (AGENTS.md Section 10) on every modified/created file.
- [ ] Ensure `npm run build` passes with zero errors.
- [ ] Run automated verification tests across all requirements.
- [ ] Complete artifact trail (`00-mission.md` through `11-final-report.md`).
- [ ] Send handoff report and request Victory Audit.
