/**
 * ============================================================
 * FILE: src/services/permitwise/permitwiseSg26ParcelMiddleware.ts
 * PURPOSE:
 *   Composable Express middleware factory and shared route helpers for
 *   validating SG26 cadastral identifiers, preloading parcel records from
 *   parcelsStore into res.locals.permitwise, and formatting MISSING_PARCEL_FACTS
 *   error responses across PermitWise Express endpoints.
 *
 * RESPONSIBILITIES:
 *   - Validate req.params.sg26 via canonical isValidSg26 (with opt-in WCGP-* demo IDs)
 *   - Normalize valid SG26 strings with normalizeSg26 and attach res.locals.permitwise
 *   - Return route-specific HTTP 400 JSON payloads and short-circuit next() on invalid SG26
 *   - Support all four parcel lookup predicates via parcelMatchMode
 *   - Support conditional parcel lookup skipping via skipParcelLookupWhen
 *   - Provide shared getPermitwiseSg26Locals and sendMissingParcelFacts helpers
 *
 * ARCHITECTURE ROLE:
 *   Shared Express routing-boundary middleware mounted on the five PermitWise
 *   endpoints in server.ts and consumed by PermitFeasibilityService,
 *   DepartureDeltaService, StatutoryHardBlockerService,
 *   ConsentPrerequisiteService, and OpportunityScoringService.
 *
 * KEY ELEMENTS:
 *   - PermitwiseParcelMatchMode (type)
 *   - PermitwiseSg26ParcelLocals (interface)
 *   - PermitwiseSg26ParcelMiddlewareOptions (interface)
 *   - findPermitwiseParcel (function)
 *   - createPermitwiseSg26ParcelMiddleware (function)
 *   - getPermitwiseSg26Locals (function)
 *   - sendMissingParcelFacts (function)
 *
 * DEPENDENCIES:
 *   - express (type-only Request, Response, NextFunction, RequestHandler imports)
 *   - ./sg26 (isValidSg26, normalizeSg26)
 *
 * DATA FLOW:
 *   Input: Express req/res/next and per-route middleware configuration options
 *   Output: Populates res.locals.permitwise = { sg26, parcel? } and calls next(),
 *           or writes HTTP 400 error JSON directly without calling next()
 *
 * CHANGE NOTES:
 *   - Preserves all four parcel matching modes (legacyErfFallback, exactSpatial,
 *     caseInsensitiveCore, caseInsensitiveFull) and exact per-route 400 contracts.
 *   - Omits the optional `parcel` property when no parcel is matched so objects
 *     never carry explicit `undefined` values.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of top-level Firebase or server initialization so
 *     Node unit tests can import and exercise it without credentials.
 *   - Do not enable allowDemoFixtureId by default; only opportunity-eval opts in.
 * ============================================================
 */

import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { isValidSg26, normalizeSg26 } from './sg26';

export type PermitwiseParcelMatchMode =
  | 'legacyErfFallback'
  | 'exactSpatial'
  | 'caseInsensitiveCore'
  | 'caseInsensitiveFull';

export interface PermitwiseSg26ParcelLocals {
  sg26: string;
  parcel?: unknown;
}

export interface PermitwiseSg26ParcelResponse {
  locals?: {
    permitwise?: PermitwiseSg26ParcelLocals;
    [key: string]: unknown;
  };
  status: (code: number) => {
    json: (body: Record<string, unknown>) => unknown;
  };
  json?: (body: Record<string, unknown>) => unknown;
}

