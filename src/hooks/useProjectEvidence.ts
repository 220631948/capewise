/**
 * ============================================================
 * FILE: src/hooks/useProjectEvidence.ts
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
 * FILE: src/hooks/useProjectEvidence.ts
 * PURPOSE:
 *   Manages project evidence items (images, documents, videos) persisted in
 *   the Firestore `project_evidence` collection, scoped to a project and owner.
 *   Provides fetch, add, and delete operations with an index-fallback query.
 *
 * RESPONSIBILITIES:
 *   - Fetch evidence for a project, ordered by createdAt
 *   - Add new evidence with Firestore timestamps
 *   - Delete evidence
 *   - Fall back to un-ordered queries when composite indexes are missing
 *
 * ARCHITECTURE ROLE:
 *   Evidence library data-access hook for project documentation views.
 *
 * KEY ELEMENTS:
 *   - ProjectEvidence interface
 *   - useProjectEvidence(projectId?)
 *   - fetchEvidence / addEvidence / deleteEvidence
 *
 * DEPENDENCIES:
 *   - firebase/firestore
 *   - @/lib/safeFirestore (setDoc, getDocs)
 *   - @/lib/firebase (db), @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input:
 *     projectId, authenticated user
 *   Output:
 *     evidence list; writes to the `project_evidence` collection
 *
 * CHANGE NOTES:
 *   - On index errors, retries without orderBy and sorts client-side
 *   - Each evidence item may carry a { lat, lng } location
 *
 * AI AGENT NOTES:
 *   - item.url points to uploaded asset references (see useStorage).
 * ============================================================
 */
import { useState, useCallback, useEffect } from 'react';
import { collection, query, where, orderBy, doc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { setDoc, getDocs } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';

export interface ProjectEvidence {
  id: string;
  projectId: string;
  ownerUid: string;
  type: 'image' | 'document' | 'video';
  url: string;
  thumbnailUrl?: string;
  caption: string;
  location?: {
    lat: number;
    lng: number;
  };
  createdAt: any;
  updatedAt: any;
}

export function useProjectEvidence(projectId?: string) {
  const { user } = useAuth();
  const [evidence, setEvidence] = useState<ProjectEvidence[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchEvidence = useCallback(async () => {
    if (!user || !projectId) return;
    setIsLoading(true);
    setError(null);
    try {
      const q = query(
        collection(db, 'project_evidence'),
        where('projectId', '==', projectId),
        where('ownerUid', '==', user.uid),
        orderBy('createdAt', 'desc')
      );
      const snap = await getDocs(q);
      setEvidence(snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as ProjectEvidence)));
    } catch (err: any) {
      console.error('Failed to fetch evidence:', err);
      // Fallback for missing index
      if (err.message.includes('index')) {
        const q2 = query(
          collection(db, 'project_evidence'),
          where('projectId', '==', projectId),
          where('ownerUid', '==', user.uid)
        );
        const snap = await getDocs(q2);
        const data = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as ProjectEvidence));
        data.sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
        setEvidence(data);
      } else {
        setError(err.message || 'Failed to load evidence.');
      }
    } finally {
      setIsLoading(false);
    }
  }, [user, projectId]);

  useEffect(() => {
    fetchEvidence();
  }, [fetchEvidence]);

  const addEvidence = async (data: Omit<ProjectEvidence, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt' | 'projectId'>) => {
    if (!user || !projectId) throw new Error("Missing context.");
    const id = crypto.randomUUID();
    const newEvidence: ProjectEvidence = {
      ...data,
      id,
      projectId,
      ownerUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    
    await setDoc(doc(db, 'project_evidence', id), newEvidence);
    await fetchEvidence();
    return id;
  };

  const deleteEvidence = async (id: string) => {
    if (!user) return;
    await deleteDoc(doc(db, 'project_evidence', id));
    await fetchEvidence();
  };

  return { evidence, isLoading, error, addEvidence, deleteEvidence, fetchEvidence };
}
