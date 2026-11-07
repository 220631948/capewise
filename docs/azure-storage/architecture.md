<!--
FILE: docs/azure-storage/architecture.md
PURPOSE: Documentation under azure-storage.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Azure Storage Architecture (CapeWise offload)

## Provider abstraction

```text
Application (6 call sites, unchanged)
    ↓  uploadImage(file, ns) / getFileUrl / deleteFile  (same signatures + additions)
useStorage (src/hooks/useStorage.ts)
    ↓  resolveStorageProviderId()  [VITE_STORAGE_PROVIDER, default 'firebase']
StorageProvider (src/types/storage.ts)
    ├── firebaseStorageProvider → firebase SDK (ref/uploadBytes/getDownloadURL)
    └── azureStorageProvider    → fetch-only SAS flow (no browser Azure SDK)
```

## Azure upload flow (browser → Blob, key never leaves server)

```text
Browser (Firebase-logged-in user)
  │ POST /api/storage/azure/sas {blobPath, contentType, op:'write'} + Bearer ID token
  ▼
Express (server.ts) — verifyIdToken → assert users/{uid}/** → generateBlobSASQueryParameters (cw, 15 min)
  │ {uploadUrl (SAS PUT), blobUrl (canonical), expiresOn}
  ▼
Browser PUT uploadUrl (Content-Type + x-ms-blob-type: BlockBlob) → 201
  │ store canonical blobUrl in Firestore metadata (same fields as today)
```

## Read / delete flow

- Read: `getFileUrl(path)` mints a 15-min read SAS on demand. Legacy Firebase
  `https://firebasestorage…` URLs pass through untouched (old attachments render).
- Delete: `DELETE /api/storage/azure/blob {blobPath}` (ID-token gated, same path
  confinement) → `deleteIfExists()`.

## Security decisions

- Private container; account-level public blob access disabled; HTTPS-only; TLS 1.2.
- Short-lived SAS (15 min, ±5 min clock skew); write permission `cw`, read `r`.
- Path confinement `users/{uid}/**` enforced in BOTH client (`buildUserBlobPath`)
  and server (`assertUserBlobPath`); `..`, backslashes, absolute paths rejected.
- Rate-limited (200/15 min/IP, same shape as existing limiters).
- Server returns 503 + setup guide when unconfigured (matches repo trust pattern).
- Secrets: connection string in server env only; `.env.example` holds placeholders.

## Conventions

- Paths: `users/{uid}/{namespace}/{timestamp}_{sanitizedName}` (unchanged scheme).
- Namespaces in use: `drawings`, `annotations`, `projects/{id}/evidence`, `avatars/`.
- Cap: 100 MB per file (mirrors Spark free-tier limits; enforced in hook).
- MIME: passed through from `File.type` to blob `Content-Type`.
