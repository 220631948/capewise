## 2026-09-14 - Admin Bootstrap Endpoint Missing Role Allowlist & Unconfigured Secret Check
**Vulnerability:** `POST /api/admin/bootstrap` previously accepted any `role` string from the request body without checking against an allowlist, allowing arbitrary custom claims assignment during bootstrapping. It also attempted comparison when `ADMIN_BOOTSTRAP_SECRET` was unconfigured on the server.
**Learning:** Bootstrap endpoints that assign high-privilege claims must strictly validate input fields (`email`, `tenantId`), restrict target roles against canonical RBAC allowlists (`['standard_user', 'tenant_admin', 'super_admin']`), and fail securely with HTTP 403 when server secrets are unconfigured.
**Prevention:** Always enforce server-side secret configuration guards and role allowlisting on bootstrap/initialization routes.

## 2026-09-14 - Admin Invite Endpoint Missing Auth & RBAC Verification
**Vulnerability:** `POST /api/admin/invite` previously processed user invitation and custom claim creation without verifying the caller's Firebase Bearer token, enforcing role-based authorization, or checking tenant boundary constraints. It also trusted `requestedByUid` directly from the request body.
**Learning:** Admin endpoints operating on user account management and custom claim assignment must consistently enforce Bearer token verification (`verifyIdToken`), caller role authorization, tenant scoping (`callerTenantId === targetTenantId`), and assignable role allowlisting to prevent unauthenticated account creation and privilege escalation.
**Prevention:** Always mirror the canonical RBAC pattern established in `/api/admin/create-user` for all user management administrative routes.
