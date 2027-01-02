/**
 * ============================================================
 * FILE: src/hooks/useCommercialErfLookup.ts
 * PURPOSE:
 *   Shared React hook managing commercial Erf lookup state, monotonic
 *   stale-request cancellation, and HTTP status branching for public
 *   calculator and screener views.
 *
 * RESPONSIBILITIES:
 *   - Manage isLookingUpErf, erfLookupError, ambiguousSuburbs, and resolvedParcel
 *   - Guard against out-of-order responses with a monotonic lookupRequestIdRef
 *   - Expose isCurrentRequest(requestId) so callers can synchronize follow-up
 *     requests (such as suburb median fetches) with the same request counter
 *   - Delegate HTTP execution and payload parsing to commercialErfLookupClient
 *
 * ARCHITECTURE ROLE:
 *   Shared stateful lookup hook consumed by public screeners, calculators, and
 *   PublicParcelLookupCard.
 *
 * KEY ELEMENTS:
 *   - CommercialErfLookupMessages
 *   - UseCommercialErfLookupOptions
 *   - UseCommercialErfLookupResult
 *   - useCommercialErfLookup()
 *
 * DEPENDENCIES:
 *   - react (useCallback, useRef, useState)
 *   - @/services/commercial/commercialErfLookupClient
 *
 * DATA FLOW:
 *   Input: erfInput, suburbInput, caller-specific messages, optional
 *          onLookupStart / onResolved callbacks
 *   Output: lookup state, handleErfLookup trigger, and isCurrentRequest guard
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added optional ambiguousWithSuburbs message builder and
 *     function-based serviceUnavailable message support for screener adoption.
 *   - 2026-12-30: Extracted shared useCommercialErfLookup hook from
 *     RatesCalculatorPanel and StrScreenerPage.
 * ============================================================
 */

import { useCallback, useRef, useState } from 'react';
import {
  lookupCommercialErf,
  type NormalizedCommercialErfParcel,
} from '@/services/commercial/commercialErfLookupClient';

export type { NormalizedCommercialErfParcel };

export interface CommercialErfLookupMessages {
  missingErf: string;
  fetchUnavailable: string;
  ambiguousFallback: string;
  ambiguousWithSuburbs?: (erfQuery: string, suburbs: string[]) => string;
  notFound: (erfQuery: string, suburbQuery: string) => string;
  serviceUnavailable: string | ((errorMessage: string | null) => string);
  networkError: string;
}

export interface UseCommercialErfLookupOptions {
  erfInput: string;
  suburbInput: string;
  messages: CommercialErfLookupMessages;
  onLookupStart?: (requestId: number) => void;
  onResolved?: (
    parcel: NormalizedCommercialErfParcel,
    requestId: number,
    payload: Record<string, unknown>
  ) => void;
  onLookupFailure?: (
    kind: 'not_found' | 'unavailable' | 'network_error',
    requestId: number
  ) => boolean;
  useResolvedApiUrl?: boolean;
}

export interface UseCommercialErfLookupResult {
  isLookingUpErf: boolean;
  erfLookupError: string | null;
  ambiguousSuburbs: string[];
  resolvedParcel: NormalizedCommercialErfParcel | null;
  handleErfLookup: (overrideErf?: string, overrideSuburb?: string) => Promise<void>;
  isCurrentRequest: (requestId: number) => boolean;
  resetLookupState: () => void;
}

