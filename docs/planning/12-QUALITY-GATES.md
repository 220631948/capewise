<!--
FILE: docs/planning/12-QUALITY-GATES.md
PURPOSE: Comprehensive quality, security, accessibility, GIS, and compliance gates enforcing the Definition of Ready and Definition of Done.
LAST-VERIFIED: 2026-10-16 (owner decision/source synchronization; no legal/runtime certification)
AUTHORITY: High (Quality Assurance & Operational Verification)
CHANGE NOTES:
  - 2026-10-16 (QDR-060): Kept both buyer groups as discovery candidates; corrected source-rights/professional-scope wording and retained continuation gate.
  - 2026-10-16: added professional-scope review (RES-027) and source-specific reuse (RES-028) checks. These are unresolved release questions; they do not establish that factual compilation is reserved work or that all City data is prohibited from resale. The 15 numbered mandatory gates, GATE high-water and every existing gate row are unchanged; no gate is marked passed.
  - 2026-10-15 (PORTFOLIO-2026-10): Synchronized owner-approved R200 intent, evidence limits, portfolio ownership and conditional sequencing; no application dispatch approval.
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
| `GATE-09` | **Performance & Web Vitals Gate** | Performance | **VERIFIED (PERF-005)**: Desktop median 83 (quiet host best 97 at load1 3.07, meeting >=89; soft target >=85 justified under contention load1 5.38); TBT 62ms <= 200ms; LCP quiet 929.8ms <= 2500ms (median 2508ms); CLS 0.0007 <= 0.05. Provenance: 5-run measured artifact `docs/performance/artifacts/lighthouse-perf005-5run-head.json`. | `node scripts/qa/gate09-assert.mjs` |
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

## Portfolio reconciliation — 2026-10-15

The actual six-round interview (QDR-026–049) and exact Markdown authorization (QDR-050) govern this amendment. [FEAT-COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) owns the R200 **total payable** standard agent planning/source brief; [conditional plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) is preparation-only. No current rates estimate, statutory clearance, certified valuation, mandatory MCP/AI, automatic subscription or public cryptographic promise. P0 trust/security retains precedence. [Document 15](15-NEXT-WORK-QUEUE.md) remains dispatch authority; documentation approval does not grant implementation or charging authority.

### Pilot acceptance versus application release gates

| Gate | Required evidence before pilot operation/release | Adverse check |
|---|---|---|
| **Professional/service scope (`RES-027`)** | Check the exact service activity, current operative rules/by-laws and claims before presenting professional/statutory conclusions; obtain suitable scope review. | This research does not classify narrow factual compilation as reserved or exempt. No general prohibition/permission is inferred from the buyer, price or disclaimer; no legal clearance is claimed. |
| **Data, service and map permissions (`RES-028`)** | Record each exact source item/service, custodian, date/version, attribution, third-party component and intended reproduction. Distinguish City released open data, City viewer maps, CSG records and NGI products. | City policy supports business reuse of released City open data; exact item/service rights remain open. Written permission is required to reproduce the City viewer map. No blanket City agreement or resale requirement is asserted. |
| Identity / minimum | Defensible match + source-linked map/extent + useful dated municipal fact | Ambiguous/unit-parent mismatch holds before payment |
| Source/reuse | Publisher/link, retrieval/publication/effective date, rights/attribution and fitness | Unknown/stale unsuitable fact or outside layer extent cannot become verified |
| Actual review | Founder identity/source/date/arithmetic/wording/reuse sign-off on final version | Rejected draft stays held; dispatch log/redirect does not release |
| Private accessible deliverable | PDF + matching structured text/source links/map explanation, ID/revision/private copy | Wrong-recipient/access and fact/date mismatch prevent release; no public metadata leak |
| Payment and resolution | Separately approved route, R200 total treatment, confirmation, deadline/capacity/refund process | Duplicate/uncertain payment reconciled; paid minimum failure refunded |
| Evidence of value | Independent buyer, confirmed payment, delivery, feedback and real cash/time | Test/self-payment or generated sample is not a paying customer |
| Expansion | Repeat use + stable QA + contribution/capacity evidence | No subscription/automation promotion from one payment alone |

These gates are not marked passed by specification authorship. COMM-002 R200-AC-01–09 owns detailed acceptance. Application type/lint/quality/build/security gates still apply to future code changes, not this Markdown-only pass; no current source change/testing result is claimed. Documentation verification checks exact paths, required sections/acceptance, IDs/links, provenance claims, unchanged source/protected hashes, secret/diff hygiene and read-only review.

Cryptographic acceptance must explicitly test changed final PDF bytes, expected digest independence, failed persistence, unknown/revoked identifiers and minimal public metadata. Canonical JSON hashing, `.set` or a lookup labelled verified cannot pass the whole artifact/authenticity/source-truth gate. Legal/source/tenant invariants remain separate.

*End of Document 12 — Quality Gates & Verification Standards*
