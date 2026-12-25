/**
 * ============================================================
 * FILE: src/hooks/useStorage.ts
 * PURPOSE:
 *   Provides file/image upload helpers behind a provider-agnostic
 *   storage abstraction. Uploads assets to a user-scoped path and
 *   returns an access URL, with uploading/error state for the UI.
 *   Firebase Storage is the default provider; Azure Blob Storage is
 *   opt-in via VITE_STORAGE_PROVIDER=azure with automatic Firebase
 *   fallback if an Azure upload fails.
 *
 * RESPONSIBILITIES:
 *   - Upload files under users/{uid}/{namespace}/ via active provider
 *   - Return the resulting access URL (or null on failure/unauth)
 *   - Resolve view-time URLs and delete blobs (provider-routed)
 *   - Track isUploading, uploadError, and fallbackUsed state
 *
 * ARCHITECTURE ROLE:
 *   Reusable storage-access hook feeding upload workflows (attachments,
 *   evidence, images). Single choke point: all six consumer call sites
 *   flow through uploadImage, so provider switches need no UI changes.
 *
 * KEY ELEMENTS:
 *   - useStorage()
 *   - uploadImage(file, path) -> Promise<string | null> (unchanged API)
 *   - getFileUrl(pathOrUrl), deleteFile(pathOrUrl) (additive)
 *   - activeProvider, fallbackUsed (additive state)
 *
 * DEPENDENCIES:
 *   - @/types/storage (resolveStorageProviderId, MAX_UPLOAD_BYTES)
 *   - @/lib/storage/firebaseStorageProvider, azureStorageProvider
 *   - @/contexts/AuthContext (user, ID tokens for Azure SAS flow)
 *
 * DATA FLOW:
 *   Input:
 *     file (File), storage path namespace
 *   Output:
 *     access URL string (or null on failure/unauth)
 *
 * CHANGE NOTES:
 *   - Filenames are prefixed with a timestamp to prevent collisions
 *   - Requires an authenticated user
 *   - 100MB guard mirrors free-tier object limits (both providers)
 *   - Azure failures fall back to Firebase once; fallbackUsed flags it
 *   - Legacy Firebase URLs keep resolving after a provider switch
 *
 * AI AGENT NOTES:
 *   - Returns null (not throw) on upload failure; check uploadError.
 *   - Keep uploadImage signature stable; consumers depend on it.
 *   - Do not default activeProvider to azure; env flag owns the switch.
 * ============================================================
 */
import { useState } from 'react';
import { resolveStorageProviderId, MAX_UPLOAD_BYTES } from '@/types/storage';
import type { StorageProviderId } from '@/types/storage';
import { firebaseStorageProvider } from '@/lib/storage/firebaseStorageProvider';
import { azureStorageProvider } from '@/lib/storage/azureStorageProvider';
import { useAuth } from '@/contexts/AuthContext';
import { getCachedIdToken } from '@/utils/apiConfig';

const providerFor = (id: StorageProviderId) =>
  id === 'azure' ? azureStorageProvider : firebaseStorageProvider;

export const useStorage = () => {
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [fallbackUsed, setFallbackUsed] = useState(false);
  const { user } = useAuth();
  const activeProvider: StorageProviderId = resolveStorageProviderId();

  const getIdToken = async (): Promise<string> => {
    if (!user) throw new Error('Must be logged in to upload assets.');
    const token = await getCachedIdToken();
    if (!token) throw new Error('Must be logged in to upload assets.');
    return token;
  };

  const uploadImage = async (file: File, path: string): Promise<string | null> => {
    if (!user) {
      setUploadError('Must be logged in to upload assets.');
      return null;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadError('File exceeds the 100MB upload limit.');
      return null;
    }

    setIsUploading(true);
    setUploadError(null);
    setFallbackUsed(false);

    const primary = providerFor(activeProvider);
    try {
      const result = await primary.upload(user.uid, file, path, { getIdToken });
      return result.url;
    } catch (primaryError: unknown) {
      if (activeProvider === 'azure') {
        try {
          const fallback = await firebaseStorageProvider.upload(user.uid, file, path);
          setFallbackUsed(true);
          return fallback.url;
        } catch {
          // Fall through to report the primary (Azure) error below.
        }
      }
      const message = primaryError instanceof Error ? primaryError.message : 'Failed to upload image.';
      console.error('Upload failed:', primaryError);
      setUploadError(message);
      return null;
    } finally {
      setIsUploading(false);
    }
  };

  const getFileUrl = async (pathOrUrl: string): Promise<string | null> => {
    try {
      return await providerFor(activeProvider).getDownloadUrl(pathOrUrl, { getIdToken });
    } catch (error) {
      console.error('Resolve file URL failed:', error);
      return null;
    }
  };

  const deleteFile = async (pathOrUrl: string): Promise<boolean> => {
    try {
      await providerFor(activeProvider).delete(pathOrUrl, { getIdToken });
      return true;
    } catch (error) {
      console.error('Delete file failed:', error);
      return false;
    }
  };

  return {
    uploadImage,
    getFileUrl,
    deleteFile,
    isUploading,
    uploadError,
    fallbackUsed,
    activeProvider,
  };
};
