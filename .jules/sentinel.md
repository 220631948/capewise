## 2026-09-14 - Admin Invite Endpoint Missing Auth & RBAC Verification
**Vulnerability:** `POST /api/admin/invite` previously processed user invitation and custom claim creation without verifying the caller's Firebase Bearer token, enforcing role-based authorization, or checking tenant boundary constraints. It also trusted `requestedByUid` directly from the request body.
**Learning:** Admin endpoints operating on user account management and custom claim assignment must consistently enforce Bearer token verification (`verifyIdToken`), caller role authorization, tenant scoping (`callerTenantId === targetTenantId`), and assignable role allowlisting to prevent unauthenticated account creation and privilege escalation.
**Prevention:** Always mirror the canonical RBAC pattern established in `/api/admin/create-user` for all user management administrative routes.

## 2026-09-16 - Force Password Reset Endpoint Missing Auth & Tenant Boundary Enforcement
**Vulnerability:** `POST /api/admin/force-password-reset` previously processed token revokation and password reset link generation without verifying the caller's Firebase Bearer token, checking administrative authorization, or enforcing tenant boundary scoping.
**Learning:** Administrative account management endpoints (such as password reset link generation and token revocation) must verify Bearer token authenticity via `verifyIdToken`, restrict access to authorized roles (`super_admin`/`tenant_admin`), and enforce tenant boundary scoping (`callerTenantId === targetTenantId`) to prevent unauthenticated user account lockout or reset link generation across tenant boundaries.
**Prevention:** Every route under `/api/admin/*` must strictly enforce Bearer token verification and RBAC + tenant checks.
