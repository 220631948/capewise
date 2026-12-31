/**
 * ============================================================
 * FILE: src/services/statutoryCitationConstants.ts
 * PURPOSE:
 *   Zero-dependency canonical statutory citation constants shared across
 *   browser UI components, planning services, MCP v2 endpoints, and
 *   PermitWise backend registries.
 *
 * RESPONSIBILITIES:
 *   - Export primary-source-verified citation strings for City of Cape Town
 *     MPBL Section 137 (official zoning certificates) and DMS Schedule 3
 *     Item 21(b) and Item 53 (secondary dwellings)
 *   - Keep bundle boundaries clean by avoiding any Node built-in or heavy
 *     service imports (matching src/services/dossierStatutoryConstants.ts)
 *
 * ARCHITECTURE ROLE:
 *   Shared zero-dependency statutory constant module consumed by
 *   ZoningEnvelopeMassingService, AIZoningPanel, PropertyPDFReport,
 *   PlanningScreeningService, legendService, ConsolidationYieldService,
 *   StrHospitalityComplianceService, and statutoryCitationRegistry.
 *
 * KEY ELEMENTS:
 *   - MPBL_SECTION_137_ZONING_CERTIFICATE_REF
 *   - OFFICIAL_ZONING_CERTIFICATE_LABEL
 *   - OFFICIAL_ZONING_CERTIFICATE_LOWER
 *   - OFFICIAL_ZONING_CERTIFICATE_PLURAL
 *   - DMS_SECONDARY_DWELLING_CITATION
 *   - DMS_SECONDARY_DWELLING_FULL_CITATION
 *
 * DEPENDENCIES:
 *   - None
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to centralize verified MPBL Section 137 zoning
 *     certificate and DMS Item 21(b) / Item 53 secondary dwelling citations
 *     without pulling Node-only PermitWise dependencies into client chunks.
 * ============================================================
 */

/** Canonical MPBL main-body reference for official municipal zoning certificates. */
export const MPBL_SECTION_137_ZONING_CERTIFICATE_REF = 'MPBL Section 137';

/** Title-cased official zoning certificate label for headings and action prompts. */
export const OFFICIAL_ZONING_CERTIFICATE_LABEL = 'MPBL Section 137 Zoning Certificate';

/** Lower-cased singular official zoning certificate phrase for prose advisories. */
export const OFFICIAL_ZONING_CERTIFICATE_LOWER = 'MPBL Section 137 zoning certificate';

/** Lower-cased plural official zoning certificate phrase for statutory disclaimers. */
export const OFFICIAL_ZONING_CERTIFICATE_PLURAL = 'MPBL Section 137 zoning certificates';

/** Concise DMS Schedule 3 citation for SR1/SR2 secondary dwelling primary rights and rules. */
export const DMS_SECONDARY_DWELLING_CITATION = 'DMS Item 21(b) and Item 53';

/** Full DMS Schedule 3 citation for SR1/SR2 secondary dwellings. */
export const DMS_SECONDARY_DWELLING_FULL_CITATION =
  'CoCT MPBL Schedule 3 (DMS) Item 21(b) and Item 53';
