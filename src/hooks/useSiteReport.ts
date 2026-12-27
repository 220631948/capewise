/**
 * ============================================================
 * FILE: src/hooks/useSiteReport.ts
 * PURPOSE:
 *   Resolves the active parcel context for a site report view using a
 *   strict fail-closed live CCT cadastre lookup (`allowFallback: false`).
 *   Supports disabling fetches when parent props already supply parcel data.
 *
 * RESPONSIBILITIES:
 *   - Resolve the active parcel id (route params, or localStorage parcel ID when standalone)
 *   - Fetch live parcel records from CCT open data with `allowFallback: false` and AbortSignal
 *   - Abort in-flight requests on unmount or parcelId changes to prevent stale cross-parcel writes
 *   - Fail closed with `parcel: null` and an explicit `error` string on missing/failed lookups
 *   - Skip fetches when `options.enabled` is false
 *
 * ARCHITECTURE ROLE:
 *   Parcel-context provider for standalone site report widgets and downstream analytics.
 *
 * KEY ELEMENTS:
 *   - SiteReportContext interface
 *   - UseSiteReportOptions interface
 *   - useSiteReport(options?)
 *
 * DEPENDENCIES:
 *   - react-router (useParams)
 *   - react (useState, useEffect, useRef)
 *   - @/source_connectors/cctOpenDataClient (getLiveErfRecordById)
 *
 * DATA FLOW:
 *   Input:
 *     route parcelId; optional localStorage 'capewise_active_parcel_id';
 *     optional { enabled, fetchParcelById }
 *   Output:
 *     parcel record (any | null), isLoading, error
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Hardened to fail closed with `{ allowFallback: false, signal }`,
 *     AbortController cleanup, `enabled` option, and removed `DEFAULT_ACTIVE_PARCEL`
 *     and `localStorage` record fallback substitutions.
 *   - Spatial source prefixes ('cct-', 'wcgp-') are stripped before lookup
 *
 * AI AGENT NOTES:
 *   - Never reintroduce synthetic demo parcel fallbacks or silent localStorage
 *     record substitutions in this hook.
 * ============================================================
 */
import { useParams } from 'react-router';
import { useState, useEffect, useRef } from 'react';
import { getLiveErfRecordById } from '@/source_connectors/cctOpenDataClient';

export interface SiteReportParcelProperties {
  OFC_VAL?: number | string | null;
  OFFICIAL_VALUE?: number | string | null;
  OFFICIAL_VAL?: number | string | null;
  TAG_VALUE?: string | number | null;
  ERF_NMBR?: string | number | null;
  PRTY_NMBR?: string | number | null;
  Town_name?: string | null;
  OFC_SBRB_NAME?: string | null;
  ALLOTMENT_AREA?: string | null;
  SHAPE_Area?: number | string | null;
  'SHAPE.STArea()'?: number | string | null;
  [key: string]: unknown;
}

export interface SiteReportParcel {
  id?: string | number | null;
  objectId?: number | string | null;
  erfNumber?: string | number | null;
  allotmentArea?: string | null;
  suburb?: string | null;
  municipality?: string | null;
  address?: string | null;
  zoning?: string | null;
  zoningCategory?: string | null;
  areaSqm?: number | null;
  lastValuation?: number | null;
  center?: { lat: number; lng: number } | [number, number] | null;
  properties?: SiteReportParcelProperties | null;
  provenance?: {
    verificationStatus?: string | null;
    displayMode?: string | null;
    sourceName?: string | null;
    [key: string]: unknown;
  } | null;
  [key: string]: unknown;
}

export interface SiteReportContext {
  parcel: SiteReportParcel | null;
  isLoading: boolean;
  error: string | null;
}

export interface UseSiteReportOptions {
  /** Set to false when a parent component already supplies hydrated parcel context. */
  enabled?: boolean;
  /** Optional fetcher override for unit tests; defaults to getLiveErfRecordById. */
  fetchParcelById?: typeof getLiveErfRecordById;
}

/**
 * Hook to retrieve the current active parcel context for Cape Town GIS analysis.
 * Strictly fails closed on missing or failed live cadastre lookups.
 */
export function useSiteReport(options: UseSiteReportOptions = {}): SiteReportContext {
  const enabled = options.enabled ?? true;
  const { parcelId } = useParams<{ parcelId?: string }>();
  const [parcel, setParcel] = useState<SiteReportParcel | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetcherRef = useRef(options.fetchParcelById ?? getLiveErfRecordById);
  fetcherRef.current = options.fetchParcelById ?? getLiveErfRecordById;

  useEffect(() => {
    if (!enabled) {
      setParcel(null);
      setIsLoading(false);
      setError(null);
      return;
    }

    let activeId = parcelId;

    // Standalone routes without :parcelId may reference a previously selected parcel ID,
    // but must still verify it via a live fail-closed cadastre lookup.
    if (!activeId && typeof localStorage !== 'undefined') {
      try {
        const storedId = localStorage.getItem('capewise_active_parcel_id');
        if (storedId) activeId = storedId;
      } catch {
        // Ignore storage access errors in restricted contexts
      }
    }

    if (!activeId) {
      setParcel(null);
      setIsLoading(false);
      setError('No active parcel selected for live cadastre lookup.');
      return;
    }

    const controller = new AbortController();
    let isCurrent = true;

    setParcel(null);
    setIsLoading(true);
    setError(null);

    // Strip spatial source prefixes
    const cleanObjectId = activeId.replace('cct-', '').replace('wcgp-', '');

    fetcherRef
      .current(cleanObjectId, {
        allowFallback: false,
        signal: controller.signal,
      })
      .then((data) => {
        if (!isCurrent || controller.signal.aborted) return;
        if (data) {
          setParcel(data);
          setError(null);
        } else {
          setParcel(null);
          setError('The requested parcel record could not be found in the live cadastre registry.');
        }
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!isCurrent || controller.signal.aborted) return;
        if (err instanceof Error && err.name === 'AbortError') return;
        if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setParcel(null);
        setError('Unable to load verified parcel data from the live cadastre registry.');
        setIsLoading(false);
      });

    return () => {
      isCurrent = false;
      controller.abort();
    };
  }, [parcelId, enabled]);

  return { parcel, isLoading, error };
}
