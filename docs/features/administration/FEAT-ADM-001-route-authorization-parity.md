<!--
FILE: docs/features/administration/FEAT-ADM-001-route-authorization-parity.md
PURPOSE: Level A Implementation-Ready Feature Specification for Express Route Authorization Parity & Security Hardening.
LAST-VERIFIED: 2026-10-07
AUTHORITY: High (Product Security Specification)
-->

# FEAT-ADM-001 — Express API Route Authorization Parity & Security Hardening

## Document Control
- **Status:** `PARTIAL` (23 of 99 endpoints guarded; 76 endpoints require inline guards; `/api/onboard` vector active)
- **Priority:** `P0` (Mandatory Platform Security & Release Blocker — Wave 0 Priority #1)
- **Spec Level:** LEVEL A (Implementation-Ready)
- **Owner:** Principal Security Architect / Senior Platform Engineer
- **Product Domain:** Administration & Platform Security (`ADM`)
- **Source Documents:** `SRC-007`, `SRC-012`, `SRC-013`, `SRC-022`, `SRC-024`
- **Last Reviewed:** 2026-10-07

---

## 1. Executive Summary
Express API Route Authorization Parity & Security Hardening is the foundational security prerequisite for CapeWise. A comprehensive forensic audit (`endpoints.tsv`) revealed that 76 out of 99 Express API endpoints currently lack inline route guards, leaving private user projects, deals, drawings, and administrative configurations vulnerable to unauthenticated access. Furthermore, `/api/onboard` allows unauthenticated clients to mint privileged custom claims (`super_admin` / `tenant_admin`) via hardcoded backdoor strings. This specification eliminates the privilege escalation vector, establishes route-level authorization parity across all endpoints, removes committed secrets, and quarantines development endpoints, establishing a zero-trust architecture before any commercial payment systems are deployed.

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
- **Forensic Codebase Evidence (`SRC-012`, `SRC-013`):**
  - Out of 99 registered Express endpoints in `server.ts`, exactly 23 endpoints use inline `requireAuth`.
  - 76 endpoints lack inline route guards, relying on unverified assumptions about global middleware.
  - `/api/onboard` contains hardcoded backdoor invite codes (`COCT-...` and `PRO-...`) that mint privileged claims.
  - Development bypass endpoints (`/api/dev-login`) are compiled directly into the server bundle.

---

## 8. Gap Analysis
1. Hardcoded invite backdoor strings must be removed from `server.ts` and `src/lib/adminEmails.ts` (`IMP-002`, `IMP-009`).
2. Every private route in `endpoints.tsv` must be fortified with explicit `requireAuth` or role middleware (`IMP-001`).
3. Development routes must be quarantined to `NODE_ENV !== 'production'` (`IMP-003`).
4. Automated route authorization parity test must be wired into CI (`TRD-TEST-004`).

---

## 9. In Scope
- Auditing all 99 Express routes against `endpoints.tsv`.
- Implementing `requireAuth` middleware on all private routes.
- Implementing role verification middleware: `requireRole(['super_admin'])`, `requireRole(['tenant_admin', 'super_admin'])`.
- Refactoring `/api/onboard` to validate invite tokens against a secure Firestore collection `/invites` with single-use consumption.
- Moving dev credentials to local `.env` and removing hardcoded email addresses from bundle.
- Writing an automated Vitest route authorization characterization test that asserts 401 on every private endpoint without tokens.

---

## 10. Out of Scope
- Implementing hardware biometric multi-factor authentication (MFA) devices (standard Firebase Auth MFA suffices).
- Re-architecting Express into a distributed microservices mesh.

---

## 11. User Stories
- **`US-FEAT-ADM-01`**: As a security engineer, I want an automated test suite verifying that every non-public endpoint rejects unauthenticated requests, so that security regressions are caught in CI.
- **`US-FEAT-ADM-02`**: As a tenant admin, I want to generate a secure, single-use team invite link, so that new employees can join our organization without exposing administrative passwords.
- **`US-FEAT-ADM-03`**: As a public guest, I want to continue searching parcels and viewing the public map without encountering login prompts.

---

## 12. Functional Requirements
- **`FR-FEAT-ADM-001`**: The server shall apply `requireAuth` middleware to all routes in `endpoints.tsv` classified as private or protected.
- **`FR-FEAT-ADM-002`**: Requests lacking a valid `Authorization: Bearer <token>` header shall receive `401 Unauthorized` with body `{ error: "Authentication required" }`.
- **`FR-FEAT-ADM-003`**: Requests with valid tokens but insufficient roles shall receive `403 Forbidden` with body `{ error: "Insufficient privileges" }`.
- **`FR-FEAT-ADM-004`**: `/api/onboard` shall reject all requests that do not present a valid, unspent token matching an active record in Firestore `/invites`.
- **`FR-FEAT-ADM-005`**: Upon invite consumption, the invite record shall be atomically marked `status: 'consumed'` within a database transaction.
- **`FR-FEAT-ADM-006`**: All dev endpoints (`/api/dev-login`) shall return `404 Not Found` when `process.env.NODE_ENV === 'production'`.

---

## 13. Non-Functional Requirements
- **Middleware Overhead:** Token verification and role inspection must execute in < 10ms.
- **Audit Logging:** Every `401 Unauthorized` and `403 Forbidden` event must log client IP, route, and timestamp for intrusion detection.

---

## 14. User Flow

```mermaid
flowchart TD
    A[Incoming HTTP Request to Express Server] --> B{Is Route Public?}
    B -- Yes (e.g. /api/health, /api/search) --> C[Allow Request to Route Handler]
    B -- No (Private Endpoint) --> D{Has Valid Authorization Bearer Token?}
    D -- No --> E[Return 401 Unauthorized & Log Security Alert]
    D -- Yes --> F[Verify Firebase Token & Extract User Claims]
    F --> G{Does Route Require Specific Role?}
    G -- No --> H[Allow Request to Route Handler]
    G -- Yes (e.g. /api/admin/*) --> I{User Role in Allowed Roles?}
    I -- No --> J[Return 403 Forbidden & Log Security Alert]
    I -- Yes --> K[Attach req.user & Execute Route Handler]
```

---

## 15. UX / Screen Requirements
- **Admin Users Console (`src/pages/admin/UsersPage.tsx`):**
  - "Invite New User" button opening modal.
  - Modal inputs: Email, Organization, Role (`standard_user`, `tenant_admin`).
  - Generates copyable cryptographically secure single-use link: `https://capewise.co.za/auth/onboard?token=inv_...`.
  - Active Invites table displaying: Email, Role, Created, Status (Pending / Consumed / Expired), Revoke action.

---

## 16. Data Requirements
- **Firestore Collection `/invites/{tokenHash}`:**
  - `id`: SHA-256 of invite secret.
  - `email`: Target invitee email.
  - `tenantId`: Organization to join.
  - `role`: Role to be minted.
  - `createdByUserId`: Super admin identity.
  - `status`: `'pending' | 'consumed' | 'expired'`.
  - `expiresAt`: ISO timestamp (valid for 72 hours).

---

## 17. Domain Model

```typescript
export interface SecureInviteRecord {
  id: string;               // Token Hash
  tenantId: string;
  email: string;
  role: 'standard_user' | 'tenant_admin' | 'super_admin';
  createdByUserId: string;
  status: 'pending' | 'consumed' | 'revoked' | 'expired';
  createdAt: string;
  expiresAt: string;
  consumedAt: string | null;
  consumedByUid: string | null;
}
```

---

## 18. API Requirements
- `POST /api/admin/invites` (`super_admin` only)
  - Body: `{ email: string, tenantId: string, role: string }`
  - Response: `{ inviteUrl: string, expiresAt: string }`
- `POST /api/onboard` (Public/New User)
  - Body: `{ token: string, uid: string }`
  - Response: `{ status: 'success', role: string, tenantId: string }`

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
