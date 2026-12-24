/**
 * ============================================================
 * FILE: src/services/permitwise/PermitFeasibilityService.ts
 * PURPOSE:
 *   Domain service for evaluating parcel zoning feasibility under CoCT DMS 2015,
 *   supporting tiered public/guest vs authenticated responses and land use
 *   intent matching.
 *
 * RESPONSIBILITIES:
 *   - Orchestrate zoning rules evaluation using dms2015RulesMatrix
 *   - Support guest view filtering (top 3 primary rights + sign-up paywall)
 *   - Deliver full statutory rights matrix (primary, additional, consent) for authenticated users
 *   - Integrate statutory advisory disclaimers
 *
 * ARCHITECTURE ROLE:
 *   Domain service in PermitWise module. Consumed by Express API endpoint
 *   GET /api/permitwise/parcels/:sg26/zoning-feasibility and Planning Drawer UI.
 *
 * KEY ELEMENTS:
 *   - PermitFeasibilityService (class)
 *   - filterForGuestView (utility function)
 *   - ZoningFeasibilityResponse (interface)
 *   - GuestZoningFeasibilityResponse (interface)
 *   - EvaluateZoningFeasibilityOptions (interface)
 *   - handleZoningFeasibilityRequest, FeasibilityRouteDeps, isValidSg26 (route boundary)
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix (getDmsZoningRules, DmsZoneRules, DmsUseEntry)
 *
 * DATA FLOW:
 *   Input: Parcel SG26, zoning code, optional extent and erf details
 *   Output: Structured statutory feasibility evaluation response
 *
 * CHANGE NOTES:
 *   - 2026-10-27: Zoning resolves explicit query value, then the injected parcel store, and
 *     otherwise returns 400 MISSING_PARCEL_FACTS — the former `|| 'SR1'` default fabricated a
 *     statutory zone for any caller that omitted one. Empty/whitespace query values no longer
 *     count as supplied, so they cannot bypass the store lookup.
 *   - 2026-10-14: Created for PBI-026 / FEAT-PERM-001.
 *   - 2026-10-15 (PBI-036): Removed mock-/test- token prefix fail-open bypass; unconfigured auth fails closed to guest view.
 *   - Malformed headers stay anonymous; only verified results with a nonempty uid
 *     unlock the authenticated response. Invalid verified results return 401.
 *
 * AI AGENT NOTES:
 *   - Never return un-filtered consent uses or additional uses in the guest view.
 * ============================================================
 */

import {
  getDmsZoningRules,
  type DmsZoneRules,
  type DmsUseEntry,
} from './dms2015RulesMatrix';

export interface EvaluateZoningFeasibilityOptions {
  sg26: string;
  zoningCode: string;
  erfNumber?: number;
  allotmentArea?: string;
  erfAreaSqm?: number;
}

export interface ZoningFeasibilityResponse {
  sg26: string;
  erfNumber?: number;
  allotmentArea?: string;
  erfAreaSqm?: number;
  baseZone: DmsZoneRules;
  primaryUses: DmsUseEntry[];
  additionalUses: DmsUseEntry[];
  consentUses: DmsUseEntry[];
  requiresAuthForFullMatrix: boolean;
  statutoryNotice: string;
  evaluatedAt: string;
}

export interface GuestZoningFeasibilityResponse {
  sg26: string;
  erfNumber?: number;
  allotmentArea?: string;
  erfAreaSqm?: number;
  baseZone: DmsZoneRules;
  primaryUses: DmsUseEntry[];
  additionalUses: DmsUseEntry[];
  consentUses: DmsUseEntry[];
  requiresAuthForFullMatrix: boolean;
  signUpCtaMessage: string;
  statutoryNotice: string;
  evaluatedAt: string;
}

export class PermitFeasibilityService {
  /**
   * Evaluates comprehensive zoning feasibility for a given parcel.
   */
  public evaluateZoningFeasibility(
    options: EvaluateZoningFeasibilityOptions
  ): ZoningFeasibilityResponse {
    const { sg26, zoningCode, erfNumber, allotmentArea, erfAreaSqm } = options;

    const baseZone = getDmsZoningRules(zoningCode);

    return {
      sg26,
      erfNumber,
      allotmentArea,
      erfAreaSqm,
      baseZone,
      primaryUses: baseZone.primaryUses,
      additionalUses: baseZone.additionalUses,
      consentUses: baseZone.consentUses,
      requiresAuthForFullMatrix: false,
      statutoryNotice:
        'Indicative statutory intelligence based on CoCT DMS 2015. Does not constitute a formal municipal zoning certificate or town planning advice.',
      evaluatedAt: new Date().toISOString(),
    };
  }
}

/**
 * Filters a full feasibility response into a restricted guest view with top 3 primary uses
 * and a sign-up call to action.
 */
export function filterForGuestView(
  response: ZoningFeasibilityResponse
): GuestZoningFeasibilityResponse {
  return {
    sg26: response.sg26,
    erfNumber: response.erfNumber,
    allotmentArea: response.allotmentArea,
    erfAreaSqm: response.erfAreaSqm,
    baseZone: response.baseZone,
    primaryUses: response.primaryUses.slice(0, 3),
    additionalUses: [],
    consentUses: [],
    requiresAuthForFullMatrix: true,
    signUpCtaMessage:
      'Sign in to unlock full statutory additional and consent use matrix with departure delta evaluation.',
    statutoryNotice: response.statutoryNotice,
    evaluatedAt: response.evaluatedAt,
  };
}

