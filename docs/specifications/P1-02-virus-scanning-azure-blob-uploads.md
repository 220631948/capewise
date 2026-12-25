<!--
FILE: docs/specifications/P1-02-virus-scanning-azure-blob-uploads.md
PURPOSE: Implementation specification for P1-02 — Virus/Malware Scanning on Azure Blob Uploads (integrate scan into the direct-to-blob SAS upload pipeline; infected bytes never served; scan results logged with provenance).
LAST-VERIFIED: 2026-12-22 against server.ts, docs/azure-storage/architecture.md, .env.example, package.json, docs/planning/BEYOND-LIMITS-TASKS.md
CHANGE NOTES: Initial draft. No production code modified.
-->

# P1-02 — Virus/Malware Scanning on Azure Blob Uploads

## Document Control

| Field | Value |
|---|---|
| Task ID | P1-02 (source: docs/planning/BEYOND-LIMITS-TASKS.md:24-33) |
| Status | Draft specification (implementation not started) |
| Owner | Security/Infrastructure |
| Priority | P1 — security critical |
| Evidence status | CAP-019 (Azure Blob SAS): "Virus/malware scanning not integrated into upload pipeline" |
| Related documents | docs/azure-storage/architecture.md · src/server/authGuard.ts · docs/engineering/domains/tenancy-and-authorization.md (storage.rules) · package.json |

## 1. Problem Statement

CapeWise accepts user-uploaded files (drawings, annotations, project evidence, avatars, sealed dossier PDFs) into Azure Blob Storage with **no virus/malware scanning anywhere in the upload pipeline**:

1. **Direct-to-blob uploads bypass the server.** The browser obtains a short-lived write SAS from `POST /api/storage/azure/sas` (`server.ts:5854`) and PUTs the file straight to `https://<account>.blob.core.windows.net/<container>/<blobPath>` (`docs/azure-storage/architecture.md:25-33`). The server never sees the bytes, so it cannot scan at intake.
2. **No scan step exists.** A repository-wide search for clam/clamav/virus/malware/scan found no scan integration in source (only incidental "clamps" matches in numeric validation). `docs/azure-storage/architecture.md` security decisions (:42-50) cover SAS confinement, rate limiting, and TLS — no malware control.
3. **Infected blobs are immediately downloadable.** Read SAS is minted on demand (`server.ts:5854`, `operation === 'read'`) with no precondition that the blob was scanned, so a malicious actor could upload malware and serve it to other users (or themselves) within the 15-minute SAS window.
4. **Commercial sealed PDFs are also unscanned.** `/api/commercial/webhook/payment` uploads sealed PDF bytes to Azure Blob via `getCommercialBlobStore()` (`server.ts:8009-8015`) server-side, with no scan before or after write.
5. **No scan provenance.** There is no `blobScans` record or equivalent audit log, so there is no evidence a file was ever scanned.

The upload pipeline must be re-architected so every uploaded blob is scanned, infected bytes are rejected/quarantined before they can be downloaded, and every scan result is logged with provenance. Because uploads are direct-to-blob, scanning is necessarily asynchronous post-upload with a download gate — the server cannot stream-scan a PUT it never receives.

## 2. Current State Evidence

| # | Claim | Evidence | File:line | Status |
|---|---|---|---|---|
| E1 | Write SAS minted for direct browser PUT | `POST /api/storage/azure/sas`; permissions `cw`; 15-minute lifetime; URL returned to browser | `server.ts:5854-5896` | CURRENT |
| E2 | Path confinement enforced server-side | `assertUserBlobPath` requires `users/<uid>/**`, rejects `..`/backslashes/absolute | `server.ts:5836-5843` | CURRENT |
| E3 | Read SAS with no scan precondition | `operation === 'read'` returns read SAS for any confined path | `server.ts:5868-5896` | CURRENT |
| E4 | Blob delete endpoint | `DELETE /api/storage/azure/blob`, same path confinement | `server.ts:5905-5929` | CURRENT |
| E5 | Azure SDK dependency present | `@azure/storage-blob: ^12.34.0`, lazy-loaded via `loadAzureBlobSdk()` | `package.json:53`; `server.ts:5845-5851` | CURRENT |
| E6 | Azure env documented server-only | `AZURE_STORAGE_CONNECTION_STRING`, `AZURE_STORAGE_ACCOUNT`, `AZURE_STORAGE_CONTAINER` (commented placeholders) | `.env.example:98-108` | CURRENT |
| E7 | No scan integration anywhere | Search for clam/clamav/virus/malware across repo: zero source matches | verified via search | MISSING |
| E8 | Architecture doc has no scan step | Upload flow (browser → SAS → Blob) ends at 201; "Security decisions" lists no malware control | `docs/azure-storage/architecture.md:25-50` | CURRENT |
| E9 | Sealed PDF uploads unscanned | `getCommercialBlobStore()` writes PDF bytes in payment webhook | `server.ts:7943-8096` (esp. :8009-8015) | CURRENT |
| E10 | 100 MB per-file cap | Mirroring Spark free-tier limits; enforced in client hook | `docs/azure-storage/architecture.md:56` | CURRENT |
| E11 | Rate limiter on SAS endpoints | 200 requests / 15 min per IP | `server.ts:5814-5822` | CURRENT |

