/**
 * ============================================================
 * FILE: src/lib/comparableEvidenceValidation.ts
 * PURPOSE:
 *   Pure validation helpers for user-supplied MPRA Section 49
 *   comparable sales evidence rows and Section 49 export gating.
 *
 * RESPONSIBILITIES:
 *   - Validate individual comparable sales records (Erf number,
 *     address, sale date, extent, sale price, and deed/source reference)
 *   - Reject placeholder or empty deed/source references
 *   - Enforce Section 49 evidence completeness: market-value objections
 *     (OVERSTATED_MARKET_VALUE) require a verified GV2022 baseline and
 *     at least one verified comparable sale with a deed/source reference
 *   - Permit non-market objections without comparable sales while still
 *     validating any attached comparable rows
 *
 * ARCHITECTURE ROLE:
 *   Shared domain validation module consumed by ValuationAppealsPage,
 *   ValuationAppealStudioDrawer, VerifiedComparablesEditor, and
 *   src/server/routes/valuationAppealPacket.ts.
 *
 * KEY ELEMENTS:
 *   - ComparableEvidenceFieldErrors
 *   - validateComparableRow()
 *   - validateSection49EvidenceGate()
 *
 * DEPENDENCIES:
 *   - ../types/valuationAppeal (ComparableAppealEvidence)
 *
 * DATA FLOW:
 *   Input: ComparableAppealEvidence rows, selected grounds, GV2022 baseline
 *   Output: Structured validation flags, normalized rows, and user guidance
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to enforce Section 49 statutory evidence integrity
 *     across both client editors and backend PDF packet generation.
 * ============================================================
 */

import type { ComparableAppealEvidence } from '../types/valuationAppeal';

export interface ComparableEvidenceFieldErrors {
  erfNumber?: string;
  address?: string;
  saleDate?: string;
  extentM2?: string;
  salePriceZar?: string;
  sourceReference?: string;
}

export interface ComparableRowValidationResult {
  isValid: boolean;
  errors: ComparableEvidenceFieldErrors;
}

export interface Section49EvidenceGateResult {
  isComplete: boolean;
  requiresMarketEvidence: boolean;
  missingReasons: string[];
  validSelectedComparables: ComparableAppealEvidence[];
  invalidSelectedCount: number;
}

const PLACEHOLDER_SOURCE_REFS = new Set([
  'n/a',
  'na',
  'none',
  'tbd',
  'unknown',
  'placeholder',
  'test',
  'sample',
  'synthetic',
  '-',
]);

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isValidComparableDate(value: string): boolean {
  const trimmed = value.trim();
  if (!ISO_DATE_PATTERN.test(trimmed)) return false;
  const parsed = Date.parse(`${trimmed}T00:00:00Z`);
  return Number.isFinite(parsed);
}

export function isValidSourceReference(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < 3) return false;
  return !PLACEHOLDER_SOURCE_REFS.has(trimmed.toLowerCase());
}

export function validateComparableRow(
  row: Partial<ComparableAppealEvidence> & { deedReference?: string }
): ComparableRowValidationResult {
  const errors: ComparableEvidenceFieldErrors = {};

  const erfNumber = typeof row.erfNumber === 'string' || typeof row.erfNumber === 'number'
    ? String(row.erfNumber).trim()
    : '';
  if (!erfNumber) {
    errors.erfNumber = 'Enter the comparable Erf number.';
  }

  const address = typeof row.address === 'string' ? row.address.trim() : '';
  if (address.length < 3) {
    errors.address = 'Enter the street address of the comparable sale.';
  }

  const saleDate = typeof row.saleDate === 'string' ? row.saleDate.trim() : '';
  if (!isValidComparableDate(saleDate)) {
    errors.saleDate = 'Enter a valid sale date (YYYY-MM-DD).';
  }

  const extentM2 = Number(row.extentM2);
  if (!Number.isFinite(extentM2) || extentM2 <= 0) {
    errors.extentM2 = 'Extent must be greater than 0 m².';
  }

  const salePriceZar = Number(row.salePriceZar);
  if (!Number.isFinite(salePriceZar) || salePriceZar <= 0) {
    errors.salePriceZar = 'Sale price must be greater than R 0.';
  }

  const rawSourceRef =
    typeof row.sourceReference === 'string' && row.sourceReference.trim().length > 0
      ? row.sourceReference
      : typeof row.deedReference === 'string'
        ? row.deedReference
        : '';
  if (!isValidSourceReference(rawSourceRef)) {
    errors.sourceReference =
      'Provide a Deeds Office title deed number or verifiable source reference (e.g. T12345/2025 or Lightstone transfer report).';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validateSection49EvidenceGate(params: {
  selectedGrounds: string[];
  comparables: ComparableAppealEvidence[];
  gv2022BaselineZar: number | null | undefined;
}): Section49EvidenceGateResult {
  const { selectedGrounds, comparables, gv2022BaselineZar } = params;
  const missingReasons: string[] = [];

  if (!Array.isArray(selectedGrounds) || selectedGrounds.length === 0) {
    missingReasons.push('Select at least one MPRA Section 49 statutory ground of objection.');
  }

  const requiresMarketEvidence =
    Array.isArray(selectedGrounds) && selectedGrounds.includes('OVERSTATED_MARKET_VALUE');

  const selectedRows = (Array.isArray(comparables) ? comparables : []).filter(
    (c) => c.selected !== false
  );
  const validSelectedComparables: ComparableAppealEvidence[] = [];
  let invalidSelectedCount = 0;

  for (const row of selectedRows) {
    if (validateComparableRow(row).isValid) {
      validSelectedComparables.push(row);
    } else {
      invalidSelectedCount += 1;
    }
  }

  if (invalidSelectedCount > 0) {
    missingReasons.push(
      `${invalidSelectedCount} selected comparable sale row${invalidSelectedCount > 1 ? 's are' : ' is'} missing required fields or a deed/source reference.`
    );
  }

  if (requiresMarketEvidence) {
    const hasBaseline =
      typeof gv2022BaselineZar === 'number' &&
      Number.isFinite(gv2022BaselineZar) &&
      gv2022BaselineZar > 0;
    if (!hasBaseline) {
      missingReasons.push(
        'Enter your certified GV2022 baseline valuation before exporting an overstated market value objection.'
      );
    }
    if (validSelectedComparables.length === 0) {
      missingReasons.push(
        'Add at least one verified comparable sale with a Deeds Office or source reference when citing Overstated Market Value (Section 49(1)(a)).'
      );
    }
  }

  return {
    isComplete: missingReasons.length === 0,
    requiresMarketEvidence,
    missingReasons,
    validSelectedComparables,
    invalidSelectedCount,
  };
}
