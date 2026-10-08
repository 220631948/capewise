<!--
FILE: docs/planning/12-QUALITY-GATES.md
PURPOSE: Comprehensive quality, security, accessibility, GIS, and compliance gates enforcing the Definition of Ready and Definition of Done.
LAST-VERIFIED: 2026-10-07
AUTHORITY: High (Quality Assurance & Operational Verification)
-->

# Document 12 — Quality Gates & Verification Standards

> **Status:** ACTIVE & MANDATORY  
> **Master Index:** [00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Universal Invariant:** *No feature is considered complete merely because a UI screen renders.* Every pull request and release milestone must satisfy all applicable quality gates.

---

## 1. The 15 Mandatory Quality Verification Gates

| Gate ID | Quality Gate Name | Target Domain | Mandatory Verification Criteria | Automated Tool / Command |
|---|---|---|---|---|
| `GATE-01` | **Functional Integrity Gate** | Core Logic | Feature behaves according to user stories; all primary and secondary workflows function end-to-end. | E2E browser test / Manual QA |
| `GATE-02` | **Data Contract & Schema Gate** | Persistence | All Firestore document mutations and PostgreSQL migrations match canonical schemas; zero untyped `any` data leaks. | `npm run build` / TypeScript `tsc --noEmit` |
| `GATE-03` | **GIS & CRS Coordinate Gate** | Spatial Data | All GeoJSON coordinates conform strictly to `[longitude, latitude]` in WGS84 (`EPSG:4326`); Null Island `[0,0]` coordinates rejected. | GIS projection regression tests |
| `GATE-04` | **Authorization & RBAC Gate** | Identity | Every private route enforces `requireAuth`; custom claims match one of `super_admin`, `tenant_admin`, `standard_user`. | Security route scan / `endpoints.tsv` audit |
| `GATE-05` | **Multi-Tenant Isolation Gate** | Security | Queries explicitly filter by `tenantId`; Firestore Security Rules block cross-tenant reads and writes. | Firestore emulator security rule tests |
| `GATE-06` | **Secret Hygiene & Clean Config Gate** | Security | Zero committed API keys, service account JSONs, or backdoor invite strings in source files or client bundles. | Git secret scanner / `grep` audit |
| `GATE-07` | **Accessibility (WCAG 2.1 AA) Gate** | UI / A11y | All text/background pairs meet 4.5:1 contrast; all interactive controls have accessible names and focus rings; keyboard navigable. | `node scripts/qa/a11y-assert.mjs` |
| `GATE-08` | **Responsive Viewport & Touch Gate** | UI / Mobile | Layouts remain fully coherent across Mobile (390px), Tablet (768px), and Desktop (1440px); touch targets >= 44x44px. | Multi-viewport Playwright matrix |
| `GATE-09` | **Performance & Web Vitals Gate** | Performance | Desktop Lighthouse Performance >= 85; LCP <= 2.5s; TBT <= 200ms; CLS <= 0.05; bundle size within budgets. | Lighthouse CI / DevTools audit |
| `GATE-10` | **Observability & Logging Gate** | Operations | Structured logging on all Express errors; PII masked before logging; zero raw personal identifiable data printed. | Error handler logger tests |
| `GATE-11` | **Automated Testing & Regression Gate** | Quality | Regression test suite passes with zero failures; new features include dedicated unit or integration tests. | `npm run test:quality` |
| `GATE-12` | **Data Provenance & Disclaimer Gate** | Legal / Trust | All statutory metrics cite authoritative source; required statutory disclaimers present on all PDF exports. | Export preflight validator |
| `GATE-13` | **Documentation & ADR Gate** | Documentation | All architectural modifications documented in planning register or ADR; code docstrings updated. | Git diff documentation check |
| `GATE-14` | **Deployment & Production Build Gate** | DevOps | Clean production build passes with zero TypeScript errors or linter warnings; asset bundle minified. | `npm run build` |
| `GATE-15` | **Commercial Entitlement Gate** | Monetization | Paid features blocked by server-side entitlement check; unauthorized requests return `402 Payment Required`. | Entitlement middleware test suite |

---

## 2. Definition of Ready (DoR)

A Backlog Item or Feature is **Ready for Engineering Intake** only when:
1. **User Stories & Acceptance Criteria:** Written in explicit GIVEN / WHEN / THEN syntax.
2. **Domain Model & Data Contracts:** Schemas defined in `docs/specifications/05-BACKEND-SCHEMA.md` or feature spec.
3. **Data Feeds Verified:** Required external datasets (`DATA-xxx`) are accessible and commercially licensed.
4. **Wireframes / UI States Mapped:** Default, loading, empty, error, and offline states defined.
5. **Technical Dependencies Cleared:** All parent technical enablers (`ENAB-xxx`) are in `CURRENT` state.
6. **Statutory Rules Confirmed:** Any legal formulas (e.g. `coctFY2025()`, DMS 2015 bulk) verified by statutory source.
7. **Implementation Plan Authored:** Comprehensive TDD implementation plan drafted under the Superpowers `writing-plans` protocol in `docs/plans/`.

---

## 3. Definition of Done (DoD)

A Backlog Item or Feature is **Done** only when:
1. **Code Implementation:** Clean, readable, modular TypeScript code written with zero placeholders or `TODO`s.
2. **Automated Verification:** Unit tests written and passing; `npm run test:quality` executes green.
3. **Authorization & Tenant Isolation:** Server-side route guards enforce permissions; cross-tenant leakage impossible.
4. **Error & Edge Case Handling:** Network failure, empty results, and invalid inputs display user-friendly UI feedback.
5. **A11y & Responsiveness:** Verified WCAG 2.1 AA compliance and mobile viewport responsiveness.
6. **No Regressions:** Existing map interactions, drawer transitions, and statutory math behave correctly.
7. **Zero Console / Network Errors:** Clean browser console without unhandled exceptions or rejected promises.
8. **Documentation Synchronized:** Planning registers, capability matrices, and architecture docs updated.

---
*End of Document 12 — Quality Gates & Verification Standards*
