/**
 * ============================================================
 * FILE: src/hooks/usePlanningWorkspace.ts
 * PURPOSE:
 *   Unified data-fetching and mutation hook for /app/planning.
 *   Replaces the multi-step client-side studio waterfall with a single
 *   abortable GET /api/planning/workspace request synchronized with
 *   URL query parameters (?suburb= and ?erf=) and backed by authenticated
 *   server-side mutations for civic pins, upvotes, change verifications,
 *   and advisory planning reports.
 *
 * RESPONSIBILITIES:
 *   - Synchronize selected suburb and optional erfId with URL search params
 *   - Fetch GET /api/planning/workspace with Bearer auth and AbortController
 *   - Provide a real retry() trigger that preserves current suburb and erfId
 *   - Execute authenticated mutations against POST /api/planning/community,
 *     POST /api/planning/community/:id/upvote,
 *     PATCH /api/planning/change-observations/:id, and
 *     POST /api/planning/workspace/report
 *
 * ARCHITECTURE ROLE:
 *   Primary state and transport hook consumed by src/pages/app/PlanningPage.tsx.
 *
 * KEY ELEMENTS:
 *   - usePlanningWorkspace(options)
 *   - UsePlanningWorkspaceOptions, UsePlanningWorkspaceResult
 *   - CommunityPinDraft
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect, useCallback, useRef)
 *   - react-router (useSearchParams)
 *   - @/lib/firebase (auth)
 *   - @/types/planning (PlanningWorkspaceResponse, AutomatedPlanningReport, ...)
 *
 * DATA FLOW:
 *   Input: URL query params (?suburb=, ?erf=), optional initialErfId/initialSuburb, infraUnits
 *   Output: workspace payload, loading/error states, retry(), suburb/erf setters, mutation handlers
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation replacing PlanningPage multi-step useEffect waterfall.
 *
 * AI AGENT NOTES:
 *   - Always cancel stale requests via AbortController when suburb, erfId, or
 *     infraUnits changes or on unmount.
 *   - Never fabricate Retreat/Cafda fallback data when the API fails.
 * ============================================================
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router';
import { auth } from '@/lib/firebase';
import type {
  AutomatedPlanningReport,
  CivicFeedbackCategory,
  ParticipatorySubmission,
  PlanningInfrastructureScenarioResponse,
  PlanningWorkspaceResponse,
  UrbanChangeObservation,
  VerificationStatus,
} from '@/types/planning';

const DEFAULT_SUBURB = 'Cape Town';

export interface CommunityPinDraft {
  category: CivicFeedbackCategory;
  title: string;
  description: string;
  geometryType?: 'Point' | 'LineString' | 'Polygon';
  coordinates: [number, number];
  suburb?: string;
}

export interface UsePlanningWorkspaceOptions {
  initialSuburb?: string;
  initialErfId?: string | null;
  infraUnits?: number;
  getIdToken?: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
}

export interface UsePlanningWorkspaceResult {
  workspace: PlanningWorkspaceResponse | null;
  isLoading: boolean;
  error: string | null;
  suburb: string;
  erfId: string | null;
  setSuburb: (nextSuburb: string) => void;
  setErfId: (nextErfId: string | null, nextSuburb?: string) => void;
  retry: () => void;
  submitCommunityPin: (draft: CommunityPinDraft) => Promise<ParticipatorySubmission>;
  upvoteCommunityPin: (id: string) => Promise<number>;
  verifyChangeObservation: (
    id: string,
    verificationStatus: VerificationStatus,
    notes?: string,
  ) => Promise<UrbanChangeObservation>;
  generateReport: (
    reportType: AutomatedPlanningReport['reportType'],
    signal?: AbortSignal,
  ) => Promise<AutomatedPlanningReport>;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return (
    name === 'AbortError' ||
    (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError')
  );
}

async function defaultGetIdToken(): Promise<string | null> {
  try {
    const currentUser = auth?.currentUser;
    if (!currentUser || typeof currentUser.getIdToken !== 'function') return null;
    return await currentUser.getIdToken();
  } catch {
    return null;
  }
}

export function usePlanningWorkspace(
  options: UsePlanningWorkspaceOptions = {},
): UsePlanningWorkspaceResult {
  const {
    initialSuburb,
    initialErfId,
    infraUnits = 120,
    getIdToken = defaultGetIdToken,
    fetchImpl = fetch,
  } = options;

  const [searchParams, setSearchParams] = useSearchParams();
  const urlSuburb = searchParams.get('suburb')?.trim() || '';
  const urlErfId = searchParams.get('erf')?.trim() || null;

  const suburb = urlSuburb || initialSuburb?.trim() || DEFAULT_SUBURB;
  const erfId = urlErfId || initialErfId?.trim() || null;

  const [workspace, setWorkspace] = useState<PlanningWorkspaceResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const normalizedInfraUnits =
    Number.isFinite(infraUnits) && infraUnits > 0 ? Math.round(infraUnits) : 120;

  const getIdTokenRef = useRef(getIdToken);
  getIdTokenRef.current = getIdToken;
  const fetchImplRef = useRef(fetchImpl);
  fetchImplRef.current = fetchImpl;
  const suburbRef = useRef(suburb);
  suburbRef.current = suburb;
  const infraUnitsRef = useRef(normalizedInfraUnits);
  infraUnitsRef.current = normalizedInfraUnits;
  const lastLoadedInfraUnitsRef = useRef(normalizedInfraUnits);

  const buildAuthHeaders = useCallback(async (includeJson = false): Promise<Record<string, string>> => {
    const token = await getIdTokenRef.current();
    const headers: Record<string, string> = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (includeJson) {
      headers['Content-Type'] = 'application/json';
    }
    return headers;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const initialUnits = infraUnitsRef.current;
    lastLoadedInfraUnitsRef.current = initialUnits;

    const loadWorkspace = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (suburb) params.set('suburb', suburb);
        if (erfId) params.set('erfId', erfId);
        if (initialUnits > 0) {
          params.set('infraUnits', String(initialUnits));
        }

        const headers = await buildAuthHeaders(false);
        if (controller.signal.aborted) return;

        const response = await fetchImplRef.current(
          `/api/planning/workspace?${params.toString()}`,
          {
            method: 'GET',
            headers,
            signal: controller.signal,
          },
        );

        if (!response.ok) {
          let message = `Planning workspace request failed (HTTP ${response.status}).`;
          try {
            const errJson = (await response.json()) as { error?: string };
            if (typeof errJson?.error === 'string' && errJson.error.trim()) {
              message = errJson.error;
            }
          } catch {
            // Keep default message when response body is not JSON.
          }
          throw new Error(message);
        }

        const data = (await response.json()) as PlanningWorkspaceResponse;
        if (controller.signal.aborted) return;
        setWorkspace(data);
      } catch (err: unknown) {
        if (isAbortError(err) || controller.signal.aborted) return;
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to load planning workspace.';
        setError(message);
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    };

    void loadWorkspace();

    return () => {
      controller.abort();
    };
  }, [suburb, erfId, reloadNonce, buildAuthHeaders]);

  useEffect(() => {
    if (lastLoadedInfraUnitsRef.current === normalizedInfraUnits) {
      return;
    }
    lastLoadedInfraUnitsRef.current = normalizedInfraUnits;

    const controller = new AbortController();

    const loadInfrastructureScenario = async () => {
      try {
        const params = new URLSearchParams();
        if (suburbRef.current) params.set('suburb', suburbRef.current);
        params.set('infraUnits', String(normalizedInfraUnits));

        const headers = await buildAuthHeaders(false);
        if (controller.signal.aborted) return;

        const response = await fetchImplRef.current(
          `/api/planning/infrastructure-scenario?${params.toString()}`,
          {
            method: 'GET',
            headers,
            signal: controller.signal,
          },
        );

        if (!response.ok) {
          let message = `Infrastructure scenario request failed (HTTP ${response.status}).`;
          try {
            const errJson = (await response.json()) as { error?: string };
            if (typeof errJson?.error === 'string' && errJson.error.trim()) {
              message = errJson.error;
            }
          } catch {
            // Keep default message when response body is not JSON.
          }
          throw new Error(message);
        }

        const data = (await response.json()) as PlanningInfrastructureScenarioResponse;
        if (controller.signal.aborted) return;
        setWorkspace((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            studios: {
              ...prev.studios,
              infrastructure: {
                result: data.result,
                provenance: data.provenance,
              },
            },
          };
        });
      } catch (err: unknown) {
        if (isAbortError(err) || controller.signal.aborted) return;
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to recalculate infrastructure scenario.';
        setError(message);
      }
    };

    void loadInfrastructureScenario();

    return () => {
      controller.abort();
    };
  }, [normalizedInfraUnits, buildAuthHeaders]);

  const setSuburb = useCallback(
    (nextSuburb: string) => {
      const cleaned = nextSuburb.trim();
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (cleaned) {
            next.set('suburb', cleaned);
          } else {
            next.delete('suburb');
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const setErfId = useCallback(
    (nextErfId: string | null, nextSuburb?: string) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (nextErfId && nextErfId.trim()) {
            next.set('erf', nextErfId.trim());
          } else {
            next.delete('erf');
          }
          if (nextSuburb && nextSuburb.trim()) {
            next.set('suburb', nextSuburb.trim());
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const retry = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  const submitCommunityPin = useCallback(
    async (draft: CommunityPinDraft): Promise<ParticipatorySubmission> => {
      const headers = await buildAuthHeaders(true);
      const response = await fetchImplRef.current('/api/planning/community', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          category: draft.category,
          title: draft.title,
          description: draft.description,
          geometryType: draft.geometryType ?? 'Point',
          coordinates: draft.coordinates,
          suburb: draft.suburb || suburb,
        }),
      });
      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Failed to submit civic pin (HTTP ${response.status}).`);
      }
      const data = (await response.json()) as { submission: ParticipatorySubmission };
      const created = data.submission;
      setWorkspace((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          studios: {
            ...prev.studios,
            community: {
              submissions: [created, ...prev.studios.community.submissions],
              provenance: {
                ...prev.studios.community.provenance,
                availability: 'live',
              },
            },
          },
        };
      });
      return created;
    },
    [buildAuthHeaders, suburb],
  );

  const upvoteCommunityPin = useCallback(
    async (id: string): Promise<number> => {
      const headers = await buildAuthHeaders(false);
      const response = await fetchImplRef.current(
        `/api/planning/community/${encodeURIComponent(id)}/upvote`,
        {
          method: 'POST',
          headers,
        },
      );
      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Failed to upvote submission (HTTP ${response.status}).`);
      }
      const data = (await response.json()) as { upvotes: number };
      setWorkspace((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          studios: {
            ...prev.studios,
            community: {
              ...prev.studios.community,
              submissions: prev.studios.community.submissions.map((item) =>
                item.id === id ? { ...item, upvotes: data.upvotes } : item,
              ),
            },
          },
        };
      });
      return data.upvotes;
    },
    [buildAuthHeaders],
  );

  const verifyChangeObservation = useCallback(
    async (
      id: string,
      verificationStatus: VerificationStatus,
      notes?: string,
    ): Promise<UrbanChangeObservation> => {
      const headers = await buildAuthHeaders(true);
      const response = await fetchImplRef.current(
        `/api/planning/change-observations/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            verificationStatus,
            ...(notes !== undefined ? { notes } : {}),
          }),
        },
      );
      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(
          errBody.error || `Failed to verify change observation (HTTP ${response.status}).`,
        );
      }
      const data = (await response.json()) as { observation: UrbanChangeObservation };
      setWorkspace((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          studios: {
            ...prev.studios,
            change: {
              ...prev.studios.change,
              observations: prev.studios.change.observations.map((item) =>
                item.id === id ? data.observation : item,
              ),
            },
          },
        };
      });
      return data.observation;
    },
    [buildAuthHeaders],
  );

  const generateReport = useCallback(
    async (
      reportType: AutomatedPlanningReport['reportType'],
      signal?: AbortSignal,
    ): Promise<AutomatedPlanningReport> => {
      const headers = await buildAuthHeaders(true);
      const response = await fetchImplRef.current('/api/planning/workspace/report', {
        method: 'POST',
        headers,
        signal,
        body: JSON.stringify({
          reportType,
          suburb,
          ...(erfId ? { erfId } : {}),
        }),
      });
      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Failed to compile briefing (HTTP ${response.status}).`);
      }
      const data = (await response.json()) as { report: AutomatedPlanningReport };
      return data.report;
    },
    [buildAuthHeaders, suburb, erfId],
  );

  return {
    workspace,
    isLoading,
    error,
    suburb,
    erfId,
    setSuburb,
    setErfId,
    retry,
    submitCommunityPin,
    upvoteCommunityPin,
    verifyChangeObservation,
    generateReport,
  };
}
