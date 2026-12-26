/**
 * ============================================================
 * FILE: src/services/permitwise/permitwiseRouteHelpers.ts
 * PURPOSE:
 *   Shared SG26 route parameter validation, parcelsStore lookup, and
 *   MISSING_PARCEL_FACTS error response helpers for PermitWise Express
 *   route handlers.
 *
 * RESPONSIBILITIES:
 *   - Validate req.params.sg26 via canonical isValidSg26 with per-route
 *     options (demo fixture IDs, success field, error code, message/formatter)
 *   - Look up parcel records in injected parcelsStore arrays using explicit,
 *     route-preserving match predicates
 *   - Format standardized HTTP 400 MISSING_PARCEL_FACTS responses with
 *     caller-configured error messages
 *
 * ARCHITECTURE ROLE:
 *   Shared route-boundary helper module consumed by PermitFeasibilityService,
 *   DepartureDeltaService, StatutoryHardBlockerService,
 *   ConsentPrerequisiteService, and OpportunityScoringService.
 *
 * KEY ELEMENTS:
 *   - PermitwiseRouteJsonResponse, PermitwiseSg26Request
 *   - PermitwiseSg26ValidationOptions, PermitwiseSg26ValidationResult
 *   - PermitwiseParcelMatchMode, PermitwiseParcelRecord
 *   - validatePermitwiseSg26Param
 *   - findParcelInStore
 *   - sendMissingParcelFactsResponse
 *
 * DEPENDENCIES:
 *   - ./sg26 (isValidSg26, normalizeSg26)
 *
 * DATA FLOW:
 *   Input: Route req/res objects, parcelsStore arrays, normalized/raw SG26 keys,
 *          and per-route options
 *   Output: Discriminated SG26 validation result, matched parcel record, or
 *           HTTP 400 JSON error response
 *
 * CHANGE NOTES:
 *   - Mirrors the options-driven pattern established in permitwiseRouteAuth.ts
 *     so all five PermitWise handlers preserve their exact HTTP contracts.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of top-level Firebase or Express runtime
 *     initialization so Node unit tests can import it without credentials.
 *   - Do not unify divergent per-route error codes or parcel matching modes
 *     without explicit contract migration approval.
 * ============================================================
 */

import { isValidSg26, normalizeSg26 } from './sg26';

export interface PermitwiseRouteJsonResponse {
  status: (code: number) => {
    json: (body: Record<string, unknown>) => unknown;
  };
}

export interface PermitwiseSg26Request {
  params?: {
    sg26?: string;
  };
}

export interface PermitwiseSg26ValidationOptions {
  /** Allow synthetic Western Cape demo fixture IDs (/^WCGP-\d+$/i). Defaults to false. */
  allowDemoFixtureId?: boolean;
  /** Whether to include `success: false` in the HTTP 400 JSON body. Defaults to true. */
  includeSuccessField?: boolean;
  /** Machine-readable error code for HTTP 400 responses. Defaults to 'INVALID_SG26_CODE'. */
  code?: string;
  /** Static error message or formatter receiving the raw SG26 parameter value. */
  error?: string | ((rawSg26: string) => string);
}

export type PermitwiseSg26ValidationResult =
  | { ok: true; sg26: string }
  | { ok: false };

export type PermitwiseParcelMatchMode =
  | 'legacyErfFallback'
  | 'exactSpatial'
  | 'caseInsensitiveCore'
  | 'caseInsensitiveFull';

export interface PermitwiseParcelRecord {
  id?: unknown;
  sg26Code?: unknown;
  sg26?: unknown;
  erfNumber?: unknown;
  properties?: {
    SG26?: unknown;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

const DEFAULT_INVALID_SG26_CODE = 'INVALID_SG26_CODE';
const DEFAULT_INVALID_SG26_ERROR =
  'Invalid SG26 cadastral key. Expected 18-26 alphanumeric characters (e.g. C01600070000102900000).';

/**
 * Reads `req.params?.sg26`, validates it with canonical `isValidSg26`, and
 * either returns `{ ok: true, sg26 }` (normalized) or writes the configured
 * HTTP 400 JSON error response and returns `{ ok: false }`.
 */
export function validatePermitwiseSg26Param(
  req: PermitwiseSg26Request,
  res: PermitwiseRouteJsonResponse,
  options?: PermitwiseSg26ValidationOptions
): PermitwiseSg26ValidationResult {
  const rawSg26 = typeof req.params?.sg26 === 'string' ? req.params.sg26 : '';
  const allowDemoFixtureId = options?.allowDemoFixtureId ?? false;

  if (!isValidSg26(rawSg26, { allowDemoFixtureId })) {
    const includeSuccessField = options?.includeSuccessField ?? true;
    const code = options?.code ?? DEFAULT_INVALID_SG26_CODE;
    const errorMessage =
      typeof options?.error === 'function'
        ? options.error(rawSg26)
        : (options?.error ?? DEFAULT_INVALID_SG26_ERROR);

    const body: Record<string, unknown> = includeSuccessField
      ? { success: false, error: errorMessage, code }
      : { error: errorMessage, code };

    res.status(400).json(body);
    return { ok: false };
  }

  return { ok: true, sg26: normalizeSg26(rawSg26) };
}

/**
 * Searches an injected `parcelsStore` array for a parcel matching `sg26` using
 * an explicit, route-preserving matching mode.
 */
export function findParcelInStore<T extends PermitwiseParcelRecord = PermitwiseParcelRecord>(
  parcelsStore: readonly T[] | undefined | null,
  sg26: string | undefined,
  mode: PermitwiseParcelMatchMode
): T | undefined {
  if (!parcelsStore || !Array.isArray(parcelsStore)) {
    return undefined;
  }

  const targetSg = normalizeSg26(sg26 ?? '');
  if (!targetSg) {
    return undefined;
  }

  switch (mode) {
    case 'legacyErfFallback':
      return parcelsStore.find(
        (p) =>
          Boolean(p) &&
          (p.id === targetSg ||
            p.sg26Code === targetSg ||
            targetSg.includes(String(p.erfNumber)))
      );

    case 'exactSpatial':
      return parcelsStore.find(
        (p) =>
          Boolean(p) &&
          (p.sg26 === targetSg ||
            p.id === targetSg ||
            p.properties?.SG26 === targetSg)
      );

    case 'caseInsensitiveCore':
      return parcelsStore.find(
        (p) =>
          Boolean(p) &&
          ((Boolean(p.sg26Code) && normalizeSg26(String(p.sg26Code)) === targetSg) ||
            (Boolean(p.id) && normalizeSg26(String(p.id)) === targetSg) ||
            (Boolean(p.sg26) && normalizeSg26(String(p.sg26)) === targetSg))
      );

    case 'caseInsensitiveFull':
      return parcelsStore.find(
        (p) =>
          Boolean(p) &&
          ((typeof p.id === 'string' && p.id.toUpperCase() === targetSg) ||
            (typeof p.sg26Code === 'string' && p.sg26Code.toUpperCase() === targetSg) ||
            (typeof p.sg26 === 'string' && p.sg26.toUpperCase() === targetSg) ||
            (typeof p.properties?.SG26 === 'string' &&
              p.properties.SG26.toUpperCase() === targetSg))
      );
  }
}

/**
 * Sends a standardized HTTP 400 `MISSING_PARCEL_FACTS` response with
 * `success: false` and a caller-configured error message.
 */
export function sendMissingParcelFactsResponse(
  res: PermitwiseRouteJsonResponse,
  error: string
): void {
  res.status(400).json({
    success: false,
    code: 'MISSING_PARCEL_FACTS',
    error,
  });
}
