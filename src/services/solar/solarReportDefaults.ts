/**
 * ============================================================
 * FILE: src/services/solar/solarReportDefaults.ts
 * PURPOSE:
 *   Dated planning-assumption defaults for the PBI-050 solar screening
 *   dossier. These are modelling inputs only — not a supplier quote and not
 *   a statutory figure — so they live in one reviewed, commented module
 *   instead of being inlined at the route.
 *
 * RESPONSIBILITIES:
 *   - Hold the assumed system capex and deterministic simulation seed.
 *   - Carry the date these assumptions were last reviewed.
 *
 * ARCHITECTURE ROLE:
 *   Data-only module under src/services/solar/, consumed by
 *   solarReportHandlers.ts. Mirrors the dated-constants precedent of
 *   src/components/property/coctUtilityTariffs.ts: one explicit vintage,
 *   refreshable in one place. No runtime imports.
 *
 * KEY ELEMENTS:
 *   - SOLAR_REPORT_DEFAULTS_REVIEWED_ON, DEFAULT_SYSTEM_CAPEX_ZAR,
 *     DEFAULT_SIMULATION_SEED
 *   - SOLAR_DEMO_FIXTURE, SOLAR_DEMO_FIXTURE_NOTICE
 *
 * DATA FLOW:
 *   Input:  none
 *   Output: numeric defaults consumed by the dossier handler
 *
 * CHANGE NOTES:
 *   - Values are unchanged from the shipped PBI-050 route body; this module
 *     only hoists the literals.
 *   - A caller-supplied capex is not yet accepted by the endpoint; when that
 *     lands, prefer the caller value over DEFAULT_SYSTEM_CAPEX_ZAR.
 *   - DEFAULT_SIMULATION_SEED pins dispatch so identical inputs produce a
 *     bit-identical comparison and manifest digest.
 *   - The fixed site geometry, solar-resource and breaker literals moved here
 *     from the route so the dossier can label them as demo inputs rather than
 *     implying surveyed site data.
 *
 * AI AGENT NOTES:
 *   - Never change these numbers to make a test pass; they are product
 *     assumptions reviewed on the date below.
 *   - Never present DEFAULT_SYSTEM_CAPEX_ZAR as a market price.
 *   - SOLAR_DEMO_FIXTURE values are not site data. Any response or PDF built
 *     from them must carry SOLAR_DEMO_FIXTURE_NOTICE.
 * ============================================================
 */

/** Date the defaults below were last reviewed by a human. */
export const SOLAR_REPORT_DEFAULTS_REVIEWED_ON = '2026-12-28';

/**
 * Legacy assumed installed cost (ZAR) kept exported for backward compatibility.
 * New callers should prefer caller-supplied capex or `estimateDefaultSystemCapexZar`.
 */
export const DEFAULT_SYSTEM_CAPEX_ZAR = 95_000;

/** Planning assumption for installed PV capex (ZAR per kWp, excl. battery). */
export const DEFAULT_PV_CAPEX_ZAR_PER_KWP = 14_500;

/** Planning assumption for installed LiFePO4 battery capex (ZAR per kWh). */
export const DEFAULT_BATTERY_CAPEX_ZAR_PER_KWH = 6_500;

/** Planning assumption for mid-life inverter replacement year and PV-capex share. */
export const DEFAULT_INVERTER_REPLACEMENT_YEAR = 12;
export const DEFAULT_INVERTER_REPLACEMENT_FRACTION = 0.15;

/** Planning assumption for mid-life battery replacement year and battery-capex share. */
export const DEFAULT_BATTERY_REPLACEMENT_YEAR = 10;
export const DEFAULT_BATTERY_REPLACEMENT_FRACTION = 0.65;

/**
 * Estimates capacity-scaled system capex (ZAR) from PV kWp and optional battery kWh.
 * ASSUMED planning default only — not a supplier quote.
 */
export function estimateDefaultSystemCapexZar(
  pvCapacityKwp: number,
  batteryCapacityKwh = 0
): number {
  const safePv = Number.isFinite(pvCapacityKwp) ? Math.max(0, pvCapacityKwp) : 0;
  const safeBat = Number.isFinite(batteryCapacityKwh) ? Math.max(0, batteryCapacityKwh) : 0;
  return Math.round(
    safePv * DEFAULT_PV_CAPEX_ZAR_PER_KWP + safeBat * DEFAULT_BATTERY_CAPEX_ZAR_PER_KWH
  );
}

/**
 * Deterministic dispatch seed. Pinning it keeps the two-branch comparison
 * (and therefore the manifest digest) reproducible for identical inputs.
 */
export const DEFAULT_SIMULATION_SEED = 42;

/**
 * Fixed site inputs used while the endpoint has no caller-supplied geometry.
 * DEMO FIXTURE ONLY — one Cape Town point, not the customer's erf.
 */
export const SOLAR_DEMO_FIXTURE: {
  coordinates: [number, number];
  solarRadiationKwhM2Year: number;
  mainCircuitBreakerRatingKva: number;
} = {
  coordinates: [18.4629, -33.9591],
  solarRadiationKwhM2Year: 1850,
  mainCircuitBreakerRatingKva: 6.0,
};

/**
 * User-facing label for any dossier built from SOLAR_DEMO_FIXTURE. Product
 * copy, not a governance citation.
 */
export const SOLAR_DEMO_FIXTURE_NOTICE =
  'Site geometry, solar resource and breaker rating are demo-fixture defaults — not surveyed site values.';
