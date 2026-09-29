## 2026-09-14 - Admin Invite Endpoint Missing Auth & RBAC Verification
**Vulnerability:** `POST /api/admin/invite` previously processed user invitation and custom claim creation without verifying the caller's Firebase Bearer token, enforcing role-based authorization, or checking tenant boundary constraints. It also trusted `requestedByUid` directly from the request body.
**Learning:** Admin endpoints operating on user account management and custom claim assignment must consistently enforce Bearer token verification (`verifyIdToken`), caller role authorization, tenant scoping (`callerTenantId === targetTenantId`), and assignable role allowlisting to prevent unauthenticated account creation and privilege escalation.
**Prevention:** Always mirror the canonical RBAC pattern established in `/api/admin/create-user` for all user management administrative routes.

## 2026-09-14 - Onboarding Endpoint Unsanitized Role Payload Privilege Escalation
**Vulnerability:** `POST /api/onboard` accepted arbitrary `role` strings from `req.body.role` during tenant onboarding or workspace switching without validating against an assignable role allowlist or verifying whether the caller was authorized to assign elevated roles such as `super_admin`.
**Learning:** Endpoints that set user custom claims or persist user profile roles during onboarding/switching must strictly validate requested roles against `ASSIGNABLE_ROLES` allowlists, block non-`super_admin` callers from requesting `super_admin` roles (returning 403), and preserve the caller's established non-superadmin role rather than trusting request payload parameters.
**Prevention:** Always validate and guard custom claim assignment in onboarding and workspace-switching handlers against role allowlists and caller authorization boundaries.
