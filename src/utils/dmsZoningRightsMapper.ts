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
 *   - 2026-12-27: Extracted duplicated DMS 2015 zoning resolution and mapping from
 *     FeasibilityDossierService.ts and dossierPdfService.ts.
 * ============================================================
 */

import { getDmsZoningRules } from '@/services/permitwise/dms2015RulesMatrix';
import {
  getDmsZoningParams,
  type DmsBaseZoneParams,
} from '@/services/ZoningEnvelopeMassingService';
import {
  CANONICAL_DMS_2015_CODES,
  resolveCanonicalZoningCode,
} from '@/services/permitwise/zoningResolver';

export interface DossierZoningRights {
  code: string;
  schemeName: string;
  category: string;
  primaryRights: string[];
  consentUses: string[];
  prohibitedUses: string[];
}

export interface MappedDmsZoningRights {
  status: 'RESOLVED' | 'UNKNOWN_ZONING';
  canonicalCode: string | null;
  inputCode: string;
  zoningResolved: boolean;
  zoning: DossierZoningRights;
  baseParams: DmsBaseZoneParams | null;
}

/**
 * Resolves DMS 2015 zoning rules and base parameters via the shared fail-closed
 * resolver (including 2025 MPBL R1/R2 aliases) and maps them into the dossier
 * zoning rights shape. Sets `baseParams` to `null` whenever unresolved.
 */
export function mapDmsZoningRights(zoningCode?: string): MappedDmsZoningRights {
  const codeResolution = resolveCanonicalZoningCode(zoningCode, CANONICAL_DMS_2015_CODES);

  if (codeResolution.status !== 'RESOLVED') {
    return {
      status: 'UNKNOWN_ZONING',
      canonicalCode: null,
      inputCode: codeResolution.inputCode,
      zoningResolved: false,
      baseParams: null,
      zoning: {
        code: 'UNAVAILABLE',
        schemeName: 'Not confirmed against the CoCT DMS 2015 scheme map',
        category: 'UNAVAILABLE',
        primaryRights: [],
        consentUses: [],
        prohibitedUses: ['Not determined — zoning unavailable'],
      },
    };
  }

  const canonicalCode = codeResolution.canonicalCode;
  const rules = getDmsZoningRules(canonicalCode);
  const paramsResolution = getDmsZoningParams(canonicalCode);

  const zoningResolved =
    rules.status === 'RESOLVED' &&
    rules.category !== 'OTHER' &&
    paramsResolution.status === 'RESOLVED';

  if (!zoningResolved) {
    return {
      status: 'UNKNOWN_ZONING',
      canonicalCode: null,
      inputCode: codeResolution.inputCode,
      zoningResolved: false,
      baseParams: null,
      zoning: {
        code: 'UNAVAILABLE',
        schemeName: 'Not confirmed against the CoCT DMS 2015 scheme map',
        category: 'UNAVAILABLE',
        primaryRights: [],
        consentUses: [],
        prohibitedUses: ['Not determined — zoning unavailable'],
      },
    };
  }

  return {
    status: 'RESOLVED',
    canonicalCode,
    inputCode: codeResolution.inputCode,
    zoningResolved: true,
    baseParams: paramsResolution,
    zoning: {
      code: canonicalCode,
      schemeName: rules.name,
      category: rules.category || paramsResolution.category,
      primaryRights: rules.primaryUses.map((u) => u.useName),
      consentUses: rules.consentUses.map((u) => u.useName),
      prohibitedUses: rules.prohibitedUses || ['Prohibited uses per DMS 2015 schedule'],
    },
  };
}
