## 2026-09-14 - Onboard Endpoint Unrestricted Role Assignment Privilege Escalation
**Vulnerability:** `POST /api/onboard` accepted `role` directly from `req.body` without validating against an allowlist or checking the caller's existing authorization level. A non-superadmin user could send `role: 'super_admin'` in the onboard payload to elevate their custom claims and profile to super_admin.
**Learning:** Tenant onboarding and workspace-switching endpoints that mint custom claims must validate requested roles against an allowlist and restrict `super_admin` assignment exclusively to authenticated superadmin callers.
**Prevention:** Always verify caller claims and enforce role assignment boundaries before setting `adminApp.auth().setCustomUserClaims()`.

## 2026-09-14 - Admin Invite Endpoint Missing Auth & RBAC Verification
**Vulnerability:** `POST /api/admin/invite` previously processed user invitation and custom claim creation without verifying the caller's Firebase Bearer token, enforcing role-based authorization, or checking tenant boundary constraints. It also trusted `requestedByUid` directly from the request body.
**Learning:** Admin endpoints operating on user account management and custom claim assignment must consistently enforce Bearer token verification (`verifyIdToken`), caller role authorization, tenant scoping (`callerTenantId === targetTenantId`), and assignable role allowlisting to prevent unauthenticated account creation and privilege escalation.
**Prevention:** Always mirror the canonical RBAC pattern established in `/api/admin/create-user` for all user management administrative routes.
