/**
 * ============================================================
 * FILE: src/services/permitwise/sg26.ts
 * PURPOSE:
 *   Canonical South African Surveyor-General (SG26) cadastral code
 *   normalization and validation helpers shared across PermitWise
 *   and spatial services.
 *
 * RESPONSIBILITIES:
 *   - Normalize raw SG26 strings via trim and uppercase conversion
 *   - Validate canonical 18-26 alphanumeric SG26 cadastral identifiers
 *   - Support opt-in acceptance of WCGP-<digits> demo fixture IDs
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth for SG26 format validation. Imported and
 *   re-exported by PermitFeasibilityService, StatutoryHardBlockerService,
 *   OpportunityScoringService, PermitwiseJobService, and
 *   EnvironmentalHazardService.
 *
 * KEY ELEMENTS:
 *   - Sg26ValidationOptions (interface)
 *   - normalizeSg26 (function)
 *   - isValidSg26 (function)
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript; zero Firebase or Express runtime imports)
 *
 * DATA FLOW:
 *   Input: Raw SG26 identifier string and optional validation options
 *   Output: Normalized uppercase SG26 string or boolean validity verdict
 *
 * CHANGE NOTES:
 *   - Enforces canonical /^[A-Z0-9]{18,26}$/ bounds on trimmed uppercase input.
 *   - Demo fixture IDs (/^WCGP-\d+$/i) are rejected by default unless
 *     `options.allowDemoFixtureId` is explicitly set to true.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of top-level Firebase or server initialization so
 *     Node unit tests and client bundles can import it without side effects.
 *   - Do not weaken the 18-26 alphanumeric canonical rule or enable demo IDs by default.
 * ============================================================
 */

export interface Sg26ValidationOptions {
  /** Allow synthetic Western Cape demo fixture IDs matching /^WCGP-\d+$/i. Defaults to false. */
  allowDemoFixtureId?: boolean;
}

const CANONICAL_SG26_REGEX = /^[A-Z0-9]{18,26}$/;
const DEMO_FIXTURE_SG26_REGEX = /^WCGP-\d+$/i;

/**
 * Normalizes a raw SG26 cadastral identifier by trimming whitespace and uppercasing.
 */
export function normalizeSg26(code: string): string {
  if (typeof code !== 'string') return '';
  return code.trim().toUpperCase();
}

/**
 * Validates South African Surveyor-General (SG26) cadastral identifiers.
 * Enforces 18-26 alphanumeric characters after trimming and uppercasing,
 * with an optional opt-in branch for WCGP-<digits> demo fixture identifiers.
 */
export function isValidSg26(code: string, options?: Sg26ValidationOptions): boolean {
  if (!code || typeof code !== 'string') return false;
  const normalized = normalizeSg26(code);
  if (CANONICAL_SG26_REGEX.test(normalized)) {
    return true;
  }
  if (options?.allowDemoFixtureId && DEMO_FIXTURE_SG26_REGEX.test(normalized)) {
    return true;
  }
  return false;
}
