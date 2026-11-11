<!--
FILE: docs/azure-storage/migration-report.md
PURPOSE: Documentation under azure-storage.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Azure Storage Migration Report (2026-09-05)

## Source inventory (Firebase Storage)

- Bucket `capewise-fd-dev.firebasestorage.app` was never provisioned (console
  "Get Started" never completed; deploy error on record).
- Therefore: **0 source objects, 0 bytes, 0 references to remap, 0 orphans.**
- Copy-vs-move, checksum, and reference-rewrite steps are N/A by vacuity.
- Existing Firestore `url` fields (if any were written against an unprovisioned
  bucket) are out of scope and untouched.

## Destination verification (Azure Blob)

| Check | Evidence |
|---|---|
| Account reachable | `az storage account show capewisefddev` → Succeeded, Hot/LRS/HTTPS/TLS1.2 |
| Container exists, private | `container create` → `created:true`; `--public-access off`; account `allowBlobPublicAccess=false` |
| Upload works | CLI upload + curl SAS PUT → `201` |
| Download works | CLI download + curl SAS GET → `200`, `diff` → `ROUNDTRIP:CONTENT-MATCH`, `E2E:CONTENT-MATCH` |
| Delete works | `blob delete` (both probes) → success; container empty afterwards |
| Permissions correct | Entra-ID data plane via Storage Blob Data Contributor; user-delegation SAS (`skoid` present) |
| Secrets protected | No key/connection string in repo (`grep` clean); SAS-only browser flow |

## Migration totals

```text
source objects:      0
destination objects: 0 (2 probes uploaded, verified, deleted)
successful copies:   0 (nothing to copy)
failed copies:       0
skipped objects:     0
verification failures: 0
orphaned objects:    0
total bytes moved:   0
rollback information: see migration.md (flag flip + optional account delete)
```
