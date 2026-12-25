<!--
FILE: docs/planning/18-TEST-PLAN-UPLOAD-VIRUS-SCANNING.md
PURPOSE: Test plan for virus scanning on file uploads: infected files rejected, clean files accepted, scanner-unavailable fails closed. Contains test scenarios, expected assertions, test script paths, and run commands. No production code is modified by this plan; only test scripts (to be authored) and this document are added.
LAST-VERIFIED: 2026-12-22 (document only; referenced test scripts not yet authored)
AUTHORITY: Medium (test plan; defines contract for a capability not yet implemented — see Gap note below)
CHANGE NOTES:
  - 2026-12-22: created.
-->

# Test Plan — Virus Scanning on File Uploads

## 1. Scope
Verifies the malware guard on the file-upload path: infected files are rejected, clean files are accepted, and an unavailable virus scanner fails closed (upload blocked rather than admitted unscanned).

Current upload path (for context): `POST /api/storage/azure/sas` mints a short-lived Azure Blob SAS URL; the client uploads bytes directly to Azure (`users/{uid}/` path guard, `contentType` scoped). There is **no server-side virus scan** on this path today — repository search found no ClamAV/clamd/antivirus client and no scan middleware. This plan therefore specifies the contract for the scanning layer (`VirusScanService` + scan gate) and the tests that must pass once it is implemented (TDD: scripts are authored first against the planned interface and fail until the service exists).

Scanning placement decision (not made by this plan; record here for test-design purposes): either (a) a server-side scan proxy endpoint that receives bytes, scans, then writes to blob, or (b) post-upload quarantine with scan-before-serve. The scenarios below are written against placement (a) — scan-before-commit — and note where placement (b) diverges.

## 2. Regression baseline
- None: no virus-scanning tests exist in the repo. `scripts/qa/` holds QA/audit scripts (`verify-*.mjs`, `audit-*.mjs`) but none cover upload scanning.
- Adjacent coverage: `POST /api/storage/azure/sas` SAS minting, `assertUserBlobPath` tenant path guard (`users/{uid}/`, no `..`, max 1024 chars), Azure SDK availability 503.

## 3. Test scenarios

| ID | Scenario | Given | When | Then |
|----|----------|-------|------|------|
| V1.1 | Clean file accepted | Valid Azure SAS config; `VirusScanService` stubbed to return `{status:'clean'}` | Upload endpoint receives file bytes (e.g. PDF, < 5 MB) | HTTP 200/202; upload proceeds / SAS or object reference returned; object stored under `users/{uid}/`; scan event recorded (`scannedAt`, `scanner`, `sha256`, status clean) |
| V1.2 | Infected file rejected | `VirusScanService` stubbed to return `{status:'infected', threat:'EICAR-Test-File'}` (EICAR test signature bytes) | Upload endpoint receives infected bytes | HTTP 400/403; code `VIRUS_DETECTED`; object NOT written to blob / quarantined immediately; no download URL issued; audit event recorded with threat name |
| V1.3 | Scanner unavailable → fail closed (connection refused) | `VirusScanService` throws `ECONNREFUSED` / scanner service down | Upload endpoint receives any file | HTTP 503; code `SCANNER_UNAVAILABLE`; bytes NOT written to blob; no download URL; request fails before any blob commit |
| V1.4 | Scanner unavailable → fail closed (timeout) | `VirusScanService` times out | Upload endpoint receives file | HTTP 503; code `SCANNER_UNAVAILABLE`; no partial admission; no fallback to "assume clean" |
| V1.5 | Scanner error (unparseable result) | Scanner returns malformed/empty result | Upload endpoint receives file | HTTP 503; code `SCANNER_UNAVAILABLE` or `SCAN_UNKNOWN_RESULT`; fail closed, never admit on ambiguous result |
| V1.6 | Clean-file scan cache by content hash | Same `sha256` uploaded twice, first result cached clean | Second upload of identical bytes | HTTP 200; scan skipped (cache hit); cache entry keyed by `sha256`; cache invalidation on scanner definition update |
| V1.7 | Empty / 0-byte file | Zero-byte upload | Upload endpoint receives empty file | HTTP 400; rejected before scan (or scanned as clean with explicit empty-file policy documented) — no crash, no blob write of empty object |
| V1.8 | Oversized file | File exceeds size limit (e.g. > 50 MB) | Upload endpoint receives oversized file | HTTP 413; rejected before scan; no scanner invocation (size guard is cheaper and fails closed independently) |
| V1.9 | Tenant-scoped scan quarantine | Infected file uploaded under tenant A's path (`users/{uidA}/…`) | Tenant B attempts download or scan result lookup | HTTP 403/404; tenant B cannot access tenant A's quarantined or scanned object (overlaps plan 19) |
| V1.10 | Serve-time gate for legacy (pre-scan) blobs | Blob exists that was uploaded before scanning was enabled | Download/serve request for the unscanned blob | HTTP 403/410 code `OBJECT_UNSCANNED` until scanned clean; on-demand scan then admit (placement b only; placement (a) marks N/A) |

## 4. Expected assertions (summary)
- Status codes: clean → 200/202; infected → 400/403 code `VIRUS_DETECTED`; scanner unavailable/timeout/garbage → 503 code `SCANNER_UNAVAILABLE` (never 2xx); empty → 400; oversized → 413 before scan.
- Blob state: infected bytes never committed to the served container; quarantined objects isolated and not served; download URL never issued for infected/unscanned objects.
- Audit: every scan attempt recorded (`sha256`, `scanner`, `status`, `threat?`, `scannedAt`, `tenantId`/`uid`); fail-closed rejections recorded with reason.
- Fail-closed invariant: any scanner exception, timeout, or unparseable result ⇒ upload rejected; no code path admits bytes on scanner ambiguity.
- Cache: content-hash cache only skips re-scan for previously-clean content; cache never stores "infected" as clean; cache keyed by `sha256` + scanner version.

## 5. Test scripts and how to run

| Script | Coverage | How to run |
|--------|----------|------------|
| `scripts/qa/upload-virus-scan.test.ts` | V1.1–V1.8, V1.10 (service layer: `VirusScanService` with jest-style mock scanner + stubbed Azure blob; no network) | `npx tsx scripts/qa/upload-virus-scan.test.ts` |
| `scripts/qa/upload-virus-scan-routes.test.ts` (optional companion) | V1.1, V1.2, V1.3, V1.9 full HTTP round-trip against booted dev server | `PORT=3001 npm run dev` → `BASE_URL=http://localhost:3001 npx tsx scripts/qa/upload-virus-scan-routes.test.ts` |

Conventions: `node:test` + `node:assert/strict`; `FILE:` header comment block; in-memory DB/blob stubs patterned on `scripts/pbi039.payment_gateway.test.ts`; EICAR test file used only as a fixture byte string (harmless test signature, never a real virus).

Precondition: `VirusScanService` and the scan gate do not exist yet. Scripts are authored first (test-first/TDD per repo convention) and will fail until the service and gate are implemented — an `ENAB` technical enabler (scanner client + route middleware) is required before these scripts can pass.

Wiring into CI: once scripts pass locally, register them in `package.json` `test:quality` and confirm `npx tsc --noEmit`, `npx eslint scripts/qa/...`, `npm run test:quality`, and `npm run governance:gate` all green before merge.
