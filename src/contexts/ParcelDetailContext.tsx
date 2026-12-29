/**
 * ============================================================
 * FILE: src/contexts/ParcelDetailContext.tsx
 * PURPOSE:
 *   Single authoritative parcel state provider owned by ParcelDetailPage.
 *   Executes one strict live cadastre lookup per parcelId with
 *   { allowFallback: false, signal } and AbortController cancellation,
 *   sharing parcel, loading, error, and valuation availability across
 *   all child panels without silent localStorage or demo fallbacks.
 *
 * RESPONSIBILITIES:
 *   - Fetch live parcel record via getLiveErfRecordById(id, { allowFallback: false, signal })
 *   - Abort in-flight lookups on parcelId change, unmount, or timeout
 *   - Derive officialRollValue and hasInsufficientValuation consistently
 *   - Expose useParcelDetail() (strict) and useOptionalParcelDetail() (standalone-safe)
 *
 * ARCHITECTURE ROLE:
 *   Route-scoped state context for /app/parcel/:parcelId and its child panels
 *   (RatesServicesScorecard, ComparableSalesPanel, etc.).
 *
 * KEY ELEMENTS:
 *   - ParcelDetailContext, ParcelDetailProvider
 *   - useParcelDetail(), useOptionalParcelDetail()
 *   - extractOfficialRollValue()
 *
 * DEPENDENCIES:
 *   - react (createContext, useCallback, useContext, useEffect, useMemo, useRef, useState)
 *   - @/source_connectors/cctOpenDataClient (getLiveErfRecordById)
 *
 * DATA FLOW:
 *   Input:
 *     parcelId (route param), optional fetchParcelById override, optional deadlineMs
 *   Output:
 *     { parcel, parcelId, isLoading, error, hasInsufficientValuation, officialRollValue, retry }
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to unify parcel detail state across ParcelDetailPage
 *     and eliminate duplicate useSiteReport() calls and silent ERF 1554 fallbacks.
 *
 * AI AGENT NOTES:
 *   - Never pass allowFallback !== false or consult CADASTRE_PARCELS_STORE,
 *     getDynamicFallbackRecord, or localStorage inside this provider.
 * ============================================================
 */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getLiveErfRecordById } from '@/source_connectors/cctOpenDataClient';
import {
  resolveProvincialFarmByKeyOrName,
  toParcelDetailRecord,
} from '@/services/provincialFarmService';
import type { ParcelRecordProvenance } from '@/types/domain';

export interface ParcelDetailProperties {
  OBJECTID?: number;
  SHAPE_Area?: number;
  'SHAPE.STArea()'?: number;
  OFFICIAL_VALUE?: number | null;
  OFC_VAL?: number | null;
  OFFICIAL_VAL?: number | null;
  Town_name?: string;
  [key: string]: unknown;
}

