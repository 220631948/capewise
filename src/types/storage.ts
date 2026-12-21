/**
 * ============================================================
 * FILE: src/types/storage.ts
 * PURPOSE:
 *   Canonical storage-layer contracts for CapeWise. Defines a
 *   provider-agnostic StorageProvider interface so application code
 *   uploads, resolves URLs for, and deletes objects without coupling
 *   to Firebase Storage or Azure Blob Storage SDKs directly.
 *
 * RESPONSIBILITIES:
 *   - Declare StorageProviderId, StorageUploadResult, StorageProvider
 *   - Resolve the active provider from VITE_STORAGE_PROVIDER
 *   - Provide shared user-scoped blob-path builders and sanitisation
 *
 * ARCHITECTURE ROLE:
 *   Types-only module consumed by storage providers in
 *   src/lib/storage/ and by the useStorage hook. No SDK imports.
 *
 * KEY ELEMENTS:
 *   - StorageProviderId, StorageUploadResult, StorageSasResponse
 *   - StorageProvider (upload / getDownloadUrl / delete)
 *   - resolveStorageProviderId, buildUserBlobPath, sanitizeFileName
 *   - MAX_UPLOAD_BYTES, AZURE_USER_PATH_PREFIX
 *
 * DEPENDENCIES:
 *   - None (pure types plus tiny pure helpers; import.meta.env only)
 *
 * DATA FLOW:
 *   Input:
 *     provider id strings, uid / namespace / file names
 *   Output:
 *     typed results and deterministic users/{uid}/** blob paths
 *
 * CHANGE NOTES:
 *   - Default provider is always 'firebase'; azure is opt-in via env
 *   - Blob paths stay confined to users/{uid}/** to mirror Storage rules
 *   - 100MB cap mirrors Firebase Spark free-tier object limits
 *
 * AI AGENT NOTES:
 *   - Never put secrets in this file; selection is a plain string
 *   - Keep firebase as the default; do not flip the default to azure
 * ============================================================
 */

export type StorageProviderId = 'firebase' | 'azure';

export interface StorageUploadResult {
  url: string;
  path: string;
  provider: StorageProviderId;
}

export interface StorageSasResponse {
  uploadUrl?: string;
  blobUrl: string;
  blobPath: string;
  expiresOn: string;
}

export interface IdTokenSupplier {
  getIdToken?: () => Promise<string>;
}

export interface StorageProvider {
  readonly id: StorageProviderId;
  upload(
    uid: string,
    file: File,
    namespace: string,
    opts?: IdTokenSupplier
  ): Promise<StorageUploadResult>;
  getDownloadUrl(pathOrUrl: string, opts?: IdTokenSupplier): Promise<string | null>;
  delete(pathOrUrl: string, opts?: IdTokenSupplier): Promise<void>;
}

export const AZURE_USER_PATH_PREFIX = 'users/';

/** 100MB: matches Firebase Spark free-tier object limits; enforced in useStorage. */
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

export function sanitizeFileName(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 180);
  return clean || 'file';
}

export function buildUserBlobPath(uid: string, namespace: string, fileName: string): string {
  const safeNs = namespace.replace(/^\/+|\/+$/g, '').replace(/\.\./g, '_') || 'uploads';
  return `users/${uid}/${safeNs}/${Date.now()}_${sanitizeFileName(fileName)}`;
}

export function resolveStorageProviderId(): StorageProviderId {
  const raw = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_STORAGE_PROVIDER;
  return raw === 'azure' ? 'azure' : 'firebase';
}
