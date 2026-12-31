/**
 * ============================================================
 * FILE: src/services/commercial/commercialErfLookupClient.ts
 * PURPOSE:
 *   Pure HTTP client for GET /api/commercial/lookup/erf shared across
 *   public calculators (RatesCalculatorPanel, StrScreenerPage) and
 *   CommercialSnapshotCheckoutModal.
 *
 * RESPONSIBILITIES:
 *   - Build /api/commercial/lookup/erf query parameters with URLSearchParams
 *   - Optionally resolve the request URL via resolveApiUrl()
 *   - Guard against environments where global fetch is unavailable
 *   - Safely parse JSON response payloads without throwing on invalid JSON
 *   - Discriminate 409 ambiguous suburbs, 404 not-found error codes,
 *     503/non-OK failures, network errors, and 200 normalized parcel records
 *
 * ARCHITECTURE ROLE:
 *   Shared commercial cadastre lookup client consumed by
 *   useCommercialErfLookup and CommercialSnapshotCheckoutModal.
 *
 * KEY ELEMENTS:
 *   - NormalizedCommercialErfParcel
 *   - CommercialErfLookupOptions
 *   - CommercialErfLookupResult
 *   - lookupCommercialErf()
 *
 * DEPENDENCIES:
 *   - @/utils/apiConfig (resolveApiUrl)
 *
 * DATA FLOW:
 *   Input: erfNumber, optional suburb, optional useResolvedApiUrl
 *   Output: Discriminated CommercialErfLookupResult with normalized parcel
 *           fields and raw JSON payload
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted shared commercial Erf lookup client from
 *     RatesCalculatorPanel, StrScreenerPage, and CommercialSnapshotCheckoutModal.
 * ============================================================
 */

import { resolveApiUrl } from '@/utils/apiConfig';

export interface NormalizedCommercialErfParcel {
  erfNumber: string;
  suburb: string;
  zoning: string;
  extentM2: number | null;
  address: string;
}

export interface CommercialErfLookupOptions {
  erfNumber: string;
  suburb?: string;
  useResolvedApiUrl?: boolean;
}

export type CommercialErfLookupResult =
  | { kind: 'fetch_unavailable' }
  | {
      kind: 'ambiguous';
      status: 409;
      suburbs: string[];
      payload: Record<string, unknown>;
    }
  | {
      kind: 'not_found';
      status: 404;
      errorCode: string | null;
      errorMessage: string | null;
      payload: Record<string, unknown>;
    }
  | {
      kind: 'unavailable';
      status: number;
      errorCode: string | null;
      errorMessage: string | null;
      payload: Record<string, unknown>;
    }
  | {
      kind: 'network_error';
      error: unknown;
    }
  | {
      kind: 'ok';
      parcel: NormalizedCommercialErfParcel;
      payload: Record<string, unknown>;
    };

function extractNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

async function safeParseJsonPayload(response: Response): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await response.json();
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

export async function lookupCommercialErf(
  options: CommercialErfLookupOptions
): Promise<CommercialErfLookupResult> {
  if (typeof fetch !== 'function') {
    return { kind: 'fetch_unavailable' };
  }

  const erfQuery = options.erfNumber.trim();
  const suburbQuery = (options.suburb ?? '').trim();

  const params = new URLSearchParams({ erfNumber: erfQuery });
  if (suburbQuery) {
    params.set('suburb', suburbQuery);
  }

  const relativePath = `/api/commercial/lookup/erf?${params.toString()}`;
  const requestUrl = options.useResolvedApiUrl ? resolveApiUrl(relativePath) : relativePath;

  let response: Response;
  try {
    response = await fetch(requestUrl);
  } catch (error) {
    return { kind: 'network_error', error };
  }

  const payload = await safeParseJsonPayload(response);

  if (response.status === 409) {
    const suburbs = Array.isArray(payload.suburbs)
      ? payload.suburbs.filter(
          (item): item is string => typeof item === 'string' && item.trim().length > 0
        )
      : [];
    return {
      kind: 'ambiguous',
      status: 409,
      suburbs,
      payload,
    };
  }

  if (response.status === 404) {
    return {
      kind: 'not_found',
      status: 404,
      errorCode: extractNonEmptyString(payload.code),
      errorMessage: extractNonEmptyString(payload.error),
      payload,
    };
  }

  if (response.status === 503 || !response.ok) {
    return {
      kind: 'unavailable',
      status: response.status,
      errorCode: extractNonEmptyString(payload.code),
      errorMessage: extractNonEmptyString(payload.error),
      payload,
    };
  }

  const nextErf =
    typeof payload.erfNumber === 'string' && payload.erfNumber.trim()
      ? payload.erfNumber.trim()
      : erfQuery;
  const nextSuburb = typeof payload.suburb === 'string' ? payload.suburb.trim() : suburbQuery;
  const nextZoning = typeof payload.zoning === 'string' ? payload.zoning.trim() : '';
  const nextExtent =
    typeof payload.extentM2 === 'number' && Number.isFinite(payload.extentM2)
      ? payload.extentM2
      : null;
  const nextAddress = typeof payload.address === 'string' ? payload.address.trim() : '';

  return {
    kind: 'ok',
    parcel: {
      erfNumber: nextErf,
      suburb: nextSuburb,
      zoning: nextZoning,
      extentM2: nextExtent,
      address: nextAddress,
    },
    payload,
  };
}
