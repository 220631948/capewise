/**
 * ============================================================
 * FILE: src/hooks/useSiteReport.ts
 * PURPOSE:
 *   Standalone fail-closed hook to resolve the active parcel for a site report
 *   view. Queries live CoCT cadastre records with { allowFallback: false, signal }
 *   and surfaces explicit errors when no parcel is selected or lookup fails,
 *   never substituting localStorage records or synthetic defaults.
 *
 * RESPONSIBILITIES:
 *   - Resolve the active parcel ID (explicit option > route param > active ID key)
 *   - Fetch live parcel records via getLiveErfRecordById(..., { allowFallback: false, signal })
 *   - Abort in-flight fetches on ID change or unmount via AbortController
 *   - Expose parcel, isLoading, and explicit error state (fail-closed)
 *
 * ARCHITECTURE ROLE:
 *   Hardened standalone parcel-context hook for callers outside ParcelDetailPage.
 *   Panels inside ParcelDetailPage must consume ParcelDetailContext instead.
 *
 * KEY ELEMENTS:
 *   - SiteReportContext interface
 *   - UseSiteReportOptions interface
 *   - useSiteReport()
 *
 * DEPENDENCIES:
 *   - react-router (useParams)
 *   - react (useState, useEffect, useRef)
 *   - @/source_connectors/cctOpenDataClient (getLiveErfRecordById)
 *
 * DATA FLOW:
 *   Input:
 *     route parcelId (or explicit option / 'capewise_active_parcel_id' key)
 *   Output:
 *     { parcel, isLoading, error }
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Hardened with { allowFallback: false, signal }, AbortController
 *     cancellation, and explicit error states; removed silent localStorage
 *     capewise_active_parcel substitution and hardcoded DEFAULT_ACTIVE_PARCEL (ERF 1554).
 *   - Spatial source prefixes ('cct-', 'wcgp-') are stripped before lookup
 *
 * AI AGENT NOTES:
 *   - Never reintroduce hardcoded parcel defaults or silent localStorage record fallbacks.
 * ============================================================
 */
import { useParams } from 'react-router';
import { useState, useEffect, useRef } from 'react';
import { getLiveErfRecordById } from '@/source_connectors/cctOpenDataClient';
import type { ParcelDetailRecord } from '@/contexts/ParcelDetailContext';

export interface SiteReportContext {
  parcel: ParcelDetailRecord | null;
  isLoading: boolean;
  error: string | null;
}

export interface UseSiteReportOptions {
  parcelId?: string;
  fetchParcelById?: typeof getLiveErfRecordById;
}

function readStoredActiveParcelId(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const stored = localStorage.getItem('capewise_active_parcel_id');
    return stored && stored.trim().length > 0 ? stored.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Fail-closed hook to retrieve a live Cape Town cadastre parcel record for
 * standalone site report callers outside ParcelDetailContext.
 */
export function useSiteReport(options: UseSiteReportOptions = {}): SiteReportContext {
  const params = useParams<{ parcelId?: string }>();
  const resolvedRouteId = options.parcelId ?? params.parcelId;
  const fetchParcelById = options.fetchParcelById ?? getLiveErfRecordById;
  const fetchRef = useRef(fetchParcelById);
  fetchRef.current = fetchParcelById;

  const [parcel, setParcel] = useState<ParcelDetailRecord | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const activeId = resolvedRouteId || readStoredActiveParcelId();

    if (!activeId) {
      setParcel(null);
      setIsLoading(false);
      setError('No active parcel selected for site report.');
      return () => {
        cancelled = true;
        controller.abort();
      };
    }

    setParcel(null);
    setIsLoading(true);
    setError(null);

    const cleanObjectId = activeId.replace(/^cct-/, '').replace(/^wcgp-/, '');

    fetchRef
      .current(cleanObjectId, { allowFallback: false, signal: controller.signal })
      .then((data) => {
        if (cancelled) return;
        if (data) {
          setParcel(data);
        } else {
          setParcel(null);
          setError(
            'The requested parcel record could not be found in the live cadastre registry.'
          );
        }
        setIsLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setParcel(null);
        setError(
          'Unable to load the requested parcel record from the live cadastre registry.'
        );
        setIsLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [resolvedRouteId]);

  return { parcel, isLoading, error };
}
