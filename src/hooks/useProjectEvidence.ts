/**
 * ============================================================
 * FILE: src/hooks/useProjectEvidence.ts
 * PURPOSE:
 *   Manages project evidence items (images, documents, videos) persisted in
 *   the Firestore `project_evidence` collection, scoped to a tenant, project,
 *   and owner. Provides fetch, add (with Web Crypto SHA-256 integrity hash),
 *   and delete operations with an index-fallback query.
 *
 * RESPONSIBILITIES:
 *   - Fetch tenant-scoped evidence for a project, ordered by createdAt
 *   - Add new evidence with tenantId, SHA-256 content hash, and Firestore timestamps
 *   - Delete evidence
 *   - Fall back to un-ordered queries when composite indexes are missing
 *
 * ARCHITECTURE ROLE:
 *   Evidence library data-access hook for project documentation views.
 *
 * KEY ELEMENTS:
 *   - ProjectEvidence interface
 *   - computeEvidenceSha256 helper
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
 *     projectId, authenticated user (uid, tenantId)
 *   Output:
 *     evidence list; writes tenant-scoped records with sha256Hash to `project_evidence`
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added tenantId query filtering and persistence, plus Web Crypto
 *     SHA-256 content hashing (`sha256Hash`) on new evidence items.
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
import { compareByCreatedAtDesc } from '@/lib/firestoreUtils';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';

export interface ProjectEvidence {
  id: string;
  projectId: string;
  ownerUid: string;
  tenantId?: string;
  sha256Hash?: string;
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

export interface EvidenceHashInput {
  projectId: string;
  tenantId: string;
  type: ProjectEvidence['type'];
  url: string;
  caption: string;
  thumbnailUrl?: string;
  location?: {
    lat: number;
    lng: number;
  };
}

/**
 * Computes a deterministic lowercase hex SHA-256 digest over canonical evidence
 * metadata using the Web Crypto API (`crypto.subtle.digest`).
 */
export async function computeEvidenceSha256(input: EvidenceHashInput): Promise<string> {
  const canonicalPayload = JSON.stringify({
    caption: input.caption,
    location: input.location
      ? { lat: input.location.lat, lng: input.location.lng }
      : null,
    projectId: input.projectId,
    tenantId: input.tenantId,
    thumbnailUrl: input.thumbnailUrl ?? null,
    type: input.type,
    url: input.url,
  });
  const encoded = new TextEncoder().encode(canonicalPayload);
  const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function useProjectEvidence(projectId?: string) {
  const { user } = useAuth();
  const [evidence, setEvidence] = useState<ProjectEvidence[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tenantId = user ? user.tenantId || user.uid : null;

  const fetchEvidence = useCallback(async () => {
    if (!user || !tenantId || !projectId) {
      setEvidence([]);
      setIsLoading(false);
      setError(null);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const q = query(
        collection(db, 'project_evidence'),
        where('tenantId', '==', tenantId),
        where('projectId', '==', projectId),
        where('ownerUid', '==', user.uid),
        orderBy('createdAt', 'desc')
      );
      const snap = await getDocs(q);
      setEvidence(snap.docs.map(d => ({ id: d.id, ...d.data() } as ProjectEvidence)));
    } catch (err: unknown) {
      console.error('Failed to fetch evidence:', err);
      const errMessage = err instanceof Error ? err.message : '';
      // Fallback for missing index
      if (errMessage.includes('index')) {
        const q2 = query(
          collection(db, 'project_evidence'),
          where('tenantId', '==', tenantId),
          where('projectId', '==', projectId),
          where('ownerUid', '==', user.uid)
        );
        const snap = await getDocs(q2);
        const data = snap.docs.map(d => ({ id: d.id, ...d.data() } as ProjectEvidence));
        data.sort(compareByCreatedAtDesc);
        setEvidence(data);
      } else {
        setError(errMessage || 'Failed to load evidence.');
      }
    } finally {
      setIsLoading(false);
    }
  }, [user, tenantId, projectId]);

  useEffect(() => {
    fetchEvidence();
  }, [fetchEvidence]);

  const addEvidence = async (
    data: Omit<ProjectEvidence, 'id' | 'ownerUid' | 'tenantId' | 'sha256Hash' | 'createdAt' | 'updatedAt' | 'projectId'>
  ) => {
    if (!user || !tenantId || !projectId) throw new Error('Missing context.');
    const id = crypto.randomUUID();
    const sha256Hash = await computeEvidenceSha256({
      projectId,
      tenantId,
      type: data.type,
      url: data.url,
      caption: data.caption,
      thumbnailUrl: data.thumbnailUrl,
      location: data.location,
    });
    const newEvidence: ProjectEvidence = {
      ...data,
      id,
      projectId,
      ownerUid: user.uid,
      tenantId,
      sha256Hash,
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
