/**
 * ============================================================
 * FILE: src/hooks/useResolvedStatutoryParcel.ts
 * PURPOSE:
 *   Shared statutory workflow controller hook for resolving Cape Town
 *   cadastral parcels across all three statutory pages (/app/heritage,
 *   /app/planning/wizard, /app/appeals). Handles `?erf=` URL deep-linking,
 *   live ArcGIS FeatureCollection parsing via `resolveParcelByErf`,
 *   awaited post-resolution screening hooks, and outcome-gated toast feedback.
 *
 * RESPONSIBILITIES:
 *   - Read `?erf=` query parameter from React Router search params.
 *   - Distinguish automatic load resolution (`trigger: 'auto'`) from explicit
 *     user submission (`trigger: 'manual'`).
 *   - Resolve parcels once per unique `?erf=` value or explicit submit and
 *     await any sync/async `onResolved` post-resolution action exactly once.
 *   - Gate success/not-found/error toasts on actual completion so caught
 *     resolution or screening failures emit only a destructive toast and
 *     never emit a contradictory success toast.
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth for parcel resolution, post-resolution screening
 *   lifecycle, and outcome-gated toast notifications on statutory pages.
 * ============================================================
 */

import { useState, useCallback, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router';
import { useToast } from '@/components/ui/useToast';
import {
  resolveParcelByErf,
  type ResolvedStatutoryParcel,
} from '@/source_connectors/cctOpenDataClient';

export type StatutoryResolutionTrigger = 'auto' | 'manual';

export interface StatutoryResolutionContext {
  trigger: StatutoryResolutionTrigger;
}

export interface StatutoryResolutionErrorContext extends StatutoryResolutionContext {
  stage: 'resolve' | 'post-resolve';
}

export interface StatutoryToastMessage {
  title: string;
  description: string;
}

export interface StatutoryResolutionToasts {
  success?: (
    parcel: ResolvedStatutoryParcel,
    context: StatutoryResolutionContext
  ) => StatutoryToastMessage | null | undefined;
  notFound?: (
    erfQuery: string,
    context: StatutoryResolutionContext
  ) => StatutoryToastMessage | null | undefined;
  error?: (
    errorMessage: string,
    context: StatutoryResolutionErrorContext
  ) => StatutoryToastMessage | null | undefined;
}

export interface UseResolvedStatutoryParcelOptions {
  defaultErf?: string;
  autoResolveDefault?: boolean;
  onResolved?: (
    parcel: ResolvedStatutoryParcel,
    context: StatutoryResolutionContext
  ) => void | Promise<void>;
  onNotFound?: (erfQuery: string, context: StatutoryResolutionContext) => void;
  toasts?: StatutoryResolutionToasts;
  resolveParcelFn?: (erfQuery: string) => Promise<ResolvedStatutoryParcel | null>;
}

export interface ResolveErfOptions {
  trigger?: StatutoryResolutionTrigger;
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
  const {
    defaultErf = '',
    autoResolveDefault = false,
    onResolved,
    onNotFound,
    toasts,
    resolveParcelFn = resolveParcelByErf,
  } = options;
  const { toast } = useToast();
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
  const toastsRef = useRef(toasts);
  toastsRef.current = toasts;
  const resolveParcelFnRef = useRef(resolveParcelFn);
  resolveParcelFnRef.current = resolveParcelFn;
  const lastAutoLoadedRef = useRef<string | null>(null);
  const activeRequestIdRef = useRef<number>(0);

  const resolveErf = useCallback(
    async (
      rawQuery: string,
      callOptions: ResolveErfOptions = {}
    ): Promise<ResolvedStatutoryParcel | null> => {
      const trigger: StatutoryResolutionTrigger = callOptions.trigger ?? 'manual';
      const trimmed = rawQuery.trim();
      if (!trimmed) {
        setError('Enter an Erf number to resolve a parcel.');
        return null;
      }

      const requestId = ++activeRequestIdRef.current;
      setErfInput(trimmed);
      setIsLoading(true);
      setError(null);

      try {
        const resolved = await resolveParcelFnRef.current(trimmed);
        if (requestId !== activeRequestIdRef.current) {
          return null;
        }

        if (!resolved) {
          const msg = `No parcel matching Erf '${trimmed}' with valid EPSG:4326 geometry was found in the cadastre.`;
          setError(msg);
          onNotFoundRef.current?.(trimmed, { trigger });
          const notFoundToast = toastsRef.current?.notFound?.(trimmed, { trigger });
          if (notFoundToast) {
            toast({ ...notFoundToast, variant: 'destructive' });
          }
          return null;
        }

        setParcel(resolved);

        if (onResolvedRef.current) {
          try {
            await onResolvedRef.current(resolved, { trigger });
          } catch (postErr: unknown) {
            if (requestId !== activeRequestIdRef.current) {
              return null;
            }
            const msg =
              postErr instanceof Error
                ? postErr.message
                : 'Failed to complete statutory screening for resolved parcel.';
            setError(msg);
            const postErrorToast = toastsRef.current?.error?.(msg, {
              trigger,
              stage: 'post-resolve',
            });
            if (postErrorToast) {
              toast({ ...postErrorToast, variant: 'destructive' });
            }
            return null;
          }
        }

        if (requestId !== activeRequestIdRef.current) {
          return null;
        }

        const successToast = toastsRef.current?.success?.(resolved, { trigger });
        if (successToast) {
          toast(successToast);
        }

        return resolved;
      } catch (err: unknown) {
        if (requestId !== activeRequestIdRef.current) {
          return null;
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'Failed to resolve parcel from City of Cape Town cadastre.';
        setError(msg);
        const errorToast = toastsRef.current?.error?.(msg, {
          trigger,
          stage: 'resolve',
        });
        if (errorToast) {
          toast({ ...errorToast, variant: 'destructive' });
        }
        return null;
      } finally {
        if (requestId === activeRequestIdRef.current) {
          setIsLoading(false);
        }
      }
    },
    [toast]
  );

  useEffect(() => {
    const targetErf = erfQueryParam || (autoResolveDefault ? defaultErf.trim() : '');
    if (!targetErf) return;
    if (lastAutoLoadedRef.current === targetErf) return;
    lastAutoLoadedRef.current = targetErf;
    void resolveErf(targetErf, { trigger: 'auto' });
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
