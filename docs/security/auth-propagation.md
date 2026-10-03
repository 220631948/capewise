# Tenant Context Authentication Propagation Plan

## 1. Overview
In a multi-tenant enterprise GIS SaaS platform like **Cape Town Urban Property Intelligence**, ensuring that every data operation is strictly fenced within the user's active tenant boundary is a foundational security mandate. 

When users load spatial maps, draw annotation vectors, or query property valuation rates, the frontend queries Firestore databases and microservice layers. This document details the implementation plan to verify that `TenantAuthGuard` and the React `AuthProvider` synchronize state changes, properly propagating the authenticated user's `uid`, `role`, and `tenantId` before any read or write operation is allowed to hit Firebase Firestore.

---

## 2. Authentication Context Flow Architecture

The propagation lifecycle behaves as an asynchronous, state-guarded pipeline:

```text
  [ Firebase Auth ]
         |
  (State Change Detected)
         |
         v
  [ AuthProvider (React) ] ===(1. Fetches Claims / ID Token)===> [ Firebase JWKS ]
         |                                                               |
  (2. Parses custom claims & merges)                                     v
         |                                                       [ Extracts Tenant ID ]
         v
  [ TenantAuthGuard ] ===(3. Sets Local Storage & Memory)
         |
         +-------------------------------+-------------------------------+
         |                                                               |
         v                                                               v
  [ Firestore Queries ]                                         [ External FastAPI Proxy ]
  - Injects `where('tenantId', '==', tenantId)`                 - Passes `Authorization: Bearer <JWT>`
  - Satisfies `firestore.rules` checks                          - Validates Tenant scope server-side
```

---

## 3. Tracing the Auth State Lifecycle

To guarantee that no Firestore queries trigger with a race condition (e.g., executing a read operation before the `tenantId` is fully resolved), we implement a strict state-machine trace in the client.

### Step 1: Initial Hook Registration
When `AuthProvider` initializes, it sets a loading state of `authLoading = true` and `user = null`. It registers the `onIdTokenChanged` listener to listen to credentials minted by Firebase.

### Step 2: Custom Token Verification
Upon receiving a user object from Firebase Auth:
1.  **Read Token Claims:** Force-refresh the token (`user.getIdToken(true)`) to acquire custom authentication claims (`claims.tenantId`, `claims.role`).
2.  **Fallback Database Query:** If custom claims are not yet propagated by the background onboarding processes, perform a fast direct look-up on `user_profiles/{uid}` inside `AuthContext` to pull the active tenant ID.
3.  **Local Memory Hydration:** Synchronize the user profile data directly onto the local memory user reference:
    ```typescript
    (currentUser as any).tenantId = profileData.tenantId;
    (currentUser as any).role = profileData.role || 'viewer';
    ```

### Step 3: Resolving the Guard
Only when both the `user` is non-null **and** the `tenantId` is populated in memory does the `AuthProvider` flip `loading = false`. Any consumer component wrapped in `<RequireAuth>` or `<TenantAuthGuard>` remains blocked in a loading state until this synchronization completes.

---

## 4. Verification and Debugging Trace Steps

To ensure that the tenant context is properly propagated and race conditions are mitigated, developers must perform the following diagnostic traces:

### A. Console Network Assertion
During initial page load, verify the order of operations in the browser Developer Console:
1.  `[AUTH] ID Token state changed. User authenticated: <UID>`
2.  `[AUTH] Loading claims from token...`
3.  `[AUTH] Claims loaded successfully. Tenant ID mapped: <TENANT_ID>`
4.  `[AUTH] AuthProvider loading completed. Releasing UI threads.`
5.  `[FIRESTORE] Fetching projects for tenant: <TENANT_ID>`

*If Step 5 occurs before Step 3, a race condition is active. Check that the component executing the query is wrapped properly inside `<TenantAuthGuard>` or utilizes the `authLoading` boolean as a query guard.*

### B. ID Token Inspection Tool
Developers can trace custom claim injection by outputting the decoded base64 token payload inside the **Identity & DB** tab of the map's Spatial Diagnostics Overlay:
```json
{
  "iss": "https://securetoken.google.com/capewise-property-intelligence",
  "aud": "capewise-property-intelligence",
  "sub": "auth_user_uid_12345",
  "tenantId": "org_cape_town_developers_assoc",
  "role": "tenant_admin"
}
```

---

## 5. Mitigation of Common Propagation Failures

| Failure Mode | Root Cause | Remediation Plan |
| :--- | :--- | :--- |
| **Firestore returns `Missing or insufficient permissions` on initial load.** | The Firestore query was issued *before* the `tenantId` property was attached to the React user state. | Wrap the query hook in a conditional guard: `enabled: !!user?.tenantId`. |
| **New sign-up has no `tenantId` in claim token.** | The user was registered via Firebase Auth but the onboarding background Cloud Function has not yet written the custom claims. | Inside `AuthContext`, implement the active Firestore fallback query to read `user_profiles/{uid}` immediately as a local override state. |
| **Role escalation does not reflect on client.** | Custom claims are cached locally for up to 1 hour. | Force the token to update instantly using `auth.currentUser.getIdToken(true)` upon receiving 403 or permission-denied errors on critical operations. |

---

## 6. Next Actions

1.  **Audit Query Guards:** Review all custom hooks (`useProjects`, `useSavedMaps`, `useDrawings`) to ensure their Firestore queries are gated behind `enabled: !!user?.tenantId`.
2.  **Verify Context Wrapping:** Ensure that `TenantAuthGuard` wrapper covers the entire sidebar widget hierarchy in `MapPage.tsx` to prevent early queries on load.

---

## 7. Identity Reconciliation & Auto-Stubbing Operations

To support seamless administrative impersonation and identity reconciliation across heterogeneous data sources (Firebase Auth, Cloud SQL, and Firestore), `server.ts` exposes helper routines:
- `verifyOrProvisionUser(targetUid)`: Verifies user existence across Firebase Auth, Cloud SQL, and Firestore before completing impersonation pre-flight checks.
- If a target UID (such as legacy alias `usr-3`) is requested and missing from Firebase Auth, a stub user account is automatically provisioned with custom claims (`role: 'tenant_admin'`, `tenantId: 'tenant_companya'`), a SQL user mirror record, and a Firestore `user_profiles` document.
- Auto-stubbing operations are tagged in audit logs with `[AUTO_PROVISION]` and `[verifyOrProvisionUser]` for complete observability.