import type { Auth } from 'firebase-admin/auth';

export interface FeasibilityRouteDeps {
  verifyToken?: (token: string) => Promise<any>;
  adminAuth?: Auth | null;
  parcelsStore?: any[];
}

/**
 * Validates South African cadastre SG26 identifiers.
 */
export function isValidSg26(code: string): boolean {
  if (!code || typeof code !== 'string') return false;
  const clean = code.trim().toUpperCase();
  return /^[A-Z0-9]{18,26}$/.test(clean);
}

/**
 * Express route handler for GET /api/permitwise/parcels/:sg26/zoning-feasibility.
 */
export async function handleZoningFeasibilityRequest(
  req: {
    params: { sg26?: string };
    headers?: Record<string, string | string[] | undefined>;
    query?: Record<string, any>;
    auth?: { decodedToken?: { uid?: unknown }; identity?: unknown };
  },
  res: {
    status: (code: number) => any;
    json: (body: any) => any;
  },
  deps?: FeasibilityRouteDeps
): Promise<void> {
  try {
    const rawSg26 = req.params.sg26 || '';
    if (!isValidSg26(rawSg26)) {
      res.status(400).json({
        success: false,
        error:
          'Invalid SG26 cadastral key. Expected 18-26 alphanumeric characters (e.g. C01600070000102900000).',
        code: 'INVALID_SG26_CODE',
      });
      return;
    }

    const cleanSg26 = rawSg26.trim().toUpperCase();

    // Check authentication
    const authHeader = req.headers?.authorization ?? req.headers?.Authorization;
    const bearerToken = typeof authHeader === 'string'
      ? /^Bearer\s+(\S+)$/i.exec(authHeader.trim())?.[1]
      : undefined;

    const middlewareUid = req.auth?.decodedToken?.uid;
    let isAuthenticated = typeof middlewareUid === 'string' && !!middlewareUid.trim();
    if (!isAuthenticated && bearerToken) {
      try {
        if (deps?.verifyToken) {
          const user = await deps.verifyToken(bearerToken);
          if (typeof user?.uid !== 'string' || !user.uid.trim()) throw new Error('Invalid principal');
          isAuthenticated = true;
        } else if (deps?.adminAuth) {
          const decoded = await deps.adminAuth.verifyIdToken(bearerToken);
          if (typeof decoded?.uid !== 'string' || !decoded.uid.trim()) throw new Error('Invalid principal');
          isAuthenticated = true;
        } else {
          console.warn(
            '[PERMITWISE] Auth provider unconfigured for GET feasibility check; falling back to unauthenticated guest view.'
          );
          isAuthenticated = false;
        }
      } catch (_err) {
        res.status(401).json({
          success: false,
          error: 'Invalid or expired Bearer authentication token',
          code: 'UNAUTHENTICATED',
        });
        return;
      }
    }

    // Resolve parcel details from store if available.
    // An absent zoning code is never defaulted to a real DMS zone: fabricating a
    // statutory zone would mint rights that the municipal scheme map may not grant.
    const queryZoning = ((req.query?.zoning as string) || '').trim();
    const queryZoningCode = ((req.query?.zoningCode as string) || '').trim();
    let zoningCode: string | undefined = queryZoning || queryZoningCode || undefined;
    let erfNumber: number | undefined;
    let allotmentArea: string | undefined;
    let erfAreaSqm: number | undefined;

    if (deps?.parcelsStore && Array.isArray(deps.parcelsStore)) {
      const match = deps.parcelsStore.find(
        (p: any) =>
          p.id === cleanSg26 ||
          p.sg26Code === cleanSg26 ||
          cleanSg26.includes(String(p.erfNumber))
      );
      if (match) {
        if (!zoningCode) {
          zoningCode = match.zoning || match.zoningCategory || zoningCode;
        }
        erfNumber = match.erfNumber ? Number(match.erfNumber) : undefined;
        allotmentArea = match.suburb || match.allotmentArea;
        erfAreaSqm = match.areaSqm ? Number(match.areaSqm) : undefined;
      }
    }

    if (!zoningCode || !zoningCode.trim()) {
      res.status(400).json({
        success: false,
        code: 'MISSING_PARCEL_FACTS',
        error: `Zoning code for parcel "${cleanSg26}" is not available. Supply a zoning code explicitly, or select a parcel indexed with a DMS zoning code.`,
      });
      return;
    }

    const service = new PermitFeasibilityService();
    const fullResponse = service.evaluateZoningFeasibility({
      sg26: cleanSg26,
      zoningCode,
      erfNumber,
      allotmentArea,
      erfAreaSqm,
    });

    if (isAuthenticated) {
      res.json({
        success: true,
        ...fullResponse,
      });
    } else {
      res.json({
        success: true,
        ...filterForGuestView(fullResponse),
      });
    }
  } catch (err: any) {
    res.status(500).json({
      success: false,
      error: err?.message || 'Zoning feasibility evaluation failed',
      code: 'INTERNAL_ERROR',
    });
  }
}
