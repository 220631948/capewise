/**
 * ============================================================
 * FILE: src/lib/comparableSalesValidation.ts
 * PURPOSE:
 *   Pure shared validation for user-supplied Deeds Office comparable
 *   sales rows used in MPRA Section 49 objection packets across the
 *   Express route, ValuationAppealsPage, and ValuationAppealStudioDrawer.
 *
 * RESPONSIBILITIES:
 *   - Validate individual comparable sales rows for non-empty erf string,
 *     non-empty street address, valid YYYY-MM-DD sale date, positive extent (m²),
 *     and positive sale price (ZAR)
 *   - Compute ratePerM2Zar deterministically from validated salePriceZar / extentM2
 *   - Enforce that OVERSTATED_MARKET_VALUE objections include at least one
 *     valid comparable sale before PDF export or server synthesis
 *
 * ARCHITECTURE ROLE:
 *   Shared domain validation helper consumed by
 *   src/server/routes/valuationAppealPacket.ts,
 *   src/components/valuation/ManualComparablesSchedule.tsx,
 *   src/pages/app/ValuationAppealsPage.tsx, and
 *   src/components/valuation/ValuationAppealStudioDrawer.tsx.
 *
 * KEY ELEMENTS:
 *   - ComparableSaleFieldName, ComparableSaleValidationErrors
 *   - validateComparableSale()
 *   - validateComparableSalesForObjection()
 *
 * DEPENDENCIES:
 *   - @/types/valuationAppeal (ComparableAppealEvidence)
 *
 * DATA FLOW:
 *   Input:
 *     Raw comparable sale form/API payloads and selected MPRA ground codes
 *   Output:
 *     Structured { isValid, errors, sanitized } validation results
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created as part of the MPRA appeal PDF kill-switch and
 *     manual comparable sales workflow.
 * ============================================================
 */

import type { ComparableAppealEvidence } from '../types/valuationAppeal.ts';

export type ComparableSaleFieldName =
  | 'erfNumber'
  | 'address'
  | 'saleDate'
  | 'extentM2'
  | 'salePriceZar'
  | 'distanceMeters';

export type ComparableSaleValidationErrors = Partial<Record<ComparableSaleFieldName, string>>;

export interface ComparableSaleInput {
  id?: string | null;
  erfNumber?: unknown;
  address?: unknown;
  suburb?: unknown;
  saleDate?: unknown;
  extentM2?: unknown;
  salePriceZar?: unknown;
  distanceMeters?: unknown;
  selected?: unknown;
}

export interface ComparableSaleValidationResult {
  isValid: boolean;
  errors: ComparableSaleValidationErrors;
  sanitized: ComparableAppealEvidence | null;
}

export interface ComparableSalesListValidationResult {
  isValid: boolean;
  error: string | null;
  rowErrors: Record<number, ComparableSaleValidationErrors>;
  sanitized: ComparableAppealEvidence[];
}

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoCalendarDate(value: string): boolean {
  if (!ISO_DATE_REGEX.test(value)) return false;
  const [yearStr, monthStr, dayStr] = value.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function validateComparableSale(
  input: ComparableSaleInput | null | undefined,
  fallbackSuburb = '',
  index = 0
): ComparableSaleValidationResult {
  const rawErf = typeof input?.erfNumber === 'string' || typeof input?.erfNumber === 'number'
    ? String(input.erfNumber).replace(/^erf\s*/i, '').trim()
    : '';
  const rawAddress = typeof input?.address === 'string' ? input.address.trim() : '';
  const rawSuburb = typeof input?.suburb === 'string' && input.suburb.trim()
    ? input.suburb.trim()
    : fallbackSuburb.trim();
  const rawSaleDate = typeof input?.saleDate === 'string' ? input.saleDate.trim() : '';
  const extentM2 = Number(input?.extentM2);
  const salePriceZar = Number(input?.salePriceZar);
  const rawDistance = input?.distanceMeters === undefined || input?.distanceMeters === '' || input?.distanceMeters === null
    ? 0
    : Number(input.distanceMeters);

  const errors: ComparableSaleValidationErrors = {};

  if (!rawErf) {
    errors.erfNumber = 'Comparable erf number is required (e.g. 1042 or 1042-RE).';
  } else if (rawErf.toLowerCase() === 'nan') {
    errors.erfNumber = 'Enter a valid erf identifier.';
  }

  if (!rawAddress || rawAddress.length < 3) {
    errors.address = 'Street address is required.';
  }

  if (!rawSaleDate) {
    errors.saleDate = 'Registered sale date is required.';
  } else if (!isValidIsoCalendarDate(rawSaleDate)) {
    errors.saleDate = 'Enter a valid sale date in YYYY-MM-DD format.';
  }

  if (!Number.isFinite(extentM2) || extentM2 <= 0) {
    errors.extentM2 = 'Extent must be a positive number in m².';
  }

  if (!Number.isFinite(salePriceZar) || salePriceZar <= 0) {
    errors.salePriceZar = 'Sale price must be a positive ZAR amount.';
  }

  if (!Number.isFinite(rawDistance) || rawDistance < 0) {
    errors.distanceMeters = 'Distance must be zero or a positive number in metres.';
  }

  if (Object.keys(errors).length > 0) {
    return {
      isValid: false,
      errors,
      sanitized: null,
    };
  }

  const roundedExtent = Math.round(extentM2);
  const roundedPrice = Math.round(salePriceZar);
  const ratePerM2Zar = Math.round(roundedPrice / Math.max(1, roundedExtent));
  const id = typeof input?.id === 'string' && input.id.trim()
    ? input.id.trim()
    : `manual-comp-${index + 1}-${rawErf}`;

  return {
    isValid: true,
    errors: {},
    sanitized: {
      id,
      erfNumber: rawErf,
      address: rawAddress,
      suburb: rawSuburb,
      saleDate: rawSaleDate,
      salePriceZar: roundedPrice,
      extentM2: roundedExtent,
      ratePerM2Zar,
      distanceMeters: Math.round(rawDistance),
      varianceFromSubjectPercent: 0,
      selected: input?.selected === undefined ? true : Boolean(input.selected),
    },
  };
}

export function validateComparableSalesForObjection(
  comparables: unknown,
  selectedGrounds: string[],
  fallbackSuburb = ''
): ComparableSalesListValidationResult {
  const list = Array.isArray(comparables) ? comparables : [];
  const rowErrors: Record<number, ComparableSaleValidationErrors> = {};
  const sanitized: ComparableAppealEvidence[] = [];

  list.forEach((item, index) => {
    const result = validateComparableSale(item as ComparableSaleInput, fallbackSuburb, index);
    if (!result.isValid || !result.sanitized) {
      rowErrors[index] = result.errors;
    } else {
      sanitized.push(result.sanitized);
    }
  });

  if (Object.keys(rowErrors).length > 0) {
    return {
      isValid: false,
      error: 'One or more comparable sales entries contain invalid or missing fields.',
      rowErrors,
      sanitized: [],
    };
  }

  const requiresComparables = selectedGrounds.includes('OVERSTATED_MARKET_VALUE');
  if (requiresComparables && sanitized.length === 0) {
    return {
      isValid: false,
      error: 'At least one validated comparable sale is required when objecting on Overstated Market Value.',
      rowErrors: {},
      sanitized: [],
    };
  }

  return {
    isValid: true,
    error: null,
    rowErrors: {},
    sanitized,
  };
}
