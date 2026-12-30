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
 *   - ./sg26 (isValidSg26)
 *   - ./permitwiseRouteAuth (resolvePermitwiseRouteAuth)
 *   - ./permitwiseRouteHelpers (validatePermitwiseSg26Param, findParcelInStore, sendMissingParcelFactsResponse)
 *
 * DATA FLOW:
 *   Input: Parcel SG26, zoning code, optional extent and erf details
 *   Output: Structured statutory feasibility evaluation response
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Updated filterForGuestView to return a bounded Second dwelling
 *     additional-use preview when present on SR1 or SR2 parcels while keeping
 *     all other additionalUses, all consentUses, and requiresAuthForFullMatrix: true unchanged.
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
 *   - Never return un-filtered consent uses or non-second-dwelling additional uses in the guest view.
 * ============================================================
 */

import {
  getDmsZoningRules,
  type DmsZoneRules,
  type DmsUseEntry,
} from './dms2015RulesMatrix';
import { isValidSg26 } from './sg26';
import { resolvePermitwiseRouteAuth, type PermitwiseVerifiedPrincipal } from './permitwiseRouteAuth';
import {
  validatePermitwiseSg26Param,
  findParcelInStore,
  sendMissingParcelFactsResponse,
  type PermitwiseParcelRecord,
} from './permitwiseRouteHelpers';

export { isValidSg26 };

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
 * Filters a full feasibility response into a restricted guest view with top 3 primary uses,
 * a bounded Second dwelling additional-use preview when present on SR1/SR2 parcels,
 * and a sign-up call to action.
 */
export function filterForGuestView(
  response: ZoningFeasibilityResponse
): GuestZoningFeasibilityResponse {
  const isSingleResidential =
    response.baseZone.code === 'SR1' || response.baseZone.code === 'SR2';
  const boundedAdditionalUses = isSingleResidential
    ? response.additionalUses
        .filter((entry) => entry.useName.trim().toLowerCase() === 'second dwelling')
        .slice(0, 1)
    : [];

  return {
    sg26: response.sg26,
    erfNumber: response.erfNumber,
    allotmentArea: response.allotmentArea,
    erfAreaSqm: response.erfAreaSqm,
    baseZone: response.baseZone,
    primaryUses: response.primaryUses.slice(0, 3),
    additionalUses: boundedAdditionalUses,
    consentUses: [],
    requiresAuthForFullMatrix: true,
    signUpCtaMessage:
      'Sign in to unlock full statutory additional and consent use matrix with departure delta evaluation.',
    statutoryNotice: response.statutoryNotice,
    evaluatedAt: response.evaluatedAt,
  };
}

import type { Auth } from 'firebase-admin/auth';

export interface FeasibilityParcelRecord {
  id?: unknown;
  sg26Code?: unknown;
  sg26?: unknown;
  erfNumber?: unknown;
  zoning?: string;
  zoningCategory?: string;
  suburb?: string;
  allotmentArea?: string;
  areaSqm?: number | string;
  properties?: {
    SG26?: unknown;
    [key: string]: unknown;
  };
}

export interface FeasibilityRouteDeps {
  verifyToken?: (token: string) => Promise<PermitwiseVerifiedPrincipal | null | undefined>;
  adminAuth?: Auth | null;
  parcelsStore?: readonly FeasibilityParcelRecord[];
}

/**
 * Express route handler for GET /api/permitwise/parcels/:sg26/zoning-feasibility.
 */
export async function handleZoningFeasibilityRequest(
  req: {
    params: { sg26?: string };
    headers?: Record<string, string | string[] | undefined>;
    query?: Record<string, unknown>;
    auth?: { decodedToken?: { uid?: unknown }; identity?: unknown };
  },
  res: {
    status: (code: number) => { json: (body: Record<string, unknown>) => unknown };
    json: (body: Record<string, unknown>) => unknown;
  },
  deps?: FeasibilityRouteDeps
): Promise<void> {
  try {
    const sg26Result = validatePermitwiseSg26Param(req, res);
    if (!sg26Result.ok) return;
    const cleanSg26 = sg26Result.sg26;

    // Check authentication (optional guest-fallback mode)
    const auth = await resolvePermitwiseRouteAuth(req, res, deps, {
      mode: 'optional',
      unconfiguredGuestWarning:
        '[PERMITWISE] Auth provider unconfigured for GET feasibility check; falling back to unauthenticated guest view.',
    });
    if (!auth.ok) return;
    const isAuthenticated = auth.authenticated;

    // Resolve parcel details from store if available.
    // An absent zoning code is never defaulted to a real DMS zone: fabricating a
    // statutory zone would mint rights that the municipal scheme map may not grant.
    const queryZoning = ((req.query?.zoning as string) || '').trim();
    const queryZoningCode = ((req.query?.zoningCode as string) || '').trim();
    let zoningCode: string | undefined = queryZoning || queryZoningCode || undefined;
    let erfNumber: number | undefined;
    let allotmentArea: string | undefined;
    let erfAreaSqm: number | undefined;

    const match = findParcelInStore(
      deps?.parcelsStore as readonly PermitwiseParcelRecord[] | undefined,
      cleanSg26,
      'legacyErfFallback'
    );
    if (match) {
      if (!zoningCode) {
        const matchZoning =
          (typeof match.zoning === 'string' && match.zoning) ||
          (typeof match.zoningCategory === 'string' && match.zoningCategory) ||
          undefined;
        zoningCode = matchZoning || zoningCode;
      }
      erfNumber = match.erfNumber ? Number(match.erfNumber) : undefined;
      allotmentArea =
        (typeof match.suburb === 'string' && match.suburb) ||
        (typeof match.allotmentArea === 'string' && match.allotmentArea) ||
        undefined;
      erfAreaSqm = match.areaSqm ? Number(match.areaSqm) : undefined;
    }

    if (!zoningCode || !zoningCode.trim()) {
      sendMissingParcelFactsResponse(
        res,
        `Zoning code for parcel "${cleanSg26}" is not available. Supply a zoning code explicitly, or select a parcel indexed with a DMS zoning code.`
      );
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
  } catch (err: unknown) {
    res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : 'Zoning feasibility evaluation failed',
      code: 'INTERNAL_ERROR',
    });
  }
}
