/**
 * ============================================================
 * FILE: src/services/permitwise/statutoryDisclaimers.ts
 * PURPOSE:
 *   Single source of truth for City of Cape Town MPBL 2015 / SPLUMA
 *   advisory disclaimers and SACPLAN banners shared across statutory
 *   services, notice generators, PDF composers, and UI workflows.
 *
 * RESPONSIBILITIES:
 *   - Export REZONING_STATUTORY_DISCLAIMER for statutory pre-screening
 *     and Section 82 public participation outputs
 *   - Export SECTION_82_SACPLAN_BANNER for notice letters, on-site
 *     notice board specifications, and locality map PDFs
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency leaf module safe for import by services, PDF
 *   composers, and lazy UI components without pulling React or map chunks.
 *
 * KEY ELEMENTS:
 *   - REZONING_STATUTORY_DISCLAIMER
 *   - SECTION_82_SACPLAN_BANNER
 *
 * DEPENDENCIES:
 *   - None
 * ============================================================
 */

export const REZONING_STATUTORY_DISCLAIMER =
  'STATUTORY ADVISORY: This tool is an automated spatial planning pre-screening engine. It does NOT constitute a formal Land Use Planning Application under Section 42 of the City of Cape Town Municipal Planning By-law (MPBL 2015). Statutory applications must be compiled and submitted by an accredited SACPLAN Professional Planner.';

export const SECTION_82_SACPLAN_BANNER =
  'SACPLAN ADVISORY NOTICE: Draft MPBL 2015 Section 82 public participation pack generated for pre-application preparation only. Verify affected erven, service addresses, district office contact details, and statutory notice periods with an accredited SACPLAN Professional Planner and the City of Cape Town Land Use Management district office prior to dispatch or display.';
