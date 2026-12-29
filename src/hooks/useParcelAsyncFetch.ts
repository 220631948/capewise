/**
 * ============================================================
 * FILE: src/hooks/useParcelAsyncFetch.ts
 * PURPOSE:
 *   Shared parcel-scoped async fetch lifecycle hook with automatic
 *   AbortController cancellation, synchronous data reset before every
 *   request and on non-OK/empty/error responses, and monotonic sequence
 *   guards against out-of-order responses across rapid parcel switches.
 *
 * RESPONSIBILITIES:
 *   - Create an AbortController per request and abort in-flight requests
 *     on parcelKey change, dependency change, manual refetch, or unmount.
 *   - Reset `data` to `null` immediately before every request, when
 *     disabled, and on empty/null/error responses so stale parcel values
 *     never bleed across erven.
 *   - Guard state updates and completion callbacks with both
 *     `signal.aborted` and a monotonic request sequence counter.
 *
 * ARCHITECTURE ROLE:
 *   Shared async data-fetching primitive consumed by RightDetailDrawer
 *   (elevation), EnvironmentTab (wildfire risk), and InsightPanel
 *   (Google Maps context).
 *
 * KEY ELEMENTS:
 *   - useParcelAsyncFetch<T>
 *   - UseParcelAsyncFetchOptions<T>
 *   - UseParcelAsyncFetchResult<T>
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useRef, useState)
 *   - @/hooks/useOmniSearchController (isAbortError)
 *
 * DATA FLOW:
 *   Input:  parcelKey, fetcher(signal), enabled?, deps?, onStart?, onSettled?
 *   Output: { data, isLoading, error, refetch, requestId }
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced private isAbortError helper with shared import from @/hooks/useOmniSearchController.
 *   - 2026-12-25: Created to unify abortable parcel-scoped async fetches
 *     across drawer and AI insight surfaces.
 *
 * AI AGENT NOTES:
 *   - Callers should return `null` from `fetcher` on non-OK or empty
 *     responses; the hook normalizes `undefined` to `null`.
 *   - Always forward `signal` to `fetch(..., { signal })` inside `fetcher`.
 * ============================================================
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { isAbortError } from '@/hooks/useOmniSearchController';

export interface ParcelAsyncSettledResult<T> {
  data: T | null;
  error: Error | null;
  requestId: number;
  signal: AbortSignal;
}

export interface UseParcelAsyncFetchOptions<T> {
  /** Parcel identity key. Changing it aborts prior requests and resets data to null. */
  parcelKey: string | number | null | undefined;
  /** Async fetcher receiving an AbortSignal. Return null/undefined for empty or non-OK results. */
  fetcher: (signal: AbortSignal) => Promise<T | null | undefined>;
  /** When false, aborts in-flight requests, clears data to null, and skips fetching. Defaults to true. */
  enabled?: boolean;
  /** Primitive dependency values that should re-trigger the fetch when changed. */
  deps?: readonly unknown[];
  /** Optional callback invoked synchronously when a new request cycle starts (or clears when disabled). */
  onStart?: (requestId: number) => void;
  /** Optional callback invoked when a non-aborted, latest-sequence request settles. */
  onSettled?: (result: ParcelAsyncSettledResult<T>) => void;
}

export interface UseParcelAsyncFetchResult<T> {
  data: T | null;
  isLoading: boolean;
  error: Error | null;
  /** Abort any in-flight request, reset data to null, and trigger a fresh request. */
  refetch: () => void;
  /** Monotonically increasing sequence ID for the latest started request. */
  requestId: number;
}

export function useParcelAsyncFetch<T>({
  parcelKey,
  fetcher,
  enabled = true,
  deps = [],
  onStart,
  onSettled,
}: UseParcelAsyncFetchOptions<T>): UseParcelAsyncFetchResult<T> {
  const [data, setData] = useState<T | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [refetchTick, setRefetchTick] = useState(0);
  const [requestId, setRequestId] = useState(0);

  const requestSeqRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const fetcherRef = useRef(fetcher);
  const onStartRef = useRef(onStart);
  const onSettledRef = useRef(onSettled);

  fetcherRef.current = fetcher;
  onStartRef.current = onStart;
  onSettledRef.current = onSettled;

  const depsSignature = deps
    .map((value) => {
      if (value === undefined) return 'undefined';
      if (value === null) return 'null';
      if (typeof value === 'number' && Number.isNaN(value)) return 'NaN';
      return String(value);
    })
    .join('|');

  const refetch = useCallback(() => {
    setRefetchTick((tick) => tick + 1);
  }, []);

  useEffect(() => {
    // Cancel any previous in-flight request and advance sequence guard
    controllerRef.current?.abort();
    controllerRef.current = null;
    const currentRequestId = ++requestSeqRef.current;
    setRequestId(currentRequestId);

    // Always clear previous parcel data immediately before every request or skip
    setData(null);
    setError(null);
    onStartRef.current?.(currentRequestId);

    const hasValidKey = parcelKey !== null && parcelKey !== undefined && String(parcelKey).trim() !== '';
    if (!enabled || !hasValidKey) {
      setIsLoading(false);
      return () => {
        requestSeqRef.current += 1;
      };
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    setIsLoading(true);

    const run = async () => {
      try {
        const result = await fetcherRef.current(controller.signal);
        if (controller.signal.aborted || requestSeqRef.current !== currentRequestId) {
          return;
        }
        const normalized = result === undefined || result === null ? null : result;
        setData(normalized);
        setError(null);
        setIsLoading(false);
        onSettledRef.current?.({
          data: normalized,
          error: null,
          requestId: currentRequestId,
          signal: controller.signal,
        });
      } catch (err: unknown) {
        if (
          controller.signal.aborted ||
          requestSeqRef.current !== currentRequestId ||
          isAbortError(err)
        ) {
          return;
        }
        const normalizedError =
          err instanceof Error
            ? err
            : new Error(typeof err === 'string' && err.trim() ? err : 'Parcel request failed');
        setData(null);
        setError(normalizedError);
        setIsLoading(false);
        onSettledRef.current?.({
          data: null,
          error: normalizedError,
          requestId: currentRequestId,
          signal: controller.signal,
        });
      }
    };

    void run();

    return () => {
      controller.abort();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      requestSeqRef.current += 1;
    };
  }, [parcelKey, enabled, depsSignature, refetchTick]);

  return { data, isLoading, error, refetch, requestId };
}
