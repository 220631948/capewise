/**
 * ============================================================
 * FILE: src/lib/storage/firebaseStorageProvider.ts
 * PURPOSE:
 *   Firebase Storage implementation of the StorageProvider contract.
 *   Preserves the exact historical upload behavior (users/{uid}/
 *   {namespace}/{timestamp}_{filename} via uploadBytes) so existing
 *   callers see no change when firebase is the active provider.
 *
 * RESPONSIBILITIES:
 *   - Upload files through the Firebase Storage client SDK
 *   - Resolve download URLs for paths and pass through http(s) URLs
 *   - Delete objects by storage path
 *
 * ARCHITECTURE ROLE:
 *   Default provider behind the useStorage hook; selected whenever
 *   VITE_STORAGE_PROVIDER is unset or anything other than 'azure'.
 *
 * KEY ELEMENTS:
 *   - firebaseStorageProvider: StorageProvider
 *
 * DEPENDENCIES:
 *   - firebase/storage (ref, uploadBytes, getDownloadURL, deleteObject)
 *   - @/lib/firebase (storage singleton)
 *   - @/types/storage (contract, path builder)
 *
 * DATA FLOW:
 *   Input:
 *     uid, File, namespace string
 *   Output:
 *     StorageUploadResult with Firebase download URL and blob path
 *
 * CHANGE NOTES:
 *   - Upload path scheme is unchanged from legacy useStorage behavior
 *   - Absolute http(s) URLs pass through getDownloadUrl untouched
 *
 * AI AGENT NOTES:
 *   - Do not change the path scheme; Firestore records embed these paths
 *   - Firebase Auth state is managed by the SDK; no token plumbing needed
 * ============================================================
 */

import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage';
import { storage } from '@/lib/firebase';
import { buildUserBlobPath } from '@/types/storage';
import type { StorageProvider, StorageUploadResult } from '@/types/storage';

export const firebaseStorageProvider: StorageProvider = {
  id: 'firebase',

  async upload(uid: string, file: File, namespace: string): Promise<StorageUploadResult> {
    const blobPath = buildUserBlobPath(uid, namespace, file.name);
    const snapshot = await uploadBytes(ref(storage, blobPath), file);
    const url = await getDownloadURL(snapshot.ref);
    return { url, path: blobPath, provider: 'firebase' };
  },

  async getDownloadUrl(pathOrUrl: string): Promise<string | null> {
    if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
    return getDownloadURL(ref(storage, pathOrUrl));
  },

  async delete(pathOrUrl: string): Promise<void> {
    await deleteObject(ref(storage, pathOrUrl));
  },
};
