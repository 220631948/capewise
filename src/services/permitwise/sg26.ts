/**
 * ============================================================
 * FILE: src/services/permitwise/sg26.ts
 * PURPOSE:
 *   Canonical South African Surveyor-General SG26 cadastral key validation
 *   and normalization helpers shared across PermitWise and spatial services.
 *
 * RESPONSIBILITIES:
 *   - Validate SG26 cadastral identifiers against the canonical 18-26
 *     alphanumeric character rule on trimmed uppercase input
 *   - Optionally accept WCGP-<digits> demo fixture identifiers for callers
 *     that opt in via allowDemoFixtureId
 *   - Normalize SG26 inputs to trimmed uppercase strings
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth for SG26 validation imported and re-exported by
 *   PermitWise services (PermitFeasibilityService, StatutoryHardBlockerService,
 *   OpportunityScoringService, PermitwiseJobService) and EnvironmentalHazardService.
 *
 * KEY ELEMENTS:
 *   - IsValidSg26Options (interface)
 *   - normalizeSg26 (function)
 *   - isValidSg26 (function)
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript; zero runtime or Firebase dependencies)
 *
 * DATA FLOW:
 *   Input:  Raw SG26 cadastral identifier string (or unknown route/body param)
 *   Output: Normalized uppercase SG26 string or boolean validity result
 *
 * CHANGE NOTES:
 *   - Extracted to consolidate five duplicated isValidSg26 implementations and
 *     align PermitwiseJobService (formerly 21-26 chars) with the 18-26 char rule.
 *   - Demo fixture IDs (WCGP-<digits>) are rejected by default and only accepted
 *     when options.allowDemoFixtureId is explicitly true.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of top-level Firebase or server initialization so
 *     Node unit tests and client code can import it without credentials.
 *   - Do not weaken the canonical /^[A-Z0-9]{18,26}$/ validation rule.
 * ============================================================
 */

const CANONICAL_SG26_REGEX = /^[A-Z0-9]{18,26}$/;
const DEMO_FIXTURE_ID_REGEX = /^WCGP-\d+$/i;

export interface IsValidSg26Options {
  allowDemoFixtureId?: boolean;
}

/**
 * Trims surrounding whitespace and uppercases an SG26 cadastral identifier.
 */
export function normalizeSg26(code: string): string {
  return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

/**
 * Validates South African Surveyor-General SG26 cadastral identifiers
 * (18-26 alphanumeric characters after trimming and uppercasing).
 *
 * Optionally accepts WCGP-<digits> demo fixture identifiers when
 * `options.allowDemoFixtureId` is true.
 */
export function isValidSg26(
  code: unknown,
  options?: IsValidSg26Options
): boolean {
  if (typeof code !== 'string') return false;
  const clean = normalizeSg26(code);
  if (!clean) return false;
  if (CANONICAL_SG26_REGEX.test(clean)) return true;
  if (options?.allowDemoFixtureId && DEMO_FIXTURE_ID_REGEX.test(clean)) {
    return true;
  }
  return false;
}
