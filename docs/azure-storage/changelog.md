# Azure Storage Changelog

## P0 — Critical / required for migration
- `server.ts` (+151, new section only): `POST /api/storage/azure/sas` (15-min
  write/read SAS, `users/{uid}/` confined, Firebase ID-token gated, rate-limited,
  503 + setup guide when unconfigured) and `DELETE /api/storage/azure/blob`.
  Header block updated (no existing code lines modified).
- `src/types/storage.ts` (new): `StorageProvider` contract, `resolveStorageProviderId`
  (default `firebase`), `buildUserBlobPath`, 100 MB cap constant.
- `src/lib/storage/firebaseStorageProvider.ts` (new): parity wrapper, unchanged path scheme.
- `src/lib/storage/azureStorageProvider.ts` (new): fetch-only SAS upload/read/delete.
- `src/hooks/useStorage.ts`: delegates to providers; `uploadImage` signature unchanged;
  additive `getFileUrl`, `deleteFile`, `fallbackUsed`, `activeProvider`; Azure failure
  auto-falls-back to Firebase once.
- `package.json`: + `@azure/storage-blob@^12.28.0` (server-side only, stays external in bundle).
- Azure infra: RG `capewise-storage-rg` (eastus), account `capewisefddev`
  (V2/Hot/LRS/HTTPS/TLS1.2, no public access), private container `app-uploads`,
  scoped CORS, RBAC Data Contributor for operator.

## P1 — Required for reliable Azure storage
- `.env.example`: `VITE_STORAGE_PROVIDER`, `VITE_AZURE_STORAGE_CONTAINER/ENDPOINT`
  placeholders + server-only `AZURE_STORAGE_*` commented template (no secrets).
- 100 MB client guard in hook (both providers; mirrors free-tier limits).

## P2 — Compatibility / security hardening (included, in-scope)
- Server+client double path confinement; SAS least-privilege (`cw`/`r`, 15 min);
  user-delegation SAS proven; legacy Firebase URLs pass through resolver.

## Deploy (2026-09-05, user-approved)

- App Service `capewise-fd-dev-api` (NODE 22, B1 after F1 proved unviable:
  Oryx vite-build OOM + 946 MB full prod deps vs 1 GB disk). Slim prebuilt
  package from exact `dist/server.cjs` externals (203 MB node_modules).
- `cors` middleware scoped to `/api/storage/` (Hosting origins + `CORS_ORIGINS`
  env); `VITE_API_BASE_URL` support in `azureStorageProvider` (same-origin default).
- App settings: `AZURE_STORAGE_CONNECTION_STRING/ACCOUNT/CONTAINER`,
  `SCM_DO_BUILD_DURING_DEPLOYMENT=false`, startup `node dist/server.cjs`.
- Firebase Hosting redeployed (124 files, azure-mode build) + Firestore rules released.
- Pending: `FIREBASE_SERVICE_ACCOUNT_KEY` (user to paste) for token verification.

## P3 — Deferred / intentionally unchanged
- Firebase Auth/Firestore data untouched; `firebase.json` rewrites untouched.
- Firebase Storage bucket provisioning (free Spark tier) still available as alternative.
- Data migration: none required (source never provisioned).
- Hosting redeploy of new build: deferred pending explicit approval (behavior-identical default).
- Lifecycle/retention policies, CDN, Private Link: deferred (unneeded at this scale).
