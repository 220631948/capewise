/**
 * ============================================================
 * FILE: src/hooks/useStorage.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's hooks layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/hooks/useStorage.ts
 * PURPOSE:
 *   Provides a file/image upload helper backed by Firebase Storage.
 *   Uploads assets to a user-scoped path and returns a public download URL,
 *   with uploading/error state for the UI.
 *
 * RESPONSIBILITIES:
 *   - Upload files to storage under users/{uid}/{path}
 *   - Return the resulting download URL
 *   - Track isUploading and uploadError state
 *
 * ARCHITECTURE ROLE:
 *   Reusable storage-access hook feeding upload workflows (attachments,
 *   evidence, images).
 *
 * KEY ELEMENTS:
 *   - useStorage()
 *   - uploadImage(file, path) -> Promise<string | null>
 *
 * DEPENDENCIES:
 *   - firebase/storage (ref, uploadBytes, getDownloadURL)
 *   - @/lib/firebase (storage)
 *   - @/contexts/AuthContext (user)
 *
 * DATA FLOW:
 *   Input:
 *     file (File), storage path namespace
 *   Output:
 *     download URL string (or null on failure/unauth)
 *
 * CHANGE NOTES:
 *   - Filenames are prefixed with a timestamp to prevent collisions
 *   - Requires an authenticated user
 *
 * AI AGENT NOTES:
 *   - Returns null (not throw) on upload failure; check uploadError.
 * ============================================================
 */
import { useState } from 'react';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { storage } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';

export const useStorage = () => {
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const { user } = useAuth();

  const uploadImage = async (file: File, path: string): Promise<string | null> => {
    if (!user) {
      setUploadError('Must be logged in to upload assets.');
      return null;
    }

    setIsUploading(true);
    setUploadError(null);

    try {
      // Create a unique path with timestamp to prevent collisions
      const timestamp = Date.now();
      const storagePath = `users/${user.uid}/${path}/${timestamp}_${file.name}`;
      const storageRef = ref(storage, storagePath);

      const snapshot = await uploadBytes(storageRef, file);
      const downloadURL = await getDownloadURL(snapshot.ref);
      
      return downloadURL;
    } catch (error: any) {
      console.error('Upload failed:', error);
      setUploadError(error.message || 'Failed to upload image.');
      return null;
    } finally {
      setIsUploading(false);
    }
  };

  return {
    uploadImage,
    isUploading,
    uploadError
  };
};
