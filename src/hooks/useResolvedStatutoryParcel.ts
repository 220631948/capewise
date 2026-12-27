/**
 * ============================================================
 * FILE: src/hooks/useResolvedStatutoryParcel.ts
 * PURPOSE:
 *   Shared React hook for resolving Cape Town cadastral parcels across all
 *   three statutory pages (/app/heritage, /app/planning/wizard, /app/appeals).
 *   Handles `?erf=` URL deep-linking, live ArcGIS FeatureCollection parsing
 *   via `resolveParcelByErf`, Tier-2 demo fixture badging, and EPSG:4326
 *   centroid validation.
 *
 * RESPONSIBILITIES:
 *   - Read `?erf=` query parameter from React Router search params.
 *   - Resolve parcels once per unique `?erf=` value or on explicit user search.
 *   - Surface loading, resolved parcel, and honest error states.
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth for parcel resolution on statutory pages, replacing
 *   duplicated broken `searchCCTParcels` calls.
 * ============================================================
 */

import { useState, useCallback, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router';
import {
  resolveParcelByErf,
  type ResolvedStatutoryParcel,
} from '@/source_connectors/cctOpenDataClient';

export interface UseResolvedStatutoryParcelOptions {
  defaultErf?: string;
  autoResolveDefault?: boolean;
  onResolved?: (parcel: ResolvedStatutoryParcel) => void;
  onNotFound?: (erfQuery: string) => void;
}

export interface ResolveErfOptions {
  skipOnResolved?: boolean;
}

export interface UseResolvedStatutoryParcelReturn {
  parcel: ResolvedStatutoryParcel | null;
  erfInput: string;
  setErfInput: (value: string) => void;
  isLoading: boolean;
  error: string | null;
  resolveErf: (
    erfQuery: string,
    options?: ResolveErfOptions
  ) => Promise<ResolvedStatutoryParcel | null>;
  clearError: () => void;
  erfQueryParam: string;
}

export function useResolvedStatutoryParcel(
  options: UseResolvedStatutoryParcelOptions = {}
): UseResolvedStatutoryParcelReturn {
  const { defaultErf = '', autoResolveDefault = false, onResolved, onNotFound } = options;
  const [searchParams] = useSearchParams();
  const erfQueryParam = searchParams.get('erf')?.trim() || '';

  const [erfInput, setErfInput] = useState<string>(erfQueryParam || defaultErf);
  const [parcel, setParcel] = useState<ResolvedStatutoryParcel | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const onResolvedRef = useRef(onResolved);
  onResolvedRef.current = onResolved;
  const onNotFoundRef = useRef(onNotFound);
  onNotFoundRef.current = onNotFound;
  const lastAutoLoadedRef = useRef<string | null>(null);

  const resolveErf = useCallback(
    async (
      rawQuery: string,
      resolveOptions?: ResolveErfOptions
    ): Promise<ResolvedStatutoryParcel | null> => {
      const trimmed = rawQuery.trim();
      if (!trimmed) {
        setError('Enter an Erf number to resolve a parcel.');
        return null;
      }

      setErfInput(trimmed);
      setIsLoading(true);
      setError(null);

      try {
        const resolved = await resolveParcelByErf(trimmed);
        if (!resolved) {
          const msg = `No parcel matching Erf '${trimmed}' with valid EPSG:4326 geometry was found in the cadastre.`;
          setError(msg);
          onNotFoundRef.current?.(trimmed);
          return null;
        }

        setParcel(resolved);
        if (!resolveOptions?.skipOnResolved) {
          onResolvedRef.current?.(resolved);
        }
        return resolved;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to resolve parcel from City of Cape Town cadastre.';
        setError(msg);
        return null;
      } finally {
        setIsLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    const targetErf = erfQueryParam || (autoResolveDefault ? defaultErf.trim() : '');
    if (!targetErf) return;
    if (lastAutoLoadedRef.current === targetErf) return;
    lastAutoLoadedRef.current = targetErf;
    void resolveErf(targetErf);
  }, [erfQueryParam, autoResolveDefault, defaultErf, resolveErf]);

  const clearError = useCallback(() => setError(null), []);

  return {
    parcel,
    erfInput,
    setErfInput,
    isLoading,
    error,
    resolveErf,
    clearError,
    erfQueryParam,
  };
}