## 3. Required Changes

No production code is modified by this specification. Implementation must make the following changes, traced to file:line:

**A. Choose scan architecture (one of the following; Option A recommended)**

*Option A — asynchronous post-upload scan (recommended, preserves direct-to-blob):*
- Azure Blob Storage event (or Event Grid subscription) on new blobs in `<container>/users/{uid}/**` triggers a scan worker (Azure Function / container app) running ClamAV (or equivalent SA-approved engine).
- Worker downloads the blob, scans, writes a scan record to Firestore `blobScans/{scanDocId}`: `{ blobPath, uid, sha256, engine, engineVersion, result: 'CLEAN'|'INFECTED'|'ERROR', scannedAt, bytes, provenance: { uploadedBy, uploadSasMintedAt, sourceIp } }`, then either quarantines (moves to `<container>/quarantine/{uid}/...`) or deletes infected blobs, and updates a `scanStatus` field on the blob's Firestore metadata document.
- Read-SAS gate: `POST /api/storage/azure/sas` with `operation: 'read'` (`server.ts:5868`) returns 409/403 unless the latest `blobScans` record for that blobPath is `CLEAN` (or the blob predates this control and is explicitly legacy-cleared).
- New server middleware: `assertScanClean(blobPath, uid)` reused by read-SAS and any download proxy.

*Option B — server-side proxy scan (alternative):*
- Replace direct PUT with `POST /api/storage/azure/upload` accepting multipart bytes; server stream-scans with ClamAV, then uploads to Azure Blob only when clean.
- Cost: loses direct-to-blob scalability; the 100 MB cap (`docs/azure-storage/architecture.md:56`) becomes a server memory/timeout concern; requires larger VM/App Service plan.

*Option C — native platform scanning (alternative):*
- Microsoft Defender for Storage / Azure Defender for Storage malware scanning enabled on the storage account; minimal app code, cost and licensing review required; scan result consumption via Azure Activity Log/Event Grid.

**B. New code**
- `src/services/azureStorageScanService.ts` — scan orchestration: record write, quarantine/delete decision, clean-check query (if Option A worker runs in-process; otherwise the worker lives in the function app and this file is the client-side record/query layer).
- Scan record schema in Firestore rules: `blobScans/{scanId}` writable only by the scan service identity (service account / admin), readable by owner or super_admin.
- Read-SAS gate added to `server.ts:5854-5903` (`operation === 'read'` branch): 403 `{ code: 'BLOB_NOT_SCANNED' }` when no CLEAN record exists.
- Delete path: infected-blob cleanup already covered by existing `DELETE /api/storage/azure/blob` (`server.ts:5905-5929`) plus optional auto-quarantine.

**C. Configuration**
- `.env.example`: add server-only `SCAN_ENGINE` (clamav|defender|none-dev), `CLAMAV_SOCKET`/`SCAN_ENDPOINT`, `QUARANTINE_CONTAINER`, `SCAN_REQUIRED_FOR_DOWNLOAD=true`; never `VITE_`.
- `docs/azure-storage/architecture.md`: update upload-flow diagram and security decisions to include scan step + download gate.

**D. Tests (new file `scripts/pbi-azure-blob-scan.test.ts` or similar)**
- Write SAS still requires auth + path confinement (no regression at `server.ts:5854`).
- Read SAS denied (403) when no CLEAN scan record; granted when CLEAN exists.
- Infected blob quarantined/deleted and not downloadable; scan record contains provenance fields.
- Scanner unavailable ⇒ fail closed (no read SAS granted; uploads still accepted but marked PENDING/quarantined until scanned).

## 4. Acceptance Criteria

