/**
 * ============================================================
 * FILE: src/config/statutoryLegalConfig.ts
 * PURPOSE:
 *   Centralized, validated South African statutory legal configuration
 *   for POPIA (Act 4 of 2013), PAIA (Act 2 of 2000), ECTA (Act 25 of 2002),
 *   and SARS Value-Added Tax (Act 89 of 1991) disclosures across public
 *   legal pages, commercial checkout modals, tax invoices, and Express API
 *   fail-closed production guards.
 *
 * RESPONSIBILITIES:
 *   - Read statutory corporate, Information Officer, and SARS VAT particulars
 *     from validated environment variables (VITE_STATUTORY_* / STATUTORY_*)
 *   - Reject empty strings, placeholder tokens, and malformed CIPC, email, or
 *     SARS VAT registration numbers (never hardcoding fake defaults)
 *   - Expose deterministic readiness flags (isComplete, isVatRegistered,
 *     canIssueTaxInvoice, missingFields)
 *   - Provide official public Information Regulator (South Africa) contact
 *     details for POPIA Section 18 and PAIA Section 10/51 disclosures
 *   - Provide fail-closed production validation helper for server.ts paid
 *     checkout and tax invoice endpoints
 *   - Provide consistent 15% SA VAT inclusive breakdown calculation
 *
 * ARCHITECTURE ROLE:
 *   Shared configuration module imported by client pages (PrivacyPage,
 *   PaiaPage, TermsPage), commercial/billing components
 *   (CommercialSnapshotCheckoutModal, BillingPlansTab), and server.ts.
 *
 * KEY ELEMENTS:
 *   - StatutoryLegalConfig, StatutoryEnvSource, StatutoryProductionCheckResult
 *   - INFORMATION_REGULATOR_SA
 *   - getStatutoryLegalConfig()
 *   - validateStatutoryProductionReadiness()
 *   - calculateStatutoryVatBreakdown()
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript; safe in Vite browser bundles, Node.js, and tsx --test)
 *
 * DATA FLOW:
 *   Input: runtime environment variables (import.meta.env / process.env) or injected test env
 *   Output: validated StatutoryLegalConfig object and readiness checks
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to centralize POPIA, PAIA, ECTA, and SARS VAT
 *     statutory particulars and eliminate pre-launch disclosure drift.
 *
 * AI AGENT NOTES:
 *   - Never hardcode placeholder CIPC numbers, fake VAT numbers, or unverified
 *     personal emails into this file.
 *   - Keep all Section references spelled out (never use §N shorthand in strings).
 * ============================================================
 */

export type StatutoryEnvSource = Record<string, string | boolean | undefined>;

export interface InformationRegulatorDetails {
  readonly name: string;
  readonly physicalAddress: string;
  readonly postalAddress: string;
  readonly popiaComplaintsEmail: string;
  readonly paiaComplaintsEmail: string;
  readonly generalEnquiriesEmail: string;
  readonly websiteUrl: string;
}

/**
 * Official public contact particulars of the Information Regulator (South Africa)
 * established under Section 39 of POPIA (Act No. 4 of 2013).
 */
export const INFORMATION_REGULATOR_SA: InformationRegulatorDetails = {
  name: 'Information Regulator (South Africa)',
  physicalAddress: 'JD House, 27 Stiemens Street, Braamfontein, Johannesburg, 2001',
  postalAddress: 'P.O. Box 31533, Braamfontein, Johannesburg, 2017',
  popiaComplaintsEmail: 'POPIAComplaints@inforegulator.org.za',
  paiaComplaintsEmail: 'PAIAComplaints@inforegulator.org.za',
  generalEnquiriesEmail: 'enquiries@inforegulator.org.za',
  websiteUrl: 'https://inforegulator.org.za',
};

export interface StatutoryLegalConfig {
  /** Registered legal entity name (e.g. "CapeWise (Pty) Ltd"), or null if unset/invalid. */
  entityName: string | null;
  /** CIPC company registration number (YYYY/NNNNNN/NN), or null if unset/invalid. */
  cipcNumber: string | null;
  /** Registered physical address / domicilium citandi et executandi, or null if unset/invalid. */
  physicalAddress: string | null;
  /** Registered postal address (falls back to physicalAddress when configured). */
  postalAddress: string | null;
  /** Designated Information Officer full name or title, or null if unset/invalid. */
  informationOfficerName: string | null;
  /** Designated Information Officer email address, or null if unset/invalid. */
  informationOfficerEmail: string | null;
  /** Optional Information Officer telephone number. */
  informationOfficerPhone: string | null;
  /** Support / statutory notice email (falls back to informationOfficerEmail when configured). */
  supportEmail: string | null;
  /** SARS VAT registration number (10 digits starting with 4), or null if unset/invalid. */
  vatNumber: string | null;
  /** Optional canonical website URL. */
  websiteUrl: string | null;
  /** Policy effective date string. */
  effectiveDate: string;
  /** True when all core corporate and Information Officer statutory fields are valid. */
  isComplete: boolean;
  /** True only when a valid 10-digit South African SARS VAT number is configured. */
  isVatRegistered: boolean;
  /**
   * True only when supplier legal name, physical address, and a valid SARS VAT
   * registration number are all configured — required before labeling a document
   * "TAX INVOICE" with 15% VAT under Section 20 of the Value-Added Tax Act, 1991.
   */
  canIssueTaxInvoice: boolean;
  /** List of required statutory field keys that are missing or invalid. */
  missingFields: string[];
}

