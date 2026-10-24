<!--
FILE: docs/security/firestore-tenant-scoping.md
PURPOSE: Proposed Firestore tenant-scoping design example; not the deployed/current rule set.
LAST-VERIFIED: 2026-10-16 (current rules distinction)
CHANGE NOTES: 2026-10-16: marked nested-rule sample as a proposal and pointed to current rules evidence.
-->

# Firestore Multi-Tenant Security & Scoping Proposal

> **Status (2026-10-16): proposal/example only; not the current production rules.** The root firestore.rules has owner-based read/write paths and collection-specific rules; this sample's nested tenant path is not evidence of deployed isolation. Use firestore.rules and an emulator/deployed rules test for current behavior.

## 1. Overview
This historical design proposal describes a target Firestore tenant-scoping architecture and migration approach. It does not describe the current root rules file or establish deployed enforcement.

---

## 2. Root Cause of the "Missing or insufficient permissions" Error

When an analyst loads the map and attempts to retrieve project vectors, drawings, or saved valuation calculations, the browser console may throw:
```text
FirebaseError: [code=permission-denied]: Missing or insufficient permissions.
```

In standard single-tenant or open-access environments, database paths are often queried globally without constraints. On a multi-tenant enterprise GIS platform, however, the Firestore security engine rejects any global query that retrieves documents across tenant boundaries. 

The error arises because:
1.  **Missing Tenant Constraints on Client Query:** The React code attempts to run `db.collection("drawings").get()`. Since this query could potentially fetch drawing files from other tenants, Firestore blocks the entire transaction.
2.  **Mismatched Custom Claims:** The user has not yet been provisioned with the correct `tenantId` claim inside their Firebase Authentication token, or the token is stale.
3.  **Pathing Structural Misalignment:** The data is being written to public routes (`/drawings/`) instead of structured multi-tenant paths (`/tenants/{tenantId}/drawings/`).

---

## 3. Strict Multi-Tenant Firestore Schema & Rules

To eliminate security risks and protect client property assessments, all tenant-authored records must reside under a nested subcollection architecture or include an embedded validation field.

### Approved Path Architecture

```text
/tenants/{tenantId}/
    ├── projects/{projectId}/
    ├── drawings/{drawingId}/
    └── preferences/{userId}/
```

### Proposed example rules (not the current root firestore.rules)

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    // Helper: Returns true if user is logged in
    function isAuthenticated() {
      return request.auth != null;
    }

    // Helper: Returns the user's mapped tenantId from custom JWT claims
    function getTenantId() {
      return request.auth.token.tenantId;
    }

    // Helper: Returns the user's role on the platform
    function getRole() {
      return request.auth.token.role;
    }

    // Helper: Returns true if the user is a super admin
    function isSuperAdmin() {
      return isAuthenticated() && (getRole() == 'super_admin');
    }

    // Tenant Space Rules
    match /tenants/{tenantId} {
      // Users can only read/write their own organization space unless they are a super_admin
      allow read, write: if isSuperAdmin() || (isAuthenticated() && getTenantId() == tenantId);

      // Subcollection isolation
      match /projects/{projectId} {
        allow read, write: if isSuperAdmin() || (isAuthenticated() && getTenantId() == tenantId);
      }

      match /drawings/{drawingId} {
        allow read, write: if isSuperAdmin() || (isAuthenticated() && getTenantId() == tenantId);
      }

      match /preferences/{userId} {
        // Preference document is further scoped down to the active user's UID
        allow read, write: if isSuperAdmin() || (isAuthenticated() && getTenantId() == tenantId && request.auth.uid == userId);
      }
    }

    // Public / Static Read-Only Data (Zoning and suburbs)
    match /static_suburbs/{suburbId} {
      allow read: if isAuthenticated();
      allow write: if isSuperAdmin();
    }
    
    match /static_zoning/{zoneId} {
      allow read: if isAuthenticated();
      allow write: if isSuperAdmin();
    }
  }
}
```

---

## 4. Migration Plan: Public to Strict Isolation

Moving an active platform from a public structure to strict tenant isolation must be accomplished in four orchestrated steps to prevent data loss or service disruption.

```mermaid
flowchart LR
    A[Step 1: Backup & Snapshot] --> B[Step 2: Restructure Paths]
    B --> C[Step 3: Update Rules]
    C --> D[Step 4: Audit & Deprecate]
```

### Step 1: Backup and Snapshot
1.  Execute a full export of the active Firestore database to a backup bucket.
2.  Inspect all legacy documents inside `/drawings` and `/projects` to ensure they have a `tenantId` field appended to their metadata properties.

### Step 2: Path Restructuring (Dual-Write Phase)
During active development, update the database writing code to execute a **dual-write**. 
*   Write to the old collection: `/drawings/{drawingId}`
*   Write to the new nested tenant route: `/tenants/{tenantId}/drawings/{drawingId}`
*   *This ensures older client versions do not crash during the deployment window.*

### Step 3: Implement Security Rules and Client Query Refactoring
1.  Deploy the strict `firestore.rules` file to the Firebase console.
2.  Refactor client-side hooks to point exclusively to the subcollection path structure:
    ```typescript
    // Legacy: db.collection("drawings").where("tenantId", "==", tenantId)
    // Refactored:
    db.collection("tenants").doc(tenantId).collection("drawings")
    ```
3.  Deploy the updated front-end application.

### Step 4: Audit, Cleanup, and Deprecation
1.  Monitor the **Centralized Log Aggregator** for any `403 Permission Denied` exceptions indicating a client is still attempting to hit the root `/drawings` path.
2.  Once all logs confirm 100% path coverage, delete all legacy root collections to free space and finalize compliance.

---

## 5. Next Actions

1.  **File Deployment:** Ensure `firestore.rules` inside the root workspace directory matches this layout.
2.  **Seeding Verification:** Update `run_seed.ts` to output sample properties inside the nested `/tenants/` subcollections to ensure correct testing on local sandboxes.