export interface PermitwiseSg26ParcelMiddlewareOptions {
  /** Allow synthetic Western Cape demo fixture IDs matching /^WCGP-\d+$/i. Defaults to false. */
  allowDemoFixtureId?: boolean;
  /** Include `success: false` in the HTTP 400 invalid-SG26 JSON body. Defaults to true. */
  includeSuccessField?: boolean;
  /** Error `code` returned on HTTP 400 invalid SG26. Defaults to 'INVALID_SG26_CODE'. */
  invalidSg26Code?: string;
  /** Error `error` message or formatter receiving raw req.params.sg26. */
  invalidSg26Error?: string | ((rawSg26: string) => string);
  /** Parcel records store (array or lazy getter) searched when lookup is enabled. */
  parcelsStore?: readonly unknown[] | (() => readonly unknown[] | undefined);
  /** Parcel matching predicate mode. Defaults to 'legacyErfFallback'. */
  parcelMatchMode?: PermitwiseParcelMatchMode;
  /** Optional predicate; when returning true, skips parcelsStore lookup for this request. */
  skipParcelLookupWhen?: (req: Request) => boolean;
}

export const DEFAULT_INVALID_SG26_CODE = 'INVALID_SG26_CODE';
export const DEFAULT_INVALID_SG26_ERROR =
  'Invalid SG26 cadastral key. Expected 18-26 alphanumeric characters (e.g. C01600070000102900000).';

/**
 * Resolves a parcel record from `parcelsStore` using one of the four PermitWise
 * route matching predicates.
 */
export function findPermitwiseParcel(
  parcelsStore: readonly unknown[] | undefined,
  normalizedSg26: string,
  mode: PermitwiseParcelMatchMode
): unknown | undefined {
  if (!parcelsStore || !Array.isArray(parcelsStore) || !normalizedSg26) {
    return undefined;
  }

  switch (mode) {
    case 'legacyErfFallback':
      return parcelsStore.find((raw: unknown) => {
        if (!raw || typeof raw !== 'object') return false;
        const p = raw as Record<string, unknown>;
        return (
          p.id === normalizedSg26 ||
          p.sg26Code === normalizedSg26 ||
          (p.erfNumber !== undefined &&
            p.erfNumber !== null &&
            normalizedSg26.includes(String(p.erfNumber)))
        );
      });

    case 'exactSpatial':
      return parcelsStore.find((raw: unknown) => {
        if (!raw || typeof raw !== 'object') return false;
        const p = raw as Record<string, unknown>;
        const props =
          p.properties && typeof p.properties === 'object'
            ? (p.properties as Record<string, unknown>)
            : undefined;
        return (
          p.sg26 === normalizedSg26 ||
          p.id === normalizedSg26 ||
          props?.SG26 === normalizedSg26
        );
      });

    case 'caseInsensitiveCore':
      return parcelsStore.find((raw: unknown) => {
        if (!raw || typeof raw !== 'object') return false;
        const p = raw as Record<string, unknown>;
        return (
          (Boolean(p.sg26Code) &&
            String(p.sg26Code).trim().toUpperCase() === normalizedSg26) ||
          (Boolean(p.id) &&
            String(p.id).trim().toUpperCase() === normalizedSg26) ||
          (Boolean(p.sg26) &&
            String(p.sg26).trim().toUpperCase() === normalizedSg26)
        );
      });

    case 'caseInsensitiveFull':
      return parcelsStore.find((raw: unknown) => {
        if (!raw || typeof raw !== 'object') return false;
        const p = raw as Record<string, unknown>;
        const props =
          p.properties && typeof p.properties === 'object'
            ? (p.properties as Record<string, unknown>)
            : undefined;
        const idUpper = typeof p.id === 'string' ? p.id.toUpperCase() : undefined;
        const sg26CodeUpper =
          typeof p.sg26Code === 'string' ? p.sg26Code.toUpperCase() : undefined;
        const sg26Upper = typeof p.sg26 === 'string' ? p.sg26.toUpperCase() : undefined;
        const propsSg26Upper =
          typeof props?.SG26 === 'string' ? props.SG26.toUpperCase() : undefined;
        return (
          idUpper === normalizedSg26 ||
          sg26CodeUpper === normalizedSg26 ||
          sg26Upper === normalizedSg26 ||
          propsSg26Upper === normalizedSg26
        );
      });
  }
}

