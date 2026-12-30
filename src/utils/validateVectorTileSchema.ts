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
 *   - 2026-12-29: Replaced explicit `any` types with structural feature and Record<string, unknown> types.
 *   - REQUIRED_FIELDS: erfnumber, municipality, zoning.
 *   - An empty features array is invalid with all fields reported missing.
 *   - 2026-09-07: Added support for CoCT authoritative field names (PRTY_NMBR,
 *     OFC_SBRB_NAME, WARD_NAME, INT_ZONE_DESC, etc.) to prevent false-positive warnings.
 *   - 2026-09-08: Added layerId scoping so cadastre requires erfnumber/municipality,
 *     zoning requires zoning, and amenity/infrastructure layers do not trigger false-positive warnings.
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

interface VectorTileFeatureLike {
  properties?: Record<string, unknown> | null;
}

export function validateVectorTileSchema(
  features: ReadonlyArray<VectorTileFeatureLike> | null | undefined,
  layerId?: string
): SchemaValidationResult {
  if (!features || features.length === 0) {
    return { isValid: false, missingFields: ['erfNumber', 'municipality', 'zoning'] };
  }

  // Determine expected fields based on layerId
  let targetRequired = REQUIRED_FIELDS;
  if (layerId) {
    const lowerId = layerId.toLowerCase();
    if (lowerId === 'erf_boundaries' || lowerId.includes('cadastre') || lowerId.includes('property')) {
      targetRequired = ['erfnumber', 'municipality'];
    } else if (lowerId === 'zoning_dms' || lowerId.includes('zoning')) {
      targetRequired = ['zoning'];
    } else {
      // General amenity, transport, or infrastructure layers
      targetRequired = [];
    }
  }

  if (targetRequired.length === 0) {
    return { isValid: true, missingFields: [] };
  }

  const missingFields = new Set<string>(targetRequired);
  const sampleSize = Math.min(features.length, 5);

  for (let i = 0; i < sampleSize; i++) {
    const props = features[i].properties || {};
    
    // Some sources might use different casing
    const lowercaseProps = Object.keys(props).reduce<Record<string, unknown>>((acc, key) => {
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
