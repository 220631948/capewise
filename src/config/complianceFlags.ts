/**
 * ============================================================
 * FILE: src/config/complianceFlags.ts
 * PURPOSE:
 *   Compile-time statutory/commercial clearance constants and fail-closed
 *   server-only environment flag helpers shared across client Vite builds
 *   and Node.js server/test runtimes.
 *
 * RESPONSIBILITIES:
 *   - Gate unverified CoCT Annexure 6 fixed utility charges behind primary
 *     PDF sign-off (ANNEXURE6_FIXED_UTILITIES_VERIFIED)
 *   - Gate restricted commercial CoCT ODP redistribution features pending
 *     written municipal clearance (COCT_COMMERCIAL_CLEARANCE_APPROVED)
 *   - Gate unqualified POPIA / bank-submission warranty badges pending legal
 *     counsel sign-off on WD-STAT-01 Gate Groups A-C (WD_STAT_01_NO_PI_CLEARED)
 *   - Provide fail-closed server-only env gates (default false) for blocked or
 *     unverified third-party datasets:
 *       - ENABLE_PVGIS_SOLAR_ROUTES (DATA-016)
 *       - ENABLE_GOOGLE_SOLAR_ROUTES (DATA-018)
 *       - ENABLE_WCG_PROVINCIAL_CADASTRE (DATA-028)
 *       - ENABLE_OPEN_METEO_NONCOMMERCIAL (Open-Meteo keyless non-commercial API)
 *
 * DEPENDENCIES: none (pure TypeScript; zero import.meta.* or DOM APIs)
 * ============================================================
 */

export const ANNEXURE6_FIXED_UTILITIES_VERIFIED = false as const;

export const COCT_COMMERCIAL_CLEARANCE_APPROVED = false as const;

export const WD_STAT_01_NO_PI_CLEARED = false as const;

export type ComplianceEnv = Readonly<Record<string, string | undefined>>;

export const COMPLIANCE_FLAG_NAMES = Object.freeze({
  PVGIS_SOLAR_ROUTES: 'ENABLE_PVGIS_SOLAR_ROUTES',
  GOOGLE_SOLAR_ROUTES: 'ENABLE_GOOGLE_SOLAR_ROUTES',
  WCG_PROVINCIAL_CADASTRE: 'ENABLE_WCG_PROVINCIAL_CADASTRE',
  OPEN_METEO_NONCOMMERCIAL: 'ENABLE_OPEN_METEO_NONCOMMERCIAL',
} as const);

export const LICENCE_FEATURE_DISABLED_CODE = 'LICENCE_FEATURE_DISABLED' as const;

function getDefaultComplianceEnv(): ComplianceEnv {
  return typeof process !== 'undefined' && process?.env ? process.env : {};
}

function isServerEnvFlagEnabled(
  flagName: string,
  env: ComplianceEnv = getDefaultComplianceEnv(),
): boolean {
  return env[flagName] === 'true';
}

export function isPvgisSolarRoutesEnabled(env?: ComplianceEnv): boolean {
  return isServerEnvFlagEnabled(COMPLIANCE_FLAG_NAMES.PVGIS_SOLAR_ROUTES, env);
}

export function isGoogleSolarRoutesEnabled(env?: ComplianceEnv): boolean {
  return isServerEnvFlagEnabled(COMPLIANCE_FLAG_NAMES.GOOGLE_SOLAR_ROUTES, env);
}

export function isWcgProvincialCadastreEnabled(env?: ComplianceEnv): boolean {
  return isServerEnvFlagEnabled(COMPLIANCE_FLAG_NAMES.WCG_PROVINCIAL_CADASTRE, env);
}

export function isOpenMeteoNonCommercialEnabled(env?: ComplianceEnv): boolean {
  return isServerEnvFlagEnabled(COMPLIANCE_FLAG_NAMES.OPEN_METEO_NONCOMMERCIAL, env);
}

export interface LicenceFeatureDisabledPayload {
  status: 'unavailable';
  code: typeof LICENCE_FEATURE_DISABLED_CODE;
  dataset: string;
  flag: string;
  error: string;
  message: string;
}

export function buildLicenceFeatureDisabledPayload(
  dataset: string,
  flag: string,
  detail?: string,
): LicenceFeatureDisabledPayload {
  const message =
    detail ??
    `${dataset} is disabled pending commercial licence clearance. Set ${flag}=true only in non-commercial environments.`;
  return {
    status: 'unavailable',
    code: LICENCE_FEATURE_DISABLED_CODE,
    dataset,
    flag,
    error: message,
    message,
  };
}
