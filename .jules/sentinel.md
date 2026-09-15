## 2026-09-14 - Admin Invite Endpoint Missing Auth & RBAC Verification
**Vulnerability:** `POST /api/admin/invite` previously processed user invitation and custom claim creation without verifying the caller's Firebase Bearer token, enforcing role-based authorization, or checking tenant boundary constraints. It also trusted `requestedByUid` directly from the request body.
**Learning:** Admin endpoints operating on user account management and custom claim assignment must consistently enforce Bearer token verification (`verifyIdToken`), caller role authorization, tenant scoping (`callerTenantId === targetTenantId`), and assignable role allowlisting to prevent unauthenticated account creation and privilege escalation.
**Prevention:** Always mirror the canonical RBAC pattern established in `/api/admin/create-user` for all user management administrative routes.

## 2026-09-15 - Force Password Reset Endpoint Missing Auth & Tenant Authorization Checks
**Vulnerability:** `POST /api/admin/force-password-reset` allowed unauthenticated callers to revoke refresh tokens and generate password reset links for any user specified by `uid`, returning the reset link directly in the API response.
**Learning:** Password management and user security state endpoints must strictly enforce Bearer token authentication (`verifyIdToken`), require administrative authorization (`super_admin` or `tenant_admin`), enforce tenant boundary scoping (`callerTenantId === targetTenantId`), and prevent non-super_admins from modifying super_admin accounts.
**Prevention:** Verify ID tokens and apply canonical RBAC and tenant-scoping checks on all user lifecycle management routes before invoking administrative Firebase Auth actions.