export interface ParcelDetailRecord {
  id: string;
  objectId?: number;
  erfNumber: string;
  allotmentArea: string;
  suburb?: string;
  municipality?: string;
  address?: string | null;
  center: { lat: number; lng: number };
  centroidLat?: number;
  centroidLng?: number;
  status?: string;
  zoning?: string;
  zoningCategory?: string;
  lastValuation?: number | null;
  areaSqm?: number;
  extentM2?: number | null;
  geometry?: GeoJSON.Geometry | null;
  zoningFeature?: {
    properties?: {
      CODE_DESC?: string;
      ZON_SCHM?: string;
      OPW_DESC?: string;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  properties?: ParcelDetailProperties;
  provenance?: ParcelRecordProvenance;
  [key: string]: unknown;
}

export interface ParcelDetailContextValue {
  parcel: ParcelDetailRecord | null;
  parcelId: string | undefined;
  isLoading: boolean;
  error: string | null;
  hasInsufficientValuation: boolean;
  officialRollValue: number | undefined;
  retry: () => void;
}

export interface ParcelDetailProviderProps {
  parcelId: string | undefined;
  fetchParcelById?: typeof getLiveErfRecordById;
  deadlineMs?: number;
  children?: ReactNode;
}

export const ParcelDetailContext = createContext<ParcelDetailContextValue | null>(null);

const DEFAULT_LOOKUP_DEADLINE_MS = 10000;

/**
 * Extracts a verified positive municipal roll value from a parcel record.
 * Returns undefined when the value is absent, non-numeric, or <= 0.
 */
export function extractOfficialRollValue(parcel: ParcelDetailRecord | null): number | undefined {
  if (!parcel) return undefined;
  const raw =
    parcel.properties?.OFFICIAL_VALUE ??
    parcel.properties?.OFC_VAL ??
    parcel.properties?.OFFICIAL_VAL ??
    null;
  if (raw === null || raw === undefined) {
    return undefined;
  }
  const num = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

/**
 * Strips known spatial source prefixes ('cct-', 'wcgp-') before querying CoCT cadastre.
 */
export function normalizeParcelLookupId(parcelId: string): string {
  return parcelId.replace(/^cct-/, '').replace(/^wcgp-/, '');
}

export const ParcelDetailProvider: React.FC<ParcelDetailProviderProps> = ({
  parcelId,
  fetchParcelById = getLiveErfRecordById,
  deadlineMs = DEFAULT_LOOKUP_DEADLINE_MS,
  children,
}) => {
  const [parcel, setParcel] = useState<ParcelDetailRecord | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(parcelId));
  const [error, setError] = useState<string | null>(
    parcelId ? null : 'No parcel identifier provided.'
  );
  const [retryTick, setRetryTick] = useState(0);

  const fetchParcelByIdRef = useRef(fetchParcelById);
  fetchParcelByIdRef.current = fetchParcelById;

  const retry = useCallback(() => {
    setRetryTick((n) => n + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();

    if (!parcelId) {
      setParcel(null);
      setIsLoading(false);
      setError('No parcel identifier provided.');
      return () => {
        cancelled = true;
        controller.abort();
      };
    }

    const lookupId = normalizeParcelLookupId(parcelId);
    setParcel(null);
    setIsLoading(true);
    setError(null);

    const deadline = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        controller.abort();
        reject(new Error(`Parcel lookup timed out after ${deadlineMs}ms`));
      }, deadlineMs);
    });

    const runLookup = async () => {
      try {
        const isExplicitProvincialId =
          /^wcgp-/i.test(parcelId) ||
          /^farm-/i.test(parcelId) ||
          /^[A-Z0-9]{21,26}$/i.test(lookupId);

        if (isExplicitProvincialId) {
          const farmRecord = await resolveProvincialFarmByKeyOrName(parcelId);
          if (cancelled) return;
          if (farmRecord) {
            setParcel(toParcelDetailRecord(farmRecord));
            return;
          }
        }

        const lookupPromise = fetchParcelByIdRef.current(lookupId, {
          allowFallback: false,
          signal: controller.signal,
        });
        const data = await Promise.race([lookupPromise, deadline]);
        if (cancelled) return;
        if (!data) {
          const farmFallback = await resolveProvincialFarmByKeyOrName(parcelId);
          if (cancelled) return;
          if (farmFallback) {
            setParcel(toParcelDetailRecord(farmFallback));
            return;
          }
          setParcel(null);
          setError(
            'The requested parcel record could not be found in the live cadastre registry.'
          );
        } else {
          setParcel(data);
        }
      } catch (err: unknown) {
        if (cancelled) return;
        const isTimeout = err instanceof Error && err.message.includes('timed out');
        setParcel(null);
        setError(
          isTimeout
            ? 'The requested parcel record could not be found in the live cadastre registry.'
            : 'Unable to establish a secure connection to the spatial data source. Please verify your network or try again later.'
        );
      } finally {
        if (timeoutId !== undefined) clearTimeout(timeoutId);
        if (!cancelled) setIsLoading(false);
      }
    };

    void runLookup();

    return () => {
      cancelled = true;
      controller.abort();
      if (timeoutId !== undefined) clearTimeout(timeoutId);
    };
  }, [parcelId, retryTick, deadlineMs]);

  const officialRollValue = useMemo(() => extractOfficialRollValue(parcel), [parcel]);
  const hasInsufficientValuation = Boolean(parcel) && officialRollValue == null;

  const value = useMemo<ParcelDetailContextValue>(
    () => ({
      parcel,
      parcelId,
      isLoading,
      error,
      hasInsufficientValuation,
      officialRollValue,
      retry,
    }),
    [parcel, parcelId, isLoading, error, hasInsufficientValuation, officialRollValue, retry]
  );

  return (
    <ParcelDetailContext.Provider value={value}>
      {children}
    </ParcelDetailContext.Provider>
  );
};

/**
 * Reads the active parcel detail context. Throws if invoked outside ParcelDetailProvider.
 */
export function useParcelDetail(): ParcelDetailContextValue {
  const ctx = useContext(ParcelDetailContext);
  if (!ctx) {
    throw new Error('useParcelDetail must be used within a ParcelDetailProvider');
  }
  return ctx;
}

/**
 * Optional consumer hook for panels that support both ParcelDetailProvider
 * and standalone prop-driven rendering outside ParcelDetailPage.
 */
export function useOptionalParcelDetail(): ParcelDetailContextValue | null {
  return useContext(ParcelDetailContext);
}
