/**
 * ============================================================
 * FILE: src/components/map/RatesServicesScorecard.tsx
 * PURPOSE:
 *   Barrel re-export shim. Forwards the RatesServicesScorecard
 *   component from the canonical location at
 *   src/components/property/RatesServicesScorecard so map-layer
 *   consumers can import it via the map components directory.
 *
 * RESPONSIBILITIES:
 *   - Re-export RatesServicesScorecard unchanged
 *   - Preserve a stable import path for existing callers
 *
 * ARCHITECTURE ROLE:
 *   Import facade; the implementation and all CoCT rates logic live in
 *   src/components/property/RatesServicesScorecard. New code should
 *   import from the canonical path directly.
 *
 * KEY ELEMENTS:
 *   - Re-export: RatesServicesScorecard (from '../property/...')
 *
 * DEPENDENCIES:
 *   - src/components/property/RatesServicesScorecard (single dependency)
 *
 * DATA FLOW:
 *   Input:
 *     Same props as the canonical RatesServicesScorecard component.
 *   Output:
 *     Pass-through rendering of the canonical component.
 *
 * CHANGE NOTES:
 *   - This file is intentionally one line; do not inline logic here.
 *   - Any prop/type changes live in the canonical property component.
 *
 * AI AGENT NOTES:
 *   - Prefer importing from '../property/RatesServicesScorecard' in new
 *     code; this shim exists for backward compatibility.
 * ============================================================
 */
export { RatesServicesScorecard } from '../property/RatesServicesScorecard';
