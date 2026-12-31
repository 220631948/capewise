<!--
FILE: docs/azure-storage/survey-photo-lifecycle.md
PURPOSE: Operational runbook and POPIA Section 14/19 retention lifecycle policy
  documentation for QField survey photos stored in Azure Blob Storage.
LAST-VERIFIED: 2026-12-31
CHANGE NOTES:
  - 2026-12-31: Created for QField survey photo EXIF sanitization, Azure Blob
    Storage migration, audited deletion, and automated POPIA retention expiry.
-->

# Survey Photo Storage & POPIA Retention Lifecycle

## Overview

QField offline survey photos ingested through `POST /api/survey/import-package`
are validated by magic-byte signature (JPEG, PNG, WebP), re-encoded
asynchronously into stripped JPEG buffers (removing EXIF, GPS, XMP, and IPTC
metadata), and persisted directly to private Azure Blob Storage rather than
local container disk (`uploads/survey` is never written to or statically
mounted).

## Tenant-Scoped Blob Layout

- **Container:** `app-uploads` (or `AZURE_STORAGE_CONTAINER` env override)
- **Blob key format:** `tenants/{tenantId}/survey/{serverPhotoId}.jpg`
- **Blob HTTP headers:**
  - `Content-Type: image/jpeg`
  - `Cache-Control: private, no-store`
- **Path confinement:** `assertSurveyTenantBlobPath()` enforces the
  `tenants/{tenantId}/survey/` prefix and rejects `..`, null bytes, and
  backslash escapes on every upload, read SAS mint, and deletion.
- **Fail-closed production behavior:** When `NODE_ENV=production` and
  `AZURE_STORAGE_CONNECTION_STRING` is unset, photo ingestion and inspection
  deletion return HTTP `503` instead of falling back to ephemeral local disk.

## Automated POPIA Retention Policy

To comply with POPIA Section 14 (retention limitation) and Section 19 (security
safeguards), apply the Azure Blob Storage Lifecycle Management policy template
at `infra/azure/survey-photo-lifecycle-policy.json` to the storage account.

The policy targets block blobs under `app-uploads/tenants/` (matching the
`<container>/tenants/` Azure prefix rule format) and automatically deletes
expired survey photos after 365 days from creation (adjust
`daysAfterCreationGreaterThan` per municipal contract or POPIA retention
schedule before applying).

### Deployment Command

```bash
az storage account management-policy create \
  --account-name capewisefddev \
  --resource-group <AZURE_RESOURCE_GROUP> \
  --policy @infra/azure/survey-photo-lifecycle-policy.json
```

### Verification Command

```bash
az storage account management-policy show \
  --account-name capewisefddev \
  --resource-group <AZURE_RESOURCE_GROUP> \
  --query "policy.rules[?name=='popia-survey-photo-retention-expiry']"
```

## Manual Erasure & Audit Trail

Tenant administrators (`tenant_admin` or `super_admin`) can execute an immediate
POPIA erasure request for an inspection and all associated photos:

- **Endpoint:** `DELETE /api/survey/inspections/:id`
- **Authorization:** Requires Firebase Auth (`requireAuth`), admin role
  (`tenant_admin` or `super_admin`), and verified tenant match
  (`requireSurveyTenant` + inspection ownership verification).
- **Behavior:**
  1. Deletes every associated tenant-scoped Azure blob via `deleteIfExists()`
     (treating `BlobNotFound` / `404` as idempotent success).
  2. Deletes the `field_inspections` row (cascading to `inspection_photos`).
  3. Writes an immutable tenant-scoped audit record (`action: 'survey.inspection.delete'`)
     via `AuditLogService`.
