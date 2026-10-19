<!--
FILE: docs/features/administration/FEAT-ADM-001-route-authorization-parity.md
PURPOSE: Feature requirements and evidence limits for Express Route Authorization Parity & Security Hardening.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Security Specification)
CHANGE NOTES:
  - 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
  - 2026-10-12: Updated Document Control status to reflect `dd2553c` (`PBI-001`, 29/29 contract tests) and `dea33ca` (`PBI-002` / `SEC-001`, 28/28 isolation tests) plus the remaining `SEC-008` residual on `POST /api/maps/session` (`server.ts:3982`). Aligned §§16–18 with [`FEAT-ADM-002-tenant-invite-workflow.md`](FEAT-ADM-002-tenant-invite-workflow.md) (`PBI-019` / `SEC-002`) and `/tenant_invites/{code}`.
-->

# FEAT-ADM-001 — Express API Route Authorization Parity & Security Hardening

## Document Control
- **Status:** `PARTIAL` — source surfaces exist; full data/end-to-end acceptance unverified; see portfolio disposition.
- **Priority:** `P0` (Mandatory Platform Security & Release Blocker — Wave 0 Priority #1)
- **Spec Level:** LEVEL A (readiness conditional; see portfolio disposition)
- **Owner:** Principal Security Architect / Senior Platform Engineer
- **Product Domain:** Administration & Platform Security (`ADM`)
- **Source Documents:** `SRC-007`, `SRC-012`, `SRC-013`, `SRC-022`, `SRC-024`
- **Last Reviewed:** 2026-10-12

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `partially-implemented-verified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** P0 foundation; no commercial launch waiver.
- **Required boundary:** Mounted route policy, claims and membership resolution must agree across API, rules and search. Static guard presence is evidence of code, not a complete security result.
- **Acceptance / adverse case:** An authenticated caller from another tenant cannot read/write the target resource; missing identity fails closed; test failure never becomes a public fallback.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Executive Summary
Mounted route policy, claims and membership resolution must agree across API, rules and search. Static guard presence is evidence of code, not a complete security result.

P0 foundation; no commercial launch waiver. Detailed functional requirements below describe the target; they are not proof of production capability or professional acceptance.

---

## 2. Customer Problem
If enterprise property developers, conveyancing law firms, or municipal entities store proprietary acquisition pipelines, title deeds, and notes inside CapeWise, an unauthorized API vulnerability could expose their confidential acquisition targets to competitor scraping or malicious deletion. Furthermore, deploying commercial payment webhooks onto an unsecured API surface introduces severe financial fraud liabilities.

---

## 3. Target Users
- **Platform Administrators & Security Officers:** Requiring verifiable zero-trust API protection.
- **Enterprise Property Clients:** Demanding formal SOC2/ISO data privacy compliance before signing annual contracts.
- **All Registered Users:** Expecting their saved projects, watchlists, and deal memos to remain strictly confidential.

---

## 4. Jobs To Be Done
- **JTBD 1:** When an unauthenticated request attempts to access private user data (e.g. `/api/projects`, `/api/deals`, `/api/drawings`), I want the server to reject the request immediately with `401 Unauthorized`, so that confidential data is never leaked.
- **JTBD 2:** When a user registers or onboards, I want role elevation to require cryptographically signed, single-use invite records, so that nobody can promote themselves to `super_admin` or `tenant_admin` without authorization.
- **JTBD 3:** When external security auditors run penetration tests, I want automated regression tests proving 100% route guard coverage.

---

## 5. Business Value
- **Non-Negotiable Trust Foundation:** Eliminates existential legal, regulatory (POPIA), and reputational breach liabilities.
- **Unblocks Commercial Launch:** Fulfills the mandatory entry criteria for Wave 1 payment and subscription deployment.
- **Enterprise Procurement Readiness:** Enables CapeWise to pass vendor security risk assessments required by banks, REITs, and corporate agencies.

---

## 6. Commercial Model
- *Not a paid customer feature; it is the non-negotiable infrastructure foundation that protects all paid commercial assets.*

---

## 7. Current CapeWise State
Route guards, policy scanner and invite service are present; earlier sections mixed stale residual-open claims with blanket closure claims. The historical route census is not a census of every current route, including later PermitWise additions. Revalidate mounted routes, claims, membership and cross-tenant behavior before release; no such suite is rerun here.

---

## 8. Gap Analysis
Mounted route policy, claims and membership resolution must agree across API, rules and search. Static guard presence is evidence of code, not a complete security result.

Acceptance gap: An authenticated caller from another tenant cannot read/write the target resource; missing identity fails closed; test failure never becomes a public fallback.

---

## 9. In Scope
- Auditing all Express routes against `endpoints.tsv`, including `POST /api/maps/session` (`SEC-008`).
- Implementing `requireAuth` middleware on all private routes.
- Implementing role verification middleware: `adminRequireRole(['super_admin'])`, `adminRequireRole(['tenant_admin', 'super_admin'])`.
- Preventing cross-tenant rebinding in `/api/onboard` and `/api/add-member` (`PBI-002`), and delegating multi-seat invitation lifecycle to [`FEAT-ADM-002`](FEAT-ADM-002-tenant-invite-workflow.md) (`PBI-019`).
- Moving dev credentials to local `.env` and removing hardcoded email addresses from bundle.
- Maintaining the automated `node:test` route authorization parity suite (`scripts/route-auth-parity.test.ts`).

---

## 10. Out of Scope
- Implementing hardware biometric multi-factor authentication (MFA) devices (standard Firebase Auth MFA suffices).
- Re-architecting Express into a distributed microservices mesh.

---

## 11. User Stories
- **`US-FEAT-ADM-01`**: As a security engineer, I want an automated test suite verifying that every non-public endpoint rejects unauthenticated requests, so that security regressions are caught in CI.
- **`US-FEAT-ADM-02`**: As a tenant admin, I want to generate a secure, single-use team invite code, so that new employees can join our organization without exposing administrative passwords (detailed in [`FEAT-ADM-002`](FEAT-ADM-002-tenant-invite-workflow.md)).
- **`US-FEAT-ADM-03`**: As a public guest, I want to continue searching parcels and viewing public vector tiles without encountering login prompts.

---

## 12. Functional Requirements
- **`FR-FEAT-ADM-001`**: The server shall apply `requireAuth` middleware to all routes in `endpoints.tsv` classified as private or protected, including `POST /api/maps/session` (`SEC-008`).
- **`FR-FEAT-ADM-002`**: Requests lacking a valid `Authorization: Bearer <token>` header shall receive `401 Unauthorized` with body `{ error: "Authentication required" }`.
- **`FR-FEAT-ADM-003`**: Requests with valid tokens but insufficient roles shall receive `403 Forbidden` with body `{ error: "Insufficient privileges" }`.
- **`FR-FEAT-ADM-004`**: `/api/onboard` shall enforce self-provisioning of a new tenant (or owner re-sync) without cross-tenant rebinding (`409 TENANT_REBIND_FORBIDDEN`), while existing-tenant membership redemption shall occur via `/api/invite/validate` against `/tenant_invites/{code}` ([`FEAT-ADM-002`](FEAT-ADM-002-tenant-invite-workflow.md)).
- **`FR-FEAT-ADM-005`**: Upon invite consumption, the `/tenant_invites/{code}` record shall be atomically updated within a Firestore transaction (`db.runTransaction`).
- **`FR-FEAT-ADM-006`**: All dev endpoints (`/api/dev-login`) shall return `404 Not Found` when `process.env.NODE_ENV === 'production'`.

---

## 13. Non-Functional Requirements
- **Middleware Overhead:** Token verification and role inspection must execute in < 10ms.
- **Audit Logging:** Every `401 Unauthorized`, `403 Forbidden`, onboarding, and role/invite mutation event must be recorded via `AuditLogStore` (`FEAT-ENT-001` / `PBI-018`).

---

## 14. User Flow

```mermaid
flowchart TD
    A[Incoming HTTP Request to Express Server] --> B{Is Route Public?}
    B -- Yes (e.g. /api/health, /api/search) --> C[Allow Request to Route Handler]
    B -- No (Private Endpoint incl. POST /api/maps/session) --> D{Has Valid Authorization Bearer Token?}
    D -- No --> E[Return 401 Unauthorized & Log Security Alert]
    D -- Yes --> F[Verify Firebase Token & Extract User Claims]
    F --> G{Does Route Require Specific Role?}
    G -- No --> H[Allow Request to Route Handler]
    G -- Yes (e.g. /api/admin/*) --> I{User Role in Allowed Roles?}
    I -- No --> J[Return 403 Forbidden & Log Security Alert]
    I -- Yes --> K[Attach req.auth & Execute Route Handler]
```

---

## 15. UX / Screen Requirements
- **Admin Console (`src/pages/app/AdminPage.tsx`):**
  - Organization invitation creation, status display, and revocation are governed by [`FEAT-ADM-002-tenant-invite-workflow.md`](FEAT-ADM-002-tenant-invite-workflow.md) (`PBI-019`).

---

## 16. Data Requirements
- **Firestore Collection `/tenant_invites/{code}` (Canonical — see [`FEAT-ADM-002`](FEAT-ADM-002-tenant-invite-workflow.md)):**
  - `code`: Uppercase normalized invite code.
  - `tenantId`: Organization ID to join.
  - `tenantName`: Organization display name.
  - `role`: Canonical role (`'standard_user' | 'tenant_admin' | 'super_admin'`).
  - `active`: Boolean active flag.
  - `usedCount` / `maxUses`: Redemption counter and ceiling.
  - `claimedBy`: Array of redeemed UIDs.
  - `expiresAt`: ISO timestamp (default 72 hours).

---

## 17. Domain Model

```typescript
// Canonical TenantInviteRecord is defined in FEAT-ADM-002-tenant-invite-workflow.md §3
export type CanonicalRole = 'standard_user' | 'tenant_admin' | 'super_admin';
```

---

## 18. API Requirements
- `POST /api/onboard` (`requireAuth()`)
  - Self-registration of a new tenant organization with anti-rebinding (`409 TENANT_REBIND_FORBIDDEN`) and anti-takeover (`409 TENANT_ALREADY_EXISTS`) guards.
- `POST /api/invite/validate` (`requireAuth()`) & `POST/GET/DELETE /api/admin/invites` (`adminRequireRole(['tenant_admin', 'super_admin'])`)
  - Governed by [`FEAT-ADM-002-tenant-invite-workflow.md`](FEAT-ADM-002-tenant-invite-workflow.md) (`PBI-019`).

---

## 19. Authorization Matrix
- Public endpoints: `/api/health`, `/api/search`, `/app/map` vector tiles, `/verify/:sealId`.
- Authenticated (`standard_user`+): All user projects, deals, drawings, bookmarks, dossier exports.
- Tenant Admin (`tenant_admin`+): Member invites, tenant billing settings.
- Platform Admin (`super_admin` only): `/api/admin/*`, global tenant management, platform impersonation.

---

## 20. Entitlement & Commercial Access
- *Protects the entitlement middleware itself.*

---

## 21. Integration Requirements
- Uses Firebase Admin SDK (`firebase-admin`) to verify tokens: `admin.auth().verifyIdToken(token)`.

---

## 22. GIS Requirements
- *Not directly spatial; secures spatial data endpoints.*

---

## 23. AI Requirements
- Secures AI endpoints: `/api/agent/stream` and `/api/spatial-analyze` require valid authenticated tokens.

---

## 24. Loading, Empty, Error & Offline States
- Unauthenticated client receives clean JSON error: `{ error: "Authentication required", code: "AUTH_REQUIRED" }` which triggers automatic frontend redirect to `/auth/signin`.

---

## 25. Accessibility Requirements
- All error banners and login redirects support accessible alerts.

---

## 26. Security & Privacy
- Zero plaintext invite tokens stored in database (only SHA-256 hashes stored).
- Dev tokens completely stripped from production builds.

---

## 27. Observability & Logging
- Express error handler formats security logs: `{ event: 'security_rejection', statusCode, ip, path, userAgent }`.

---

## 28. Analytics & Funnel Metrics
- Tracks invite generation, invite delivery, and invite consumption conversion rate.

---

## 29. Acceptance Criteria

**Portfolio acceptance (required in addition to retained target cases):** An authenticated caller from another tenant cannot read/write the target resource; missing identity fails closed; test failure never becomes a public fallback.

- `GIVEN` the Express server running with test configuration
- `WHEN` a test suite executes unauthenticated HTTP GET and POST requests against all 76 private endpoints
- `THEN` every single private endpoint returns `401 Unauthorized`
- `AND` public endpoints (`/api/health`, `/api/search`) continue to return `200 OK`
- `AND` requests to `/api/onboard` with legacy dev codes are rejected with `403 Forbidden`.

---

## 30. Dependencies
- None. This is the root blocker for Wave 0.

---

## 31. Research Questions
- None. Required fixes are documented in `SRC-012` and `SRC-013`.

---

## 32. Risks
- `RISK-002` (Privilege escalation vulnerability active until this specification is executed).

---

## 33. Rollout Considerations
- Immediate execution in Wave 0 (`IMP-001`, `IMP-002`, `IMP-003`).

---

## 34. Success Metrics
- 100% route guard parity across all Express endpoints.
- Zero open security vulnerabilities in automated scans.

---

## 35. Definition of Ready (DoR)
- [x] All 37 sections specified.
- [x] `endpoints.tsv` route table verified in repository.
- [x] `/invites` schema designed.

---

## 36. Definition of Done (DoD)
- [ ] Route authorization parity test suite passing in CI.
- [ ] `/api/onboard` backdoor invite strings eliminated.
- [ ] Dev routes quarantined to non-production.

---

## 37. Traceability Matrix
- **PRD:** `PRD-NFR-002`
- **TRD:** `TRD-SEC-001`, `TRD-SEC-002`
- **FLOW:** `FLOW-002`, `FLOW-015`
- **UX:** `UX-002`
- **DB:** `DB-ENT-001`, `DB-ENT-002`
- **CAP:** `CAP-016`
- **BACKLOG:** `PBI-001`, `PBI-002`
- **RESEARCH:** None

---
*End of Feature Specification FEAT-ADM-001*
