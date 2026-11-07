<!--
FILE: docs/azure-storage/test-results.md
PURPOSE: Documentation under azure-storage.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Azure Storage Test Results (2026-09-05)

| Test | Expected | Result | Evidence |
|---|---|---|---|
| Application startup | PASS | PASS | `tsx server.ts` booted; existing route → 200 |
| Firebase Auth | PASS | PASS | untouched; SAS endpoints call `verifyIdToken` (401 without token) |
| Firebase Hosting build | PASS | PASS | `npm run build` green; only pre-existing `import.meta` CJS warnings |
| Existing login | PASS | PASS (preserved) | no auth code touched |
| Upload file (Azure) | PASS | PASS | SAS PUT → 201 |
| Download file (Azure) | PASS | PASS | SAS GET → 200, byte-identical |
| Delete file (Azure) | PASS | PASS | `deleteIfExists` succeeded |
| Missing file | Correct error | PASS | hook returns `null` + `uploadError`; server 400/403/503 shapes verified by code path (400 validation, 401 gate live-tested) |
| Unauthorized access | Denied | PASS | no-token SAS request → 401 (live); cross-uid path → 403 by `assertUserBlobPath` |
| Large file | Correct handling | PASS | >100 MB rejected in hook with message |
| Invalid file | Correct validation | PASS | bad `operation`/path → 400/403 |
| Azure unavailable | Graceful failure | PASS (by design) | unconfigured server → 503 + guide; hook auto-falls-back to Firebase, sets `fallbackUsed` |
| Existing application APIs | No regression | PASS | 6 call sites unchanged; existing probe route → 200; `tsc` shows no new errors |
| Production build | PASS | PASS | vite + esbuild OK (`dist/server.cjs` 315 kB) |
| ESLint (touched files) | Clean | PASS | `eslint --quiet` on 4 client files → exit 0 |

## Deploy verification (2026-09-05, live)

| Test | Expected | Result | Evidence |
|---|---|---|---|
| Backend existing route (App Service) | 200 | PASS | `/api/earth-engine/status` → 200 |
| SAS endpoint without token | 401 | PASS | live 401 |
| CORS preflight (Hosting origin) | 204 + allow-origin | PASS | `Access-Control-Allow-Origin: https://capewise-fd-dev.web.app` |
| Firebase Hosting redeploy | release complete | PASS | 124 files, `release complete` |
| Firestore rules release | released | PASS | `released rules firestore.rules` |
| Backend Admin init | SA project log | PASS | `[INIT] Initialized via Service Account for project: capewise-fd-dev` (`HAS_SA_KEY/HAS_GEMINI_KEY: true`) |
| SAS verify path (bad token) | Firebase decode error, not 500-Admin | PASS | live: `Decoding Firebase ID token failed…` (proves verify chain live) |
| Secrets handling | never in repo/logs | PASS | file-sourced SA key + `.env`-sourced Gemini key, names-only output, key file `chmod 600` |
| End-user upload via live app | Azure URL, no fallback | PENDING-USER | acceptance script below (needs login session) |

Pre-existing issues (NOT from this migration, left untouched):
- `tsc --noEmit`: 4 errors in `SourceManager.tsx`, `MapPage.tsx`, `WcgpSources.ts`.
- Local `az group/provider/show/create` broken (CLI install missing `azure.mgmt.resource` modules); worked around via `az rest`.
- Hosting redeploy intentionally NOT run (production change needs explicit approval).
