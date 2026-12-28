/**
 * ============================================================
 * FILE: src/server/commercial/commercialReadiness.ts
 * PURPOSE:
 *   Server-side statutory readiness validator for South African commercial
 *   launch (ECTA, POPIA, PAIA, and SARS VAT compliance). Fails closed on
 *   paid checkout routes until required corporate registration, physical
 *   address, Information Officer contact, and VAT status environment
 *   variables are validly configured.
 *
 * RESPONSIBILITIES:
 *   - Validate statutory environment variables without fabricated defaults
 *   - Distinguish VAT-registered vs non-VAT-registered commercial entities
 *   - Provide a reusable Express middleware returning HTTP 503 with code
 *     COMMERCIAL_LEGAL_NOT_CONFIGURED when incomplete
 *   - Expose a safe, read-only public readiness payload for client UI gating
 *
 * ARCHITECTURE ROLE:
 *   Server-side gate invoked by server.ts on:
 *   - POST /api/commercial/checkout/snapshot
 *   - POST /api/billing/create-checkout-session
 *   - GET /api/commercial/readiness
 *   - GET /api/billing/subscription
 * ============================================================
 */

import type express from 'express';

export const COMMERCIAL_LEGAL_NOT_CONFIGURED_CODE = 'COMMERCIAL_LEGAL_NOT_CONFIGURED' as const;

export const COMMERCIAL_LEGAL_NOT_CONFIGURED_MESSAGE =
  'Paid checkouts are paused pending South African corporate registration and Information Officer configuration.';

export type StatutoryVatStatus = 'registered' | 'not_registered';

export interface StatutorySupplierParticulars {
  legalEntityName: string | null;
  cipcRegistrationNumber: string | null;
  physicalAddress: string | null;
  informationOfficerContact: string | null;
  vatStatus: StatutoryVatStatus | null;
  vatRegistrationNumber: string | null;
}

export interface CommercialReadinessStatus {
  ready: boolean;
  code: typeof COMMERCIAL_LEGAL_NOT_CONFIGURED_CODE | null;
  missingFields: string[];
  vatRegistered: boolean;
  vatNumberConfigured: boolean;
  supplier: StatutorySupplierParticulars;
}

export interface PublicCommercialReadiness {
  commercialLaunchReady: boolean;
  vatRegistered: boolean;
  vatNumberConfigured: boolean;
  code: typeof COMMERCIAL_LEGAL_NOT_CONFIGURED_CODE | null;
  supplier: StatutorySupplierParticulars | null;
}

const CIPC_REGISTRATION_RE = /^\d{4}\/\d{6}\/\d{2}$/;
const SA_VAT_NUMBER_RE = /^4\d{9}$/;
const PLACEHOLDER_RE = /^(?:todo|tbd|pending|placeholder|change_me|your_|example|xxx|n\/a|none)$/i;

function readNonEmptyNonPlaceholder(value: string | undefined, minLength: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length < minLength) return null;
  if (PLACEHOLDER_RE.test(trimmed)) return null;
  return trimmed;
}

export function isValidCipcRegistrationNumber(value: string | undefined): boolean {
  if (typeof value !== 'string') return false;
  return CIPC_REGISTRATION_RE.test(value.trim());
}

export function isValidSaVatRegistrationNumber(value: string | undefined): boolean {
  if (typeof value !== 'string') return false;
  return SA_VAT_NUMBER_RE.test(value.trim());
}

function parseVatStatus(value: string | undefined): StatutoryVatStatus | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'registered') return 'registered';
  if (normalized === 'not_registered') return 'not_registered';
  return null;
}

/**
 * Evaluates whether all statutory South African commercial launch particulars
 * are validly configured in the provided environment map.
 */
export function getCommercialReadiness(
  env: Record<string, string | undefined> = process.env
): CommercialReadinessStatus {
  const missingFields: string[] = [];

  const legalEntityName = readNonEmptyNonPlaceholder(env.LEGAL_ENTITY_NAME, 2);
  if (!legalEntityName) {
    missingFields.push('LEGAL_ENTITY_NAME');
  }

  const rawCipc = typeof env.CIPC_REGISTRATION_NUMBER === 'string' ? env.CIPC_REGISTRATION_NUMBER.trim() : '';
  const cipcRegistrationNumber = isValidCipcRegistrationNumber(rawCipc) ? rawCipc : null;
  if (!cipcRegistrationNumber) {
    missingFields.push('CIPC_REGISTRATION_NUMBER');
  }

  const physicalAddress = readNonEmptyNonPlaceholder(env.LEGAL_PHYSICAL_ADDRESS, 5);
  if (!physicalAddress) {
    missingFields.push('LEGAL_PHYSICAL_ADDRESS');
  }

  const informationOfficerContact = readNonEmptyNonPlaceholder(env.INFORMATION_OFFICER_CONTACT, 5);
  if (!informationOfficerContact) {
    missingFields.push('INFORMATION_OFFICER_CONTACT');
  }

  const vatStatus = parseVatStatus(env.VAT_STATUS);
  if (!vatStatus) {
    missingFields.push('VAT_STATUS');
  }

  const rawVatNumber = typeof env.VAT_REGISTRATION_NUMBER === 'string' ? env.VAT_REGISTRATION_NUMBER.trim() : '';
  const validVatNumber = isValidSaVatRegistrationNumber(rawVatNumber) ? rawVatNumber : null;

  if (vatStatus === 'registered' && !validVatNumber) {
    missingFields.push('VAT_REGISTRATION_NUMBER');
  }

  const vatRegistered = vatStatus === 'registered';
  const vatNumberConfigured = vatRegistered && validVatNumber !== null;
  const ready = missingFields.length === 0;

  return {
    ready,
    code: ready ? null : COMMERCIAL_LEGAL_NOT_CONFIGURED_CODE,
    missingFields,
    vatRegistered,
    vatNumberConfigured,
    supplier: {
      legalEntityName,
      cipcRegistrationNumber,
      physicalAddress,
      informationOfficerContact,
      vatStatus,
      vatRegistrationNumber: vatNumberConfigured ? validVatNumber : null,
    },
  };
}

/**
 * Converts full server-side readiness into a safe read-only payload for clients.
 */
export function toPublicCommercialReadiness(
  status: CommercialReadinessStatus
): PublicCommercialReadiness {
  return {
    commercialLaunchReady: status.ready,
    vatRegistered: status.vatRegistered,
    vatNumberConfigured: status.vatNumberConfigured,
    code: status.code,
    supplier: status.ready ? status.supplier : null,
  };
}

/**
 * Express middleware that fails closed with HTTP 503 COMMERCIAL_LEGAL_NOT_CONFIGURED
 * when statutory corporate registration or Information Officer config is incomplete.
 */
export function createCommercialReadinessMiddleware(
  envProvider: () => Record<string, string | undefined> = () => process.env
): express.RequestHandler {
  return (_req, res, next) => {
    const readiness = getCommercialReadiness(envProvider());
    if (!readiness.ready) {
      res.status(503).json({
        error: COMMERCIAL_LEGAL_NOT_CONFIGURED_MESSAGE,
        code: COMMERCIAL_LEGAL_NOT_CONFIGURED_CODE,
      });
      return;
    }
    next();
  };
}