export interface StatutoryVatBreakdown {
  amountInclVatZar: number;
  subtotalExclVatZar: number;
  vatZar: number;
  vatRatePercent: number;
}

export interface StatutoryProductionCheckResult {
  ok: boolean;
  code: 'STATUTORY_CONFIG_OK' | 'STATUTORY_CONFIG_INCOMPLETE';
  missingFields: string[];
  config: StatutoryLegalConfig;
}

/** South African CIPC registration number format: YYYY/NNNNNN/NN (e.g. 2025/123456/07). */
const CIPC_NUMBER_RE = /^\d{4}\/\d{6}\/\d{2}$/;

/** South African SARS VAT registration number format: 10 digits starting with 4. */
const SARS_VAT_NUMBER_RE = /^4\d{9}$/;

/** Standard email format check. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Explicit placeholder / unconfigured tokens that must always be rejected. */
const PLACEHOLDER_TOKENS = new Set([
  'tbd',
  'todo',
  'pending',
  'placeholder',
  'change_me',
  'changeme',
  'n/a',
  'na',
  'none',
  'null',
  'undefined',
  'unconfigured',
  '0000/000000/00',
  '4000000000',
]);

function readRuntimeEnv(): StatutoryEnvSource {
  const merged: StatutoryEnvSource = {};

  if (typeof process !== 'undefined' && process && typeof process.env === 'object' && process.env) {
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined) {
        merged[key] = value;
      }
    }
  }

  // Safely read Vite's import.meta.env when available (undefined under bare tsx --test).
  const metaEnv =
    typeof import.meta !== 'undefined'
      ? (import.meta as unknown as { env?: StatutoryEnvSource }).env
      : undefined;
  if (metaEnv && typeof metaEnv === 'object') {
    for (const [key, value] of Object.entries(metaEnv)) {
      if (value !== undefined && merged[key] === undefined) {
        merged[key] = value;
      }
    }
  }

  return merged;
}

function readEnvValue(env: StatutoryEnvSource, ...keys: string[]): string | null {
  for (const key of keys) {
    const raw = env[key];
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (PLACEHOLDER_TOKENS.has(trimmed.toLowerCase())) continue;
    return trimmed;
  }
  return null;
}

export function isValidCipcNumber(value: string | null | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (PLACEHOLDER_TOKENS.has(trimmed.toLowerCase())) return false;
  return CIPC_NUMBER_RE.test(trimmed);
}

export function isValidSarsVatNumber(value: string | null | undefined): boolean {
  if (!value) return false;
  const compact = value.replace(/\s+/g, '');
  if (PLACEHOLDER_TOKENS.has(compact.toLowerCase())) return false;
  return SARS_VAT_NUMBER_RE.test(compact);
}

export function isValidStatutoryEmail(value: string | null | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (PLACEHOLDER_TOKENS.has(trimmed.toLowerCase())) return false;
  return EMAIL_RE.test(trimmed);
}

/**
 * Resolves and validates the centralized statutory legal configuration from
 * environment variables (or an injected env map for deterministic unit tests).
 */
