/**
 * ============================================================
 * FILE: src/lib/mpraStatutoryRules.ts
 * PURPOSE:
 *   Single source of truth for City of Cape Town MPRA (Act 6 of 2004)
 *   statutory objection citations, general valuation cycle duration, and
 *   GV2025 general objection window deadline checks.
 *
 * RESPONSIBILITIES:
 *   - Define CoCT 3-year general valuation cycle multiplier (3 years / 36 months)
 *     and MPRA s32(1)(b)(i) 4-year metropolitan maximum reference
 *   - Define canonical MPRA Act 6 of 2004 Section 50(1)(c) objection citation
 *   - Enforce the GV2025 general objection closing date (30 April 2026 SAST)
 *   - Provide MPRA Section 78 supplementary valuation routing metadata
 *     (SV01/GV2025 and valuations@capetown.gov.za)
 *
 * ARCHITECTURE ROLE:
 *   Shared pure statutory rules module consumed by both client valuation
 *   appeal surfaces (ValuationAppealsPage, ValuationAppealStudioDrawer,
 *   valuationAppealService) and the Express backend route
 *   (src/server/routes/valuationAppealPacket.ts).
 *
 * KEY ELEMENTS:
 *   - COCT_VALUATION_CYCLE_YEARS (3)
 *   - COCT_VALUATION_CYCLE_MONTHS (36)
 *   - MPRA_METRO_MAX_CYCLE_YEARS (4)
 *   - GV2025_OBJECTION_DEADLINE_ISO ('2026-04-30')
 *   - isGv2025GeneralObjectionWindowClosed
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript constants and date logic)
 *
 * DATA FLOW:
 *   Input: Optional reference Date or ISO date string.
 *   Output: Boolean closed-window status and canonical statutory constants.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to centralize MPRA Section 50(1)(c) citations,
 *     CoCT 3-year cycle math, and GV2025 closed-window gating after 30 April 2026.
 * ============================================================
 */

/** City of Cape Town operates on a 3-year general valuation cycle (GV2022 -> GV2025 -> GV2028). */
export const COCT_VALUATION_CYCLE_YEARS = 3;

/** CoCT 3-year general valuation cycle in months (3 * 12). */
export const COCT_VALUATION_CYCLE_MONTHS = COCT_VALUATION_CYCLE_YEARS * 12;

/** MPRA Act 6 of 2004 s32(1)(b)(i) maximum valuation roll validity for metropolitan municipalities. */
export const MPRA_METRO_MAX_CYCLE_YEARS = 4;

/** Statutory objection ground citation under MPRA Act 6 of 2004. */
export const MPRA_OBJECTION_CITATION = 'MPRA Act 6 of 2004 Section 50(1)(c)';

/** Closing date (inclusive, SAST) for City of Cape Town GV2025 general objections. */
export const GV2025_OBJECTION_DEADLINE_ISO = '2026-04-30';

/** Human-readable closing date for GV2025 general objections. */
export const GV2025_OBJECTION_DEADLINE_DISPLAY = '30 April 2026';

/** End of day on 30 April 2026 in South African Standard Time (UTC+02:00). */
const GV2025_OBJECTION_DEADLINE_END_MS = Date.parse('2026-04-30T23:59:59.999+02:00');

/** Active post-deadline supplementary valuation roll reference under MPRA Section 78. */
export const COCT_S78_ROLL_CODE = 'SV01/GV2025';

/** Official City of Cape Town Valuations Directorate contact for s78 supplementary valuation requests. */
export const COCT_VALUATIONS_EMAIL = 'valuations@capetown.gov.za';

/**
 * Returns true if the City of Cape Town GV2025 general objection window
 * (which closed on 30 April 2026 SAST) has passed at `referenceDate`.
 */
export function isGv2025GeneralObjectionWindowClosed(
  referenceDate: Date | string = new Date()
): boolean {
  if (typeof referenceDate === 'string') {
    const trimmed = referenceDate.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed > GV2025_OBJECTION_DEADLINE_ISO;
    }
    const parsedMs = Date.parse(trimmed);
    if (!Number.isFinite(parsedMs)) {
      return Date.now() > GV2025_OBJECTION_DEADLINE_END_MS;
    }
    return parsedMs > GV2025_OBJECTION_DEADLINE_END_MS;
  }

  return referenceDate.getTime() > GV2025_OBJECTION_DEADLINE_END_MS;
}
