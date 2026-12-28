/**
 * ============================================================
 * FILE: src/server/commercial/commercialClearancePolicy.ts
 * PURPOSE:
 *   Central commercial clearance policy enforcing COCT_COMMERCIAL_CLEARANCE_APPROVED
 *   across commercial erf lookup, checkout, payment webhook, and concierge
 *   fulfillment endpoints.
 *
 * RESPONSIBILITIES:
 *   - Reject TIER_2_FEASIBILITY requests with COCT_CLEARANCE_PENDING (HTTP 403)
 *     whenever COCT_COMMERCIAL_CLEARANCE_APPROVED is false.
 *   - Route TIER_1_FACTUAL parcel lookups exclusively through lookupCsgNsdiErf
 *     with zero calls to lookupLiveCoctErf while municipal clearance is false.
 *   - Provide a single normalized parcel lookup contract shared by server.ts
 *     and automated tests.
 *
 * ARCHITECTURE ROLE:
 *   Server-side policy layer imported by server.ts and commercial tests.
 *
 * KEY ELEMENTS:
 *   - COCT_CLEARANCE_PENDING_CODE
 *   - COCT_CLEARANCE_PENDING_MESSAGE
 *   - isTier2BlockedByClearance
 *   - resolveCommercialParcelLookup
 *
 * DEPENDENCIES:
 *   - ../../config/complianceFlags (COCT_COMMERCIAL_CLEARANCE_APPROVED)
 *   - ./coctErfLookupService (lookupLiveCoctErf, LiveCoctParcelRecord, CoctLookupOptions)
 *   - ./csgNsdiCadastreLookupService (lookupCsgNsdiErf, CsgNsdiParcelRecord, CsgNsdiLookupOptions)
 *
 * DATA FLOW:
 *   Input: erfNumber, suburb, clearance flag, optional lookup implementations
 *   Output: CommercialParcelLookupResult (found | ambiguous | not_found | not_found_in_suburb)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created commercial clearance policy enforcing
 *     COCT_COMMERCIAL_CLEARANCE_APPROVED and CSG/NSDI Tier 1 fallback routing.
 * ============================================================
 */

import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../../config/complianceFlags.js';
import {
  lookupLiveCoctErf,
  type CoctLookupOptions,
  type LiveCoctParcelRecord,
} from './coctErfLookupService.js';
import {
  lookupCsgNsdiErf,
  type CsgNsdiLookupOptions,
  type CsgNsdiParcelRecord,
} from './csgNsdiCadastreLookupService.js';

export const COCT_CLEARANCE_PENDING_CODE = 'COCT_CLEARANCE_PENDING' as const;

export const COCT_CLEARANCE_PENDING_MESSAGE =
  'Tier 2 feasibility dossiers require written City of Cape Town commercial data clearance (currently pending). Tier 1 factual snapshots compiled from cleared CSG/NSDI national cadastre sources remain available.';

export type CommercialParcelRecord =
  | (LiveCoctParcelRecord & { clearanceMode: 'COCT_CLEARED' })
  | (CsgNsdiParcelRecord & { clearanceMode: 'CSG_NSDI_TIER_1_FALLBACK' });

export type CommercialParcelLookupResult =
  | { status: 'found'; parcel: CommercialParcelRecord }
  | { status: 'ambiguous'; suburbs: string[] }
  | { status: 'not_found' }
  | { status: 'not_found_in_suburb' };

export interface ResolveCommercialParcelLookupOptions {
  clearanceApproved?: boolean;
  coctLookup?: typeof lookupLiveCoctErf;
  csgNsdiLookup?: typeof lookupCsgNsdiErf;
  coctOptions?: CoctLookupOptions;
  csgNsdiOptions?: CsgNsdiLookupOptions;
}

/**
 * Returns true when a requested dossier profile is blocked because municipal
 * commercial clearance has not yet been approved.
 */
export function isTier2BlockedByClearance(
  profile: string | undefined | null,
  clearanceApproved: boolean = COCT_COMMERCIAL_CLEARANCE_APPROVED
): boolean {
  if (clearanceApproved) return false;
  return String(profile || '').trim().toUpperCase() === 'TIER_2_FEASIBILITY';
}

/**
 * Resolves a commercial parcel lookup using ONLY the cleared CSG/NSDI national
 * cadastre adapter when COCT_COMMERCIAL_CLEARANCE_APPROVED is false.
 * Emits zero calls to lookupLiveCoctErf while clearance is false.
 */
export async function resolveCommercialParcelLookup(
  erfNumber: string,
  suburb?: string,
  options?: ResolveCommercialParcelLookupOptions
): Promise<CommercialParcelLookupResult> {
  const clearanceApproved = options?.clearanceApproved ?? COCT_COMMERCIAL_CLEARANCE_APPROVED;

  if (!clearanceApproved) {
    const csgLookup = options?.csgNsdiLookup ?? lookupCsgNsdiErf;
    const result = await csgLookup(erfNumber, suburb, options?.csgNsdiOptions);
    if (result.status !== 'found') {
      return result;
    }
    return {
      status: 'found',
      parcel: {
        ...result.parcel,
        clearanceMode: 'CSG_NSDI_TIER_1_FALLBACK',
      },
    };
  }

  const coctLookup = options?.coctLookup ?? lookupLiveCoctErf;
  const result = await coctLookup(erfNumber, suburb, options?.coctOptions);
  if (result.status !== 'found') {
    return result;
  }
  return {
    status: 'found',
    parcel: {
      ...result.parcel,
      clearanceMode: 'COCT_CLEARED',
    },
  };
}