- [ ] ClamAV or equivalent scan integrated into the upload pipeline (async post-upload via storage events, or server-side proxy, or native Defender for Storage — decision recorded in implementation).
- [ ] Infected files rejected before any blob write **or** quarantined+deleted before any read SAS can be issued (infected bytes never served).
- [ ] Scan result logged with provenance: `blobPath`, `uid`, `sha256`, engine, engineVersion, result, `scannedAt`, uploader identity.
- [ ] Read SAS (`operation: 'read'`) blocked unless latest scan result is CLEAN (fail closed).
- [ ] Scanner unavailable ⇒ fail closed (downloads blocked; uploads marked pending, not silently clean).
- [ ] Existing auth (`requireAuth` at `server.ts:5854`), path confinement (`assertUserBlobPath` :5836-5843), and rate limiting (`azureStorageLimiter` :5814-5822) preserved — no regression.
- [ ] `npm run test:quality` passes; new scan tests wired into the quality suite.
- [ ] `npm run security:scan` (gitleaks) clean — no scan engine keys or credentials committed.
- [ ] `docs/azure-storage/architecture.md` updated to reflect scan step.

## 5. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Time-of-check/time-of-use: blob uploaded and read before scan completes | Medium | High | Read-SAS gate blocks until CLEAN record; legacy blobs require explicit opt-in to bypass. |
| Scan worker downtime ⇒ all downloads blocked | Medium | Medium | Fail closed by design; optional short grace window for legacy blobs via explicit allowlist, not default. |
| ClamAV false positive on legitimate drawings/PDFs | Medium | Medium | Quarantine (not immediate delete) by default; admin review/restore path for tenant_admin/super_admin. |
| 100 MB files exceed worker memory/timeout | Low | Medium | Stream scan; size cap already enforced client-side (`docs/azure-storage/architecture.md:56`). |
| Scan engine secret/endpoint committed to repo | Low | High | Server-only env vars; gitleaks gate; `.env.example` placeholders only. |
| Cross-tenant scan record access | Low | High | Firestore rules restrict `blobScans` to owner/super_admin + scan service identity. |

## 6. Authorization Requirements

- **SAS mint (write/read)**: `requireAuth` on `POST /api/storage/azure/sas` (`server.ts:5854`) — preserved; caller's Firebase `uid` confines paths via `assertUserBlobPath` (:5836-5843).
- **Scan worker**: runs as server/service identity, not end-user identity; writes `blobScans` records via Admin SDK with service-account privileges; end users cannot write or spoof scan records.
- **Scan record reads**: owner of the blob's `uid` or `super_admin` (mirroring `storage.rules` `/users/{userId}` owner-or-super_admin pattern, `docs/engineering/domains/tenancy-and-authorization.md:54-55`).
- **Quarantine release / restore of infected blobs**: `tenant_admin` or `super_admin` only, via an admin route (new, to be specified in implementation); `standard_user` cannot restore.
- **Download of sealed commercial PDFs**: same read-SAS gate applies; payment webhook server-side writes also require a CLEAN scan before the download URL is handed to the buyer.
- **Implementation access**: Azure storage connection string and scan endpoint/key are server-only env; never `VITE_`; never committed.

## 7. Verification & Test Plan

- Unit tests: scan record schema validation; read-SAS grant/deny matrix (CLEAN / PENDING / INFECTED / absent); path confinement unchanged; rate limiter unchanged.
- Integration (staging Azure storage account): EICAR test file upload → scan worker detects INFECTED → blob quarantined → read SAS returns 403; clean file → read SAS granted.
- Fail-closed: stop scan worker → uploads accepted (PENDING), read SAS denied.
- `npm run test:quality`; `npm run security:scan`; `npm run governance:gate` (no user-facing strings added; API error codes are not user copy).
- Docs: `npm run docs:links` after updating `docs/azure-storage/architecture.md`.

## 8. Rollback

Disable the read-SAS gate (revert `server.ts:5868-5896` read branch) and disable the storage-event trigger; uploads revert to current unscanned behavior. Scan records remain in Firestore as read-only audit data. Rollback decision requires owner sign-off because it reintroduces the E7 gap.

## 9. Open Items / Assumptions

- Scan worker host not decided: Azure Function vs container app vs VM running ClamAV (Option A) vs Defender for Storage (Option C). Cost review with FinOps before implementation intake.
- Whether scanned-only restriction applies to legacy blobs uploaded before this control (default: no, with explicit legacy-cleared flag) — owner decision.
- `getCommercialBlobStore()` sealed-PDF path (`server.ts:8009`) — decide whether commercial PDFs share the same scan queue or a dedicated high-priority one.
- No changes to `VITE_STORAGE_PROVIDER=azure` client behavior expected (`.env.example:101`).
