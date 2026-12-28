/**
 * ============================================================
 * FILE: src/lib/storage/azureStorageProvider.ts
 * PURPOSE:
 *   Azure Blob Storage implementation of the StorageProvider contract.
 *   Uploads browser files directly to the private app-uploads container
 *   using short-lived server-minted SAS URLs, so the storage account
 *   key never reaches the client. Firebase Auth remains the gatekeeper:
 *   every SAS mint/delete goes through /api/storage/azure/* with a
 *   verified Firebase ID token.
 *
 * RESPONSIBILITIES:
 *   - Request write SAS URLs and PUT file bytes straight to Azure Blob
 *   - Request read SAS URLs for private blobs on demand
 *   - Delete blobs via the authenticated backend endpoint
 *   - Derive container-relative blob paths from stored URLs
 *
 * ARCHITECTURE ROLE:
 *   Opt-in provider behind the useStorage hook; active only when
 *   VITE_STORAGE_PROVIDER=azure. Uses fetch only (no Azure client SDK
 *   in the browser bundle).
 *
 * KEY ELEMENTS:
 *   - azureStorageProvider: StorageProvider
 *   - toBlobPath (URL-to-path derivation for stored references)
 *
 * DEPENDENCIES:
 *   - @/types/storage (contract, path builder, SAS response type)
 *   - @/lib/firebase (auth, lazily imported for ID tokens only)
 *   - Server: POST /api/storage/azure/sas, DELETE /api/storage/azure/blob
 *   - Env (public, non-secret): VITE_AZURE_STORAGE_CONTAINER,
 *     VITE_API_BASE_URL (absolute backend base for cross-origin Hosting setup)
 *
 * DATA FLOW:
 *   Input:
 *     uid, File, namespace; Firebase ID token from AuthContext user
 *   Output:
 *     StorageUploadResult with canonical blob URL and blob path
 *
 * CHANGE NOTES:
 *   - Container blobs are private; stored canonical URLs need a SAS
 *     to render, resolved via getDownloadUrl at view time
 *   - Legacy Firebase http(s) URLs pass through untouched (migration
 *     Stage A/B compatibility: old attachments keep rendering)
 *
 * AI AGENT NOTES:
 *   - Never accept a storage key/connection string here; SAS only
 *   - Blob paths must stay under users/{uid}/ (server enforces too)
 *   - Do not import @azure/storage-blob in this browser module
 * ============================================================
 */

import { buildUserBlobPath } from '@/types/storage';
import type { IdTokenSupplier, StorageProvider, StorageSasResponse, StorageUploadResult } from '@/types/storage';
import { isAzureBlobStorageUrl } from '@/utils/urlValidation';

function clientEnv(): Record<string, string | undefined> {
  return (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
}

function azureContainer(): string {
  return clientEnv().VITE_AZURE_STORAGE_CONTAINER || 'app-uploads';
}

/**
 * Absolute backend base (e.g. https://<app>.azurewebsites.net) when the SPA
 * is hosted on Firebase Hosting and the Express API runs on App Service.
 * Empty = same-origin (local dev / backend-served SPA).
 */
function apiBase(): string {
  return (clientEnv().VITE_API_BASE_URL || '').replace(/\/+$/, '');
}

async function defaultGetIdToken(): Promise<string> {
  const { auth } = await import('@/lib/firebase');
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Must be logged in to upload assets.');
  return token;
}

function supplierOf(opts?: IdTokenSupplier): () => Promise<string> {
  return opts?.getIdToken ?? defaultGetIdToken;
}

async function requestSas(
  blobPath: string,
  operation: 'write' | 'read',
  getIdToken: () => Promise<string>,
  contentType?: string,
): Promise<StorageSasResponse> {
  const res = await fetch(`${apiBase()}/api/storage/azure/sas`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${await getIdToken()}`,
    },
    body: JSON.stringify({ blobPath, operation, contentType }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Azure SAS request failed (${res.status}).`);
  }
  return (await res.json()) as StorageSasResponse;
}

/**
 * Derive a container-relative blob path from either a raw path or a
 * previously stored blob URL (canonical or SAS-signed).
 */
export function toBlobPath(pathOrUrl: string, container = azureContainer()): string {
  if (!/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl.split('?')[0];
  let pathname: string;
  try {
    pathname = new URL(pathOrUrl).pathname;
  } catch {
    throw new Error('Cannot derive Azure blob path from URL.');
  }
  const marker = `/${container}/`;
  const i = pathname.indexOf(marker);
  if (i >= 0) {
    try {
      return decodeURIComponent(pathname.slice(i + marker.length));
    } catch {
      throw new Error('Cannot derive Azure blob path from URL.');
    }
  }
  const u = pathname.indexOf('/users/');
  if (u >= 0) {
    try {
      return decodeURIComponent(pathname.slice(u + 1));
    } catch {
      throw new Error('Cannot derive Azure blob path from URL.');
    }
  }
  throw new Error('Cannot derive Azure blob path from URL.');
}

export const azureStorageProvider: StorageProvider = {
  id: 'azure',

  async upload(uid: string, file: File, namespace: string, opts?: IdTokenSupplier): Promise<StorageUploadResult> {
    const getIdToken = supplierOf(opts);
    const blobPath = buildUserBlobPath(uid, namespace, file.name);
    const contentType = file.type || 'application/octet-stream';
    const sas = await requestSas(blobPath, 'write', getIdToken, contentType);
    if (!sas.uploadUrl) throw new Error('Azure upload URL unavailable.');
    const put = await fetch(sas.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': contentType, 'x-ms-blob-type': 'BlockBlob' },
      body: file,
    });
    if (!put.ok) throw new Error(`Azure blob upload failed (${put.status}).`);
    return { url: sas.blobUrl, path: sas.blobPath, provider: 'azure' };
  },

  async getDownloadUrl(pathOrUrl: string, opts?: IdTokenSupplier): Promise<string | null> {
    if (/^https?:\/\//i.test(pathOrUrl) && !isAzureBlobStorageUrl(pathOrUrl)) {
      return pathOrUrl;
    }
    const getIdToken = supplierOf(opts);
    const blobPath = toBlobPath(pathOrUrl);
    const sas = await requestSas(blobPath, 'read', getIdToken);
    return sas.blobUrl;
  },

  async delete(pathOrUrl: string, opts?: IdTokenSupplier): Promise<void> {
    const getIdToken = supplierOf(opts);
    const blobPath = toBlobPath(pathOrUrl);
    const res = await fetch(`${apiBase()}/api/storage/azure/blob`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${await getIdToken()}`,
      },
      body: JSON.stringify({ blobPath }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error || `Azure blob delete failed (${res.status}).`);
    }
  },
};
