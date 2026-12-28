/**
 * ============================================================
 * FILE: src/hooks/useProjectEvidence.ts
 * PURPOSE:
 *   Manages tenant-scoped project evidence items (images, documents, videos)
 *   through the authenticated server API (`/api/project-evidence`), which
 *   enforces tenant isolation and attaches a server-computed SHA-256 content
 *   hash to every created record.
 *
 * RESPONSIBILITIES:
 *   - Fetch tenant-scoped evidence for a project via GET /api/project-evidence
 *   - Create evidence with server-computed SHA-256 hash via POST /api/project-evidence
 *   - Delete evidence via DELETE /api/project-evidence/:evidenceId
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
 *   - @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input:
 *     projectId, authenticated user
 *   Output:
 *     tenant-scoped evidence list with SHA-256 contentHash metadata
 *
 * AI AGENT NOTES:
 *   - item.url points to uploaded asset references (see useStorage).
 * ============================================================
 */
import { useState, useCallback, useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';

export interface ProjectEvidence {
  id: string;
  tenantId?: string;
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
  contentHash?: string;
  hashAlgorithm?: 'SHA-256';
  createdAt: unknown;
  updatedAt: unknown;
}

export type NewProjectEvidenceInput = Omit<
  ProjectEvidence,
  'id' | 'tenantId' | 'ownerUid' | 'contentHash' | 'hashAlgorithm' | 'createdAt' | 'updatedAt' | 'projectId'
>;

export function useProjectEvidence(projectId?: string) {
  const { user, claims } = useAuth();
  const tenantId = typeof claims?.tenantId === 'string' ? claims.tenantId : null;
  const [evidence, setEvidence] = useState<ProjectEvidence[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchEvidence = useCallback(async () => {
    if (!user || !projectId) {
      setEvidence([]);
      setIsLoading(false);
      setError(null);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const token = await user.getIdToken();
      const response = await fetch(
        `/api/project-evidence?projectId=${encodeURIComponent(projectId)}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );
      if (!response.ok) {
        let message = `Failed to load evidence (HTTP ${response.status}).`;
        try {
          const payload = (await response.json()) as { error?: string };
          if (payload?.error) message = payload.error;
        } catch {
          // Ignore non-JSON error bodies
        }
        throw new Error(message);
      }

      const payload = (await response.json()) as { evidence?: ProjectEvidence[] };
      setEvidence(Array.isArray(payload.evidence) ? payload.evidence : []);
    } catch (err: unknown) {
      console.error('Failed to fetch evidence:', err);
      setError(err instanceof Error ? err.message : 'Failed to load evidence.');
    } finally {
      setIsLoading(false);
    }
  }, [user, projectId]);

  useEffect(() => {
    void fetchEvidence();
  }, [fetchEvidence, tenantId]);

  const addEvidence = useCallback(
    async (data: NewProjectEvidenceInput): Promise<string> => {
      if (!user || !projectId) throw new Error('Missing context.');

      const token = await user.getIdToken();
      const response = await fetch('/api/project-evidence', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...data,
          projectId,
        }),
      });

      if (!response.ok) {
        let message = `Failed to save evidence (HTTP ${response.status}).`;
        try {
          const payload = (await response.json()) as { error?: string };
          if (payload?.error) message = payload.error;
        } catch {
          // Ignore non-JSON error bodies
        }
        throw new Error(message);
      }

      const payload = (await response.json()) as { id: string; evidence?: ProjectEvidence };
      await fetchEvidence();
      return payload.id;
    },
    [user, projectId, fetchEvidence],
  );

  const deleteEvidence = useCallback(
    async (id: string): Promise<void> => {
      if (!user) return;

      const token = await user.getIdToken();
      const response = await fetch(`/api/project-evidence/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (!response.ok) {
        let message = `Failed to delete evidence (HTTP ${response.status}).`;
        try {
          const payload = (await response.json()) as { error?: string };
          if (payload?.error) message = payload.error;
        } catch {
          // Ignore non-JSON error bodies
        }
        throw new Error(message);
      }

      await fetchEvidence();
    },
    [user, fetchEvidence],
  );

  return { evidence, isLoading, error, addEvidence, deleteEvidence, fetchEvidence };
}
