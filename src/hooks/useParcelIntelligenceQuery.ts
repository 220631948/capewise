/**
 * ============================================================
 * FILE: src/hooks/useParcelIntelligenceQuery.ts
 * PURPOSE:
 *   Shared 7-state async fetch lifecycle hook for parcel intelligence
 *   inspector sections (grid capacity, development pipeline, spectral
 *   vegetation, and development precedent).
 *
 * RESPONSIBILITIES:
 *   - Manage the 7-variant ParcelSectionState union (loading, ready, empty,
 *     unauthorized, forbidden, offline, error).
 *   - Transition loading -> slow after 6000ms (configurable) via a managed timer.
 *   - Guard against stale out-of-order responses with a monotonic runIdRef.
 *   - Create and abort an AbortController per request on dependency change,
 *     retry, disable, or unmount.
 *   - Map client outcome variants (ok, unavailable, optional unmeasured) to
 *     ready, map auth/offline/error outcomes directly, and catch unexpected
 *     rejections with a caller-supplied fallback error message.
 *
 * ARCHITECTURE ROLE:
 *   Shared async query primitive consumed by parcel inspector sections in
 *   the detail drawer. Distinct from useParcelAsyncFetch (which handles
 *   nullable single-value fetches rather than the 7-variant evidence-tier
 *   outcome contract).
 *
 * KEY ELEMENTS:
 *   - DEFAULT_SLOW_NETWORK_MS
 *   - ParcelIntelligenceOutcome<TResult>
 *   - ParcelSectionState<TResult>
 *   - ParcelSectionStatusState
 *   - useParcelIntelligenceQuery<TResult>()
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useRef, useState)
 *
 * DATA FLOW:
 *   Input:  { enabled, deps, fetcher(signal), fallbackErrorMessage, slowNetworkMs? }
 *   Output: { state, retry }
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted from GridCapacitySection, DevelopmentPipelineSection,
 *     SpectralVegetationSection, and DevelopmentPrecedentSection.
 * ============================================================
 */

import { useCallback, useEffect, useRef, useState } from 'react';

export const DEFAULT_SLOW_NETWORK_MS = 6_000;

export type ParcelIntelligenceOutcome<TResult, TPreview = never> =
  | { kind: 'ok'; result: TResult }
  | { kind: 'unavailable'; result: TResult }
  | { kind: 'unmeasured'; result: TResult }
  | ([TPreview] extends [never] ? never : { kind: 'preview'; summary: TPreview })
  | { kind: 'unauthorized' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; message: string; status?: number | null };

export type ParcelSectionState<TResult, TPreview = never> =
  | { kind: 'loading'; slow: boolean }
  | { kind: 'ready'; result: TResult }
  | ([TPreview] extends [never] ? never : { kind: 'preview'; summary: TPreview })
  | { kind: 'empty' }
  | { kind: 'unauthorized' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

export type ParcelSectionStatusState = Exclude<
  ParcelSectionState<unknown, unknown>,
  { kind: 'ready' } | { kind: 'preview' }
>;

export interface UseParcelIntelligenceQueryOptions<TResult, TPreview = never> {
  /** When false, skips fetching and transitions directly to the empty state. */
  enabled: boolean;
  /** When true (and enabled is true), stays in loading state without firing the fetcher (e.g. while auth is resolving). */
  pending?: boolean;
  /** Dependency values that trigger a fresh fetch when changed. */
  deps: readonly unknown[];
  /** Async fetcher receiving an AbortSignal and returning a typed outcome. */
  fetcher: (signal: AbortSignal) => Promise<ParcelIntelligenceOutcome<TResult, TPreview>>;
  /** Fallback error message used if the fetcher promise rejects unexpectedly. */
  fallbackErrorMessage: string;
  /** Milliseconds before marking a loading request as slow (default: 6000). */
  slowNetworkMs?: number;
}

export interface UseParcelIntelligenceQueryResult<TResult, TPreview = never> {
  state: ParcelSectionState<TResult, TPreview>;
  retry: () => void;
}

export function useParcelIntelligenceQuery<TResult, TPreview = never>({
  enabled,
  pending = false,
  deps,
  fetcher,
  fallbackErrorMessage,
  slowNetworkMs = DEFAULT_SLOW_NETWORK_MS,
}: UseParcelIntelligenceQueryOptions<TResult, TPreview>): UseParcelIntelligenceQueryResult<TResult, TPreview> {
  const [state, setState] = useState<ParcelSectionState<TResult, TPreview>>(() =>
    enabled ? { kind: 'loading', slow: false } : { kind: 'empty' },
  );
  const [reloadTick, setReloadTick] = useState(0);
  const runIdRef = useRef(0);
  const fetcherRef = useRef(fetcher);
  const fallbackErrorMessageRef = useRef(fallbackErrorMessage);

  fetcherRef.current = fetcher;
  fallbackErrorMessageRef.current = fallbackErrorMessage;

  const depsSignature = deps
    .map((value) => {
      if (value === undefined) return 'undefined';
      if (value === null) return 'null';
      if (typeof value === 'number' && Number.isNaN(value)) return 'NaN';
      return String(value);
    })
    .join('|');

  const retry = useCallback(() => {
    setReloadTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!enabled) {
      runIdRef.current += 1;
      setState({ kind: 'empty' });
      return;
    }

    if (pending) {
      runIdRef.current += 1;
      setState({ kind: 'loading', slow: false });
      return;
    }

    const runId = ++runIdRef.current;
    const controller = new AbortController();
    setState({ kind: 'loading', slow: false });
    const slowTimer = setTimeout(() => {
      if (runIdRef.current === runId) {
        setState({ kind: 'loading', slow: true });
      }
    }, slowNetworkMs);

    fetcherRef
      .current(controller.signal)
      .then((outcome) => {
        clearTimeout(slowTimer);
        if (controller.signal.aborted || runIdRef.current !== runId) return;
        switch (outcome.kind) {
          case 'ok':
          case 'unavailable':
          case 'unmeasured':
            setState({ kind: 'ready', result: outcome.result });
            break;
          case 'preview':
            setState({
              kind: 'preview',
              summary: outcome.summary,
            } as ParcelSectionState<TResult, TPreview>);
            break;
          case 'unauthorized':
            setState({ kind: 'unauthorized' });
            break;
          case 'forbidden':
            setState({ kind: 'forbidden' });
            break;
          case 'offline':
            setState({ kind: 'offline' });
            break;
          case 'error':
            setState({ kind: 'error', message: outcome.message });
            break;
        }
      })
      .catch(() => {
        clearTimeout(slowTimer);
        if (controller.signal.aborted || runIdRef.current !== runId) return;
        setState({ kind: 'error', message: fallbackErrorMessageRef.current });
      });

    return () => {
      clearTimeout(slowTimer);
      controller.abort();
      runIdRef.current += 1;
    };
  }, [enabled, pending, depsSignature, reloadTick, slowNetworkMs]);

  return { state, retry };
}