export function getStatutoryLegalConfig(envOverride?: StatutoryEnvSource): StatutoryLegalConfig {
  const env = envOverride ?? readRuntimeEnv();

  const entityName = readEnvValue(env, 'STATUTORY_ENTITY_NAME', 'VITE_STATUTORY_ENTITY_NAME');

  const rawCipc = readEnvValue(env, 'STATUTORY_CIPC_NUMBER', 'VITE_STATUTORY_CIPC_NUMBER');
  const cipcNumber = rawCipc && isValidCipcNumber(rawCipc) ? rawCipc : null;

  const physicalAddress = readEnvValue(
    env,
    'STATUTORY_PHYSICAL_ADDRESS',
    'VITE_STATUTORY_PHYSICAL_ADDRESS'
  );

  const postalAddress =
    readEnvValue(env, 'STATUTORY_POSTAL_ADDRESS', 'VITE_STATUTORY_POSTAL_ADDRESS') ??
    physicalAddress;

  const informationOfficerName = readEnvValue(
    env,
    'STATUTORY_INFO_OFFICER_NAME',
    'VITE_STATUTORY_INFO_OFFICER_NAME'
  );

  const rawInfoOfficerEmail = readEnvValue(
    env,
    'STATUTORY_INFO_OFFICER_EMAIL',
    'VITE_STATUTORY_INFO_OFFICER_EMAIL'
  );
  const informationOfficerEmail =
    rawInfoOfficerEmail && isValidStatutoryEmail(rawInfoOfficerEmail)
      ? rawInfoOfficerEmail
      : null;

  const informationOfficerPhone = readEnvValue(
    env,
    'STATUTORY_INFO_OFFICER_PHONE',
    'VITE_STATUTORY_INFO_OFFICER_PHONE'
  );

  const rawSupportEmail = readEnvValue(
    env,
    'STATUTORY_SUPPORT_EMAIL',
    'VITE_STATUTORY_SUPPORT_EMAIL'
  );
  const supportEmail =
    (rawSupportEmail && isValidStatutoryEmail(rawSupportEmail) ? rawSupportEmail : null) ??
    informationOfficerEmail;

  const rawVat = readEnvValue(env, 'STATUTORY_VAT_NUMBER', 'VITE_STATUTORY_VAT_NUMBER');
  const compactVat = rawVat ? rawVat.replace(/\s+/g, '') : null;
  const vatNumber = compactVat && isValidSarsVatNumber(compactVat) ? compactVat : null;

  const websiteUrl = readEnvValue(env, 'STATUTORY_WEBSITE_URL', 'VITE_STATUTORY_WEBSITE_URL');

  const effectiveDate =
    readEnvValue(env, 'STATUTORY_EFFECTIVE_DATE', 'VITE_STATUTORY_EFFECTIVE_DATE') ??
    '28 December 2026';

  const missingFields: string[] = [];
  if (!entityName) missingFields.push('STATUTORY_ENTITY_NAME');
  if (!cipcNumber) missingFields.push('STATUTORY_CIPC_NUMBER');
  if (!physicalAddress) missingFields.push('STATUTORY_PHYSICAL_ADDRESS');
  if (!informationOfficerName) missingFields.push('STATUTORY_INFO_OFFICER_NAME');
  if (!informationOfficerEmail) missingFields.push('STATUTORY_INFO_OFFICER_EMAIL');

  const isComplete = missingFields.length === 0;
  const isVatRegistered = Boolean(vatNumber);
  const canIssueTaxInvoice = Boolean(entityName && physicalAddress && vatNumber);

  return {
    entityName,
    cipcNumber,
    physicalAddress,
    postalAddress,
    informationOfficerName,
    informationOfficerEmail,
    informationOfficerPhone,
    supportEmail,
    vatNumber,
    websiteUrl,
    effectiveDate,
    isComplete,
    isVatRegistered,
    canIssueTaxInvoice,
    missingFields,
  };
}

/**
 * Fail-closed production check for paid checkout and tax invoice routes.
 * In non-production environments (development / test), returns ok: true so
 * local workflows remain usable while reporting config metadata.
 * In production (NODE_ENV === 'production'), fails closed if required
 * statutory variables are missing or invalid.
 */
export function validateStatutoryProductionReadiness(options?: {
  requireVat?: boolean;
  env?: StatutoryEnvSource;
}): StatutoryProductionCheckResult {
  const env = options?.env ?? readRuntimeEnv();
  const config = getStatutoryLegalConfig(env);
  const isProduction = env.NODE_ENV === 'production';

  if (!isProduction) {
    return {
      ok: true,
      code: 'STATUTORY_CONFIG_OK',
      missingFields: [],
      config,
    };
  }

  const missing = [...config.missingFields];
  if (options?.requireVat && !config.isVatRegistered) {
    missing.push('STATUTORY_VAT_NUMBER');
  }

  if (missing.length > 0) {
    return {
      ok: false,
      code: 'STATUTORY_CONFIG_INCOMPLETE',
      missingFields: missing,
      config,
    };
  }

  return {
    ok: true,
    code: 'STATUTORY_CONFIG_OK',
    missingFields: [],
    config,
  };
}

/**
 * Computes the South African 15% VAT breakdown from a VAT-inclusive ZAR total.
 */
export function calculateStatutoryVatBreakdown(amountInclVatZar: number): StatutoryVatBreakdown {
  const safeTotal = Number.isFinite(amountInclVatZar) && amountInclVatZar > 0 ? amountInclVatZar : 0;
  const subtotalExclVatZar = Math.round((safeTotal / 1.15) * 100) / 100;
  const vatZar = Math.round((safeTotal - subtotalExclVatZar) * 100) / 100;
  return {
    amountInclVatZar: Math.round(safeTotal * 100) / 100,
    subtotalExclVatZar,
    vatZar,
    vatRatePercent: 15,
  };
}
