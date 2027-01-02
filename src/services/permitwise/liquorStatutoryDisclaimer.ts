/**
 * ============================================================
 * FILE: src/services/permitwise/liquorStatutoryDisclaimer.ts
 * PURPOSE:
 *   Zero-dependency canonical statutory advisory disclaimer for Western Cape
 *   Liquor Act (WCLA) siting screenings and Tier 3 Liquor Siting Dossier
 *   checkout flows.
 *
 * RESPONSIBILITIES:
 *   - Export LIQUOR_STATUTORY_DISCLAIMER as a single source of truth without
 *     pulling in the full DMS 2015 schedule repository or citation registries
 *
 * ARCHITECTURE ROLE:
 *   Leaf constant module imported by LiquorComplianceService.ts (which
 *   re-exports it) and CommercialSnapshotCheckoutModal.tsx so the lazy
 *   checkout modal stays lightweight and fast to load.
 *
 * KEY ELEMENTS:
 *   - LIQUOR_STATUTORY_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - None (zero runtime imports)
 *
 * DATA FLOW:
 *   Input:  None
 *   Output: Canonical WCLA statutory disclaimer string
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from LiquorComplianceService.ts to keep
 *     CommercialSnapshotCheckoutModal decoupled from DmsScheduleRepository.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of runtime imports so lazy checkout chunks do not
 *     pull in DMS 2015 registries.
 * ============================================================
 */

export const LIQUOR_STATUTORY_DISCLAIMER =
  'Indicative regulatory intelligence only. This screening does not replace an official City of Cape Town zoning certificate, a South African Police Service Designated Liquor Officer (DLO) report, or formal adjudication by the Western Cape Liquor Authority (WCLA) Liquor Licensing Tribunal.';
