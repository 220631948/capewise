/**
 * ============================================================
 * FILE: src/server/commercial/coctClearanceGuard.ts
 * PURPOSE:
 *   Shared fail-closed server-side guard enforcing the compile-time
 *   COCT_COMMERCIAL_CLEARANCE_APPROVED flag across commercial dossier
 *   lookup, checkout, webhook fulfillment, and concierge fulfillment routes.
 *
 * RESPONSIBILITIES:
 *   - Read COCT_COMMERCIAL_CLEARANCE_APPROVED from src/config/complianceFlags.ts
 *     with no environment variable override
 *   - Return HTTP 403 with code COCT_CLEARANCE_PENDING whenever clearance is false
 *   - Provide an Express middleware and direct assertion helper for non-HTTP callers
 *
 * ARCHITECTURE ROLE:
 *   Server-side compliance guard mounted in server.ts on commercial routes that
 *   query or redistribute City of Cape Town cadastral data for paid outputs.
 *
 * KEY ELEMENTS:
 *   - COCT_CLEARANCE_PENDING_CODE
 *   - COCT_CLEARANCE_PENDING_MESSAGE
 *   - isCoctCommercialClearanceApproved
 *   - requireCoctCommercialClearance
 *   - assertCoctCommercialClearance
 *
 * DEPENDENCIES:
 *   - express (Request, Response, NextFunction types)
 *   - ../../config/complianceFlags (COCT_COMMERCIAL_CLEARANCE_APPROVED)
 *
 * DATA FLOW:
 *   Input:  Incoming Express request on a commercial route
 *   Output: HTTP 403 JSON { error, code: 'COCT_CLEARANCE_PENDING' } when false,
 *           or next() when clearance is approved
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to enforce fail-closed CoCT commercial clearance guard.
 *
 * AI AGENT NOTES:
 *   - Never add a process.env override to bypass COCT_COMMERCIAL_CLEARANCE_APPROVED.
 *   - Changing clearance requires a reviewed code edit to src/config/complianceFlags.ts
 *     after written municipal approval is received.
 * ============================================================
 */

import type { NextFunction, Request, Response } from 'express';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../../config/complianceFlags.js';

export const COCT_CLEARANCE_PENDING_CODE = 'COCT_CLEARANCE_PENDING' as const;

export const COCT_CLEARANCE_PENDING_MESSAGE =
  'Paid commercial dossiers using City of Cape Town cadastral data are currently unavailable while written municipal commercial clearance is pending.' as const;

export function isCoctCommercialClearanceApproved(): boolean {
  return Boolean(COCT_COMMERCIAL_CLEARANCE_APPROVED);
}

export function requireCoctCommercialClearance(
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (!isCoctCommercialClearanceApproved()) {
    res.status(403).json({
      error: COCT_CLEARANCE_PENDING_MESSAGE,
      code: COCT_CLEARANCE_PENDING_CODE,
    });
    return;
  }
  next();
}

export function assertCoctCommercialClearance(
  approved: boolean = COCT_COMMERCIAL_CLEARANCE_APPROVED,
): void {
  if (approved !== true) {
    throw new Error(`${COCT_CLEARANCE_PENDING_CODE}: ${COCT_CLEARANCE_PENDING_MESSAGE}`);
  }
}
