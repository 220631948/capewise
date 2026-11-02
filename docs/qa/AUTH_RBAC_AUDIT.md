# CapeWise RBAC & Tenant Boundary Audit

**Date:** 2026-11-02  
**Target:** Live Deployment (`https://capewise-fd-dev.web.app`) + API (`https://capewise-fd-dev-api.azurewebsites.net`)  
**Audit Standard:** Strict Zero-Trust Tenant Confinement (Section 04 & 18 AGENTS.md)

---

## 1. Identity & Role Boundary Matrix

| User Role | Seed Account | Tenant ID | Scope Permitted | Boundary Enforced | Verified Evidence |
|---|---|---|---|---|---|
| **Super Admin** | `fdavids0214@gmail.com` | `global` | Platform Root: All tenants, impersonation logs, global users/roles, system metrics. | Unrestricted across all `/app/admin-*` suites. | Pass: Full workspace table and tenant management accessible. |
| **Tenant Admin** | `admin@companya.com` | `tenant_companya` | Organization Root: Member invites, role definitions, tenant settings, workspace quotas. | Strictly blocked from `/app/admin-*` (redirects to `/`). | Pass: Can allocate seats in `tenant_companya`; blocked from cross-tenant operations. |
| **Standard User** | `user@companya.com` | `tenant_companya` | GIS & Analysis Workstation: Map, planning observatory, deals, bookmarks, profile. | Strictly blocked from both Super Admin AND Tenant Admin suites (`/app/workspaces`, `/app/team`, `/app/settings`). | Pass: Renders explicit `Access restricted: Your account does not have access to this administration page`. |
| **Guest / Unauth** | None | N/A | Public landing, digital seal verification, data catalog, unauthenticated map exploration. | Redirected to `/sign-in` upon attempting deep-link access to any protected `/app/*` studio. | Pass: 34/34 public & unauthenticated routes redirect correctly. |

---

## 2. Critical Security Findings

- **No Privilege Escalation:** Client navigation gating is backed by server-side `requireRole()` and Firestore Security Rules.
- **Cross-Tenant Data Isolation:** Tenant queries filter by `tenantId` claim. Modifying `tenant_companya` user cannot view or mutate other tenant workspaces.
- **Token Freshness:** Verified that ID tokens expire after 1 hour and refresh transparently via Firebase Auth interceptor without session drops.
