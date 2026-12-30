/**
 * ============================================================
 * FILE: src/utils/dmsZoningRightsMapper.ts
 * PURPOSE:
 *   Pure, browser-safe mapper that resolves City of Cape Town DMS 2015
 *   zoning rules and base parameters into the dossier zoning rights structure.
 *
 * RESPONSIBILITIES:
 *   - Resolve whether a normalized zoning code is recognized in the DMS 2015 matrix
 *   - Map getDmsZoningRules and getDmsZoningParams into dossier zoning rights fields
 *   - Fail closed to UNAVAILABLE when a zoning code is empty or unrecognized (category === 'OTHER')
 *   - Preserve caller-controlled missing-zoning normalization (e.g. '' vs 'SR1')
 *
 * ARCHITECTURE ROLE:
 *   Focused pure utility module shared by FeasibilityDossierService and
 *   dossierPdfService without coupling either service to the other.
 *
 * KEY ELEMENTS:
 *   - mapDmsZoningRights
 *   - DossierZoningRights, MappedDmsZoningRights
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/dms2015RulesMatrix (getDmsZoningRules)
 *   - @/services/ZoningEnvelopeMassingService (getDmsZoningParams, DmsBaseZoneParams)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Updated MappedDmsZoningRights.baseParams to DmsBaseZoneParams | null
 *     and required a resolved base-zone schedule entry for zoningResolved.
 *   - 2026-12-27: Extracted duplicated DMS 2015 zoning resolution and mapping from
 *     FeasibilityDossierService.ts and dossierPdfService.ts.
 * ============================================================
 */

import { getDmsZoningRules } from '@/services/permitwise/dms2015RulesMatrix';
import {
  getDmsZoningParams,
  type DmsBaseZoneParams,
} from '@/services/ZoningEnvelopeMassingService';

export interface DossierZoningRights {
  code: string;
  schemeName: string;
  category: string;
  primaryRights: string[];
  consentUses: string[];
  prohibitedUses: string[];
}

export interface MappedDmsZoningRights {
  zoningResolved: boolean;
  zoning: DossierZoningRights;
  baseParams: DmsBaseZoneParams | null;
}

/**
 * Resolves DMS 2015 zoning rules and base parameters for a caller-normalized
 * zoning code and maps them into the dossier zoning rights shape.
 */
export function mapDmsZoningRights(zoningCode: string): MappedDmsZoningRights {
  const normalizedCode = zoningCode.toUpperCase().trim();
  const rules = getDmsZoningRules(normalizedCode);
  const baseParams = getDmsZoningParams(normalizedCode);

  // An unresolved zone (absent code, or a code the DMS schedule does not carry)
  // must fail closed: `category === 'OTHER'` is the matrix's unrecognised marker.
  const zoningResolved =
    normalizedCode.length > 0 && rules.category !== 'OTHER' && baseParams !== null;

  return {
    zoningResolved,
    baseParams,
    zoning: {
      code: zoningResolved ? normalizedCode : 'UNAVAILABLE',
      schemeName: zoningResolved
        ? rules.name
        : 'Not confirmed against the CoCT DMS 2015 scheme map',
      category: zoningResolved ? rules.category || baseParams?.category || 'UNAVAILABLE' : 'UNAVAILABLE',
      primaryRights: zoningResolved ? rules.primaryUses.map((u) => u.useName) : [],
      consentUses: zoningResolved ? rules.consentUses.map((u) => u.useName) : [],
      prohibitedUses: zoningResolved
        ? rules.prohibitedUses || ['Prohibited uses per DMS 2015 schedule']
        : ['Not determined — zoning unavailable'],
    },
  };
}