/**
 * Express middleware factory that validates `req.params.sg26`, normalizes it,
 * optionally resolves a parcel record from `parcelsStore`, and attaches
 * `{ sg26, parcel? }` to `res.locals.permitwise`.
 */
export function createPermitwiseSg26ParcelMiddleware(
  options: PermitwiseSg26ParcelMiddlewareOptions = {}
): RequestHandler {
  const allowDemoFixtureId = options.allowDemoFixtureId ?? false;
  const includeSuccessField = options.includeSuccessField ?? true;
  const invalidSg26Code = options.invalidSg26Code ?? DEFAULT_INVALID_SG26_CODE;
  const invalidSg26Error = options.invalidSg26Error ?? DEFAULT_INVALID_SG26_ERROR;
  const parcelMatchMode = options.parcelMatchMode ?? 'legacyErfFallback';

  return (req: Request, res: Response, next: NextFunction): void => {
    const rawParam = req.params?.sg26;
    const rawSg26 = typeof rawParam === 'string' ? rawParam : '';

    if (!isValidSg26(rawSg26, { allowDemoFixtureId })) {
      const errorMessage =
        typeof invalidSg26Error === 'function'
          ? invalidSg26Error(rawSg26)
          : invalidSg26Error;
      const body: Record<string, unknown> = includeSuccessField
        ? {
            success: false,
            code: invalidSg26Code,
            error: errorMessage,
          }
        : {
            error: errorMessage,
            code: invalidSg26Code,
          };
      res.status(400).json(body);
      return;
    }

    const cleanSg26 = normalizeSg26(rawSg26);
    const shouldSkipLookup = options.skipParcelLookupWhen?.(req) ?? false;
    const resolvedStore =
      typeof options.parcelsStore === 'function'
        ? options.parcelsStore()
        : options.parcelsStore;
    const parcel = shouldSkipLookup
      ? undefined
      : findPermitwiseParcel(resolvedStore, cleanSg26, parcelMatchMode);

    const permitwiseLocals: PermitwiseSg26ParcelLocals = { sg26: cleanSg26 };
    if (parcel !== undefined) {
      permitwiseLocals.parcel = parcel;
    }

    if (!res.locals) {
      res.locals = {};
    }
    res.locals.permitwise = permitwiseLocals;
    next();
  };
}

/**
 * Reads pre-validated SG26 and optional preloaded parcel state populated by
 * `createPermitwiseSg26ParcelMiddleware`. Fails closed with HTTP 500 when a
 * handler is invoked without running the middleware first.
 */
export function getPermitwiseSg26Locals(
  res: PermitwiseSg26ParcelResponse,
  options?: { includeSuccessField?: boolean }
): PermitwiseSg26ParcelLocals | null {
  const permitwise = res.locals?.permitwise;
  if (permitwise && typeof permitwise.sg26 === 'string' && permitwise.sg26.length > 0) {
    return permitwise;
  }

  const includeSuccessField = options?.includeSuccessField ?? true;
  const body: Record<string, unknown> = includeSuccessField
    ? {
        success: false,
        code: 'SG26_MIDDLEWARE_REQUIRED',
        error: 'PermitWise SG26/parcel middleware must run before this route handler.',
      }
    : {
        error: 'PermitWise SG26/parcel middleware must run before this route handler.',
        code: 'SG26_MIDDLEWARE_REQUIRED',
      };
  res.status(500).json(body);
  return null;
}

/**
 * Sends the standard PermitWise HTTP 400 `MISSING_PARCEL_FACTS` response.
 */
export function sendMissingParcelFacts(
  res: PermitwiseSg26ParcelResponse,
  sg26: string,
  errorMessage?: string
): void {
  const message =
    errorMessage ??
    `Zoning code for parcel "${sg26}" is not available. Supply a zoning code explicitly, or select a parcel indexed with a DMS zoning code.`;
  res.status(400).json({
    success: false,
    code: 'MISSING_PARCEL_FACTS',
    error: message,
  });
}
