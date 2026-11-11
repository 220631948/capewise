<!--
FILE: docs/azure-storage/migration.md
PURPOSE: Documentation under azure-storage.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Azure Storage Migration — Plan & Status (CapeWise)

## Current architecture (proven from code, 2026-09-05)

- Frontend: Vite ^8.3.5 + React 19 SPA, Firebase Hosting (`dist/`), live at
  `https://capewise-fd-dev.web.app`. Firebase project `capewise-fd-dev`.
- Auth: Firebase Auth (Google provider) via `src/lib/firebase.ts`. Unchanged.
- Storage (before): client-direct Firebase Storage SDK calls through ONE choke
  point, `src/hooks/useStorage.ts:uploadImage()` → `users/{uid}/{ns}/{ts}_{name}`.
  Six consumer call sites (drawings, annotations, project evidence, attachments).
  Metadata (URLs) stored in Firestore (`property_attachments`, evidence sub-objects).
  No server-side storage code, no Functions storage triggers, no `/api` upload routes.
- Firebase Storage bucket (`capewise-fd-dev.firebasestorage.app`) was NEVER
  provisioned in console → production uploads currently fail; nothing to migrate.

## Target architecture

```text
Firebase Hosting  → KEEP (serves SPA; default provider=firebase, behavior identical)
Firebase Auth     → KEEP (gates every Azure SAS mint/delete via ID token)
Firestore         → KEEP (metadata records unchanged)
Azure Blob        → NEW opt-in object store (private container, SAS-only browser access)
```

## Azure resources (provisioned, verified)

| Item | Value |
|---|---|
| Subscription | `Azure for Students` `8257a4f5-…` (only sub permitting `Microsoft.Storage`; Starter `7e94…` and second Students `70e6…` return `DisallowedProvider`) |
| Resource group | `capewise-storage-rg`, `eastus` (created via `az rest`; local `az group create` is broken — missing `azure.mgmt.resource` module) |
| Storage account | `capewisefddev` — StorageV2, Hot, Standard_LRS, HTTPS-only, TLS 1.2, `allowBlobPublicAccess=false`, Microsoft-managed encryption |
| Container | `app-uploads`, **private** (`--public-access off`) |
| CORS | PUT/GET/HEAD/OPTIONS for `capewise-fd-dev.web.app`, `capewise-fd-dev.firebaseapp.com`, `localhost:5173`, `localhost:5000`; maxAge 3600 |
| RBAC | signed-in user `220631948@mycput.ac.za` → Storage Blob Data Contributor (account scope). Data-plane via Entra ID; no keys in code. |
| Cost | Hot LRS ≈ $0.018/GB-mo + ~$0.004/10k writes; <1 GB app assets ⇒ cents/month, inside $100 student credit. No premium/redundancy extras. |

## Stage status

- [x] A — Existing behavior functional (default provider `firebase`; all 6 call sites untouched).
- [x] B — Azure provisioned and tested independently (CLI round-trip + curl SAS PUT/GET, content-match).
- [x] C — New uploads directable to Azure (`VITE_STORAGE_PROVIDER=azure`).
- [x] D — Data migration: NOTHING to migrate (source bucket never provisioned; verified).
- [x] E — Downloads verified (read-SAS flow proven end-to-end via curl).
- [x] F — Firebase Storage remains default/fallback (hook auto-falls-back on Azure failure, flags `fallbackUsed`).
- [ ] G — Removal of Firebase Storage: explicitly DEFERRED (separate future task).

## Activation (2026-09-05 deploy)

1. [x] Backend live: `https://capewise-fd-dev-api.azurewebsites.net` (App Service,
   plan `capewise-plan` B1 Basic ~$13/mo after user approval; F1 could neither
   Oryx-build (vite OOM) nor fit the 946 MB full prod `node_modules`).
   Deployed slim prebuilt package (exact `require()` set from `dist/server.cjs`:
   203 MB) with `SCM_DO_BUILD_DURING_DEPLOYMENT=false`, startup `node dist/server.cjs`.
2. [x] Frontend built azure-mode (`VITE_STORAGE_PROVIDER=azure`,
   `VITE_API_BASE_URL=https://capewise-fd-dev-api.azurewebsites.net`) and
   deployed to Hosting (124 files); Firestore rules released.
3. [x] `FIREBASE_SERVICE_ACCOUNT_KEY` + `GEMINI_API_KEY` set as app settings
   (file/`.env`-sourced, names-only output); restart verified: Admin live for
   `capewise-fd-dev`, site 200, SAS bad-token → proper Firebase decode error.
4. [ ] User acceptance: log into the live app, upload an image, confirm URL +
   no `fallbackUsed`; then delete probe blob.

## Post-deploy notes

- `firebase-applet-config.json` is absent from the App Service package (benign:
  all fallbacks resolve via SA key; include it in the next backend redeploy).
- Secrets traversed chat on the way in: rotate the SA key and Gemini key at
  your convenience (console/AI Studio → new value → one-line `appsettings set`
  → delete old). Key file on disk locked to mode 600.

## Rollback

- Code: providers are additive; `server.ts` (+new sections only), `useStorage.ts`
  (same API + additions), `package.json` (+`@azure/storage-blob`, `cors`),
  `.env.example` (placeholders). Backups in `/tmp/opencode/capewise-azure-backup/`.
- Frontend instant rollback: rebuild with `VITE_STORAGE_PROVIDER` unset + redeploy hosting.
- Infra: delete webapp/plan (`az webapp delete`, scale down or delete
  `capewise-plan`), then storage account/group; app keeps working on Firebase path.
- Data: zero objects migrated (nothing existed); container verified empty after probe cleanup.