export function useCommercialErfLookup({
  erfInput,
  suburbInput,
  messages,
  onLookupStart,
  onResolved,
  onLookupFailure,
  useResolvedApiUrl = false,
}: UseCommercialErfLookupOptions): UseCommercialErfLookupResult {
  const [isLookingUpErf, setIsLookingUpErf] = useState<boolean>(false);
  const [erfLookupError, setErfLookupError] = useState<string | null>(null);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);
  const [resolvedParcel, setResolvedParcel] = useState<NormalizedCommercialErfParcel | null>(null);

  const lookupRequestIdRef = useRef<number>(0);
  const messagesRef = useRef<CommercialErfLookupMessages>(messages);
  messagesRef.current = messages;
  const onLookupStartRef = useRef(onLookupStart);
  onLookupStartRef.current = onLookupStart;
  const onResolvedRef = useRef(onResolved);
  onResolvedRef.current = onResolved;
  const onLookupFailureRef = useRef(onLookupFailure);
  onLookupFailureRef.current = onLookupFailure;

  const isCurrentRequest = useCallback(
    (requestId: number) => lookupRequestIdRef.current === requestId,
    []
  );

  const resetLookupState = useCallback(() => {
    lookupRequestIdRef.current += 1;
    setIsLookingUpErf(false);
    setErfLookupError(null);
    setAmbiguousSuburbs([]);
    setResolvedParcel(null);
  }, []);

  const handleErfLookup = useCallback(
    async (overrideErf?: string, overrideSuburb?: string) => {
      const erfQuery = (overrideErf ?? erfInput).trim();
      const suburbQuery = (overrideSuburb ?? suburbInput).trim();

      if (!erfQuery) {
        setErfLookupError(messagesRef.current.missingErf);
        setAmbiguousSuburbs([]);
        return;
      }

      if (typeof fetch !== 'function') {
        setErfLookupError(messagesRef.current.fetchUnavailable);
        return;
      }

      const requestId = lookupRequestIdRef.current + 1;
      lookupRequestIdRef.current = requestId;

      setIsLookingUpErf(true);
      setErfLookupError(null);
      setAmbiguousSuburbs([]);
      onLookupStartRef.current?.(requestId);

      try {
        const result = await lookupCommercialErf({
          erfNumber: erfQuery,
          suburb: suburbQuery,
          useResolvedApiUrl,
        });

        if (lookupRequestIdRef.current !== requestId) return;

        if (result.kind === 'fetch_unavailable') {
          setErfLookupError(messagesRef.current.fetchUnavailable);
          return;
        }

        if (result.kind === 'ambiguous') {
          if (result.suburbs.length > 0) {
            setAmbiguousSuburbs(result.suburbs);
            if (messagesRef.current.ambiguousWithSuburbs) {
              setErfLookupError(
                messagesRef.current.ambiguousWithSuburbs(erfQuery, result.suburbs)
              );
            }
          } else {
            setErfLookupError(messagesRef.current.ambiguousFallback);
          }
          return;
        }

        if (result.kind === 'not_found') {
          if (onLookupFailureRef.current?.('not_found', requestId)) {
            return;
          }
          setResolvedParcel(null);
          setErfLookupError(messagesRef.current.notFound(erfQuery, suburbQuery));
          return;
        }

        if (result.kind === 'unavailable') {
          if (onLookupFailureRef.current?.('unavailable', requestId)) {
            return;
          }
          setResolvedParcel(null);
          const unavailableMessage =
            typeof messagesRef.current.serviceUnavailable === 'function'
              ? messagesRef.current.serviceUnavailable(result.errorMessage)
              : messagesRef.current.serviceUnavailable;
          setErfLookupError(unavailableMessage);
          return;
        }

        if (result.kind === 'network_error') {
          if (onLookupFailureRef.current?.('network_error', requestId)) {
            return;
          }
          setResolvedParcel(null);
          setErfLookupError(messagesRef.current.networkError);
          return;
        }

        setResolvedParcel(result.parcel);
        onResolvedRef.current?.(result.parcel, requestId, result.payload);
      } catch {
        if (lookupRequestIdRef.current !== requestId) return;
        if (onLookupFailureRef.current?.('network_error', requestId)) {
          return;
        }
        setResolvedParcel(null);
        setErfLookupError(messagesRef.current.networkError);
      } finally {
        if (lookupRequestIdRef.current === requestId) {
          setIsLookingUpErf(false);
        }
      }
    },
    [erfInput, suburbInput, useResolvedApiUrl]
  );

  return {
    isLookingUpErf,
    erfLookupError,
    ambiguousSuburbs,
    resolvedParcel,
    handleErfLookup,
    isCurrentRequest,
    resetLookupState,
  };
}
