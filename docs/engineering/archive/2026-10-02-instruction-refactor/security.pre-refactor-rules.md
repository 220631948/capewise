<!--
FILE: docs/engineering/archive/2026-10-02-instruction-refactor/security.pre-refactor-rules.md
PURPOSE: Engineering baseline, checklist, or governance document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

---
paths:
  - "firestore.rules"
  - "storage.rules"
  - "functions/**"
  - "server.ts"
  - ".env*"
---

# Security rules

- Roles (`super_admin` > `tenant_admin` > `standard_user`); tenant isolation on `tenantId`. DB invariant: `request.resource.data.role == resource.data.role` unless writer is `super_admin`.
- Zero credentials in repo: scan staged diffs with Gitleaks before committing; `AZURE_STORAGE_CONNECTION_STRING` server-env-only; SAS uploads confined to `users/{uid}/`, ID-token gated.
- Destructive remote ops (Supabase `apply_migration`, broad deletes, bucket rm) need explicit user consent first.
- GA4/POPIA: consent denied by default; `setAnalyticsConsent('granted')` only after explicit grant; no raw `gtag()` outside `ga4AnalyticsHelper.ts`.
