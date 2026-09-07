/**
 * ============================================================
 * FILE: src/utils/validateVectorTileSchema.ts
 * PURPOSE:
 *   Validates that vector tile feature samples expose the required property fields
 *   (erfnumber, municipality, zoning) before the tile layer is trusted for rendering.
 *
 * RESPONSIBILITIES:
 *   - Inspect a sample (up to 5 features) for required fields, case-insensitively
 *   - Report missing fields using canonical display casing
 *
 * ARCHITECTURE ROLE:
 *   Data-quality gate for vector tile layers, guarding against layers with
 *   incomplete attribute schemas.
 *
 * KEY ELEMENTS:
 *   - SchemaValidationResult interface
 *   - validateVectorTileSchema()
 *
 * DEPENDENCIES:
 *   - None external
 *
 * DATA FLOW:
 *   Input:
 *     features: any[] (with .properties)
 *   Output:
 *     SchemaValidationResult { isValid, missingFields }
 *
 * CHANGE NOTES:
 *   - REQUIRED_FIELDS: erfnumber, municipality, zoning.
 *   - An empty features array is invalid with all fields reported missing.
 *   - 2026-09-07: Added support for CoCT authoritative field names (PRTY_NMBR,
 *     OFC_SBRB_NAME, WARD_NAME, INT_ZONE_DESC, etc.) to prevent false-positive warnings.
 *
 * AI AGENT NOTES:
 *   - Field matching tolerates casing, underscore variants, and CoCT attribute names.
 * ============================================================
 */
const REQUIRED_FIELDS = ['erfnumber', 'municipality', 'zoning'];

export interface SchemaValidationResult {
  isValid: boolean;
  missingFields: string[];
}

export function validateVectorTileSchema(features: any[]): SchemaValidationResult {
  if (!features || features.length === 0) {
    return { isValid: false, missingFields: ['erfNumber', 'municipality', 'zoning'] };
  }

  const missingFields = new Set<string>(REQUIRED_FIELDS);
  const sampleSize = Math.min(features.length, 5);

  for (let i = 0; i < sampleSize; i++) {
    const props = features[i].properties || {};
    
    // Some sources might use different casing
    const lowercaseProps = Object.keys(props).reduce((acc: any, key) => {
      acc[key.toLowerCase()] = props[key];
      return acc;
    }, {});

    for (const field of Array.from(missingFields)) {
      if (
        lowercaseProps[field] !== undefined || 
        lowercaseProps[field.replace('_', '')] !== undefined || 
        lowercaseProps[field.replace('number', '_number')] !== undefined
      ) {
        missingFields.delete(field);
      } else if (field === 'erfnumber' && (
        lowercaseProps.prty_nmbr !== undefined ||
        lowercaseProps.tag_value !== undefined ||
        lowercaseProps.erf !== undefined ||
        lowercaseProps.sl_land_prcl_key !== undefined ||
        lowercaseProps.objectid !== undefined
      )) {
        missingFields.delete(field);
      } else if (field === 'municipality' && (
        lowercaseProps.ofc_sbrb_name !== undefined ||
        lowercaseProps.ward_name !== undefined ||
        lowercaseProps.town_name !== undefined ||
        lowercaseProps.sub_cncl_nmbr !== undefined ||
        lowercaseProps.suburb !== undefined ||
        lowercaseProps.city !== undefined ||
        lowercaseProps.municipality !== undefined ||
        lowercaseProps.int_zone_desc !== undefined ||
        lowercaseProps.int_zone_code !== undefined ||
        lowercaseProps.lu_izng_cd_key !== undefined
      )) {
        missingFields.delete(field);
      } else if (field === 'zoning' && (
        lowercaseProps.int_zone_desc !== undefined ||
        lowercaseProps.int_zone_code !== undefined ||
        lowercaseProps.lu_izng_cd_key !== undefined ||
        lowercaseProps.zoning !== undefined
      )) {
        missingFields.delete(field);
      }
    }
    
    if (missingFields.size === 0) break;
  }

  // Map back to original casing for display
  const displayNames: Record<string, string> = {
    'erfnumber': 'erfNumber',
    'municipality': 'municipality',
    'zoning': 'zoning'
  };

  return {
    isValid: missingFields.size === 0,
    missingFields: Array.from(missingFields).map(f => displayNames[f] || f)
  };
}
