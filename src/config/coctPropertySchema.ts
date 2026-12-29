/**
 * ============================================================
 * FILE: src/config/coctPropertySchema.ts
 * PURPOSE:
 *   Zero-dependency schema contract for the City of Cape Town (CoCT)
 *   live `Property/FeatureServer/0` layer on ArcGIS Online.
 *   Exports the 16 verified live field names and typed helpers for
 *   building validated `outFields` projections.
 *
 * RESPONSIBILITIES:
 *   - Export the canonical 16-field `COCT_PROPERTY_FIELDS` tuple and
 *     `COCT_PROPERTY_FIELD` lookup map.
 *   - Provide runtime and compile-time guards (`isCoctPropertyField`,
 *     `assertCoctPropertyFields`, `buildCoctPropertyOutFields`) so callers
 *     never send nonexistent fields (e.g. TAG_VALUE, Town_name, MUNICNAME,
 *     SHAPE_Area) to `Property/FeatureServer/0`.
 *
 * ARCHITECTURE ROLE:
 *   Shared zero-dependency contract imported by viewport hydration,
 *   Open Data client search, spatial comparables, and contract tests.
 *
 * KEY ELEMENTS:
 *   - COCT_PROPERTY_FIELDS (16 verified live fields)
 *   - COCT_PROPERTY_FIELD (frozen field-name enum object)
 *   - COCT_PROPERTY_FIELD_SET (ReadonlySet for O(1) validation)
 *   - isCoctPropertyField(), assertCoctPropertyFields(), buildCoctPropertyOutFields()
 *
 * DEPENDENCIES:
 *   - None (zero external dependencies)
 *
 * DATA FLOW:
 *   Input: Field name lists from CoCT Property/FeatureServer/0 callers
 *   Output: Validated comma-separated `outFields` strings or typed assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created from live `Property/FeatureServer/0?f=json` schema
 *     verification to eliminate HTTP 200 ArcGIS error code 400 regressions.
 *
 * AI AGENT NOTES:
 *   - Must remain zero-dependency. Do not import @turf/*, maplibre-gl, or React.
 * ============================================================
 */

export const COCT_PROPERTY_FIELDS = [
  'OBJECTID',
  'SG26_CODE',
  'SL_LAND_PRCL_KEY',
  'ADR_NO',
  'ADR_NO_SFX',
  'STR_NAME',
  'LU_STR_NAME_TYPE',
  'OFC_SBRB_NAME',
  'ALT_NAME',
  'WARD_NAME',
  'LU_LGL_STS_DSCR',
  'PRTY_NMBR',
  'ZONING',
  'SUB_CNCL_NMBR',
  'Shape__Area',
  'Shape__Length',
] as const;

export type CoctPropertyField = (typeof COCT_PROPERTY_FIELDS)[number];

export const COCT_PROPERTY_FIELD: Readonly<Record<CoctPropertyField, CoctPropertyField>> = Object.freeze({
  OBJECTID: 'OBJECTID',
  SG26_CODE: 'SG26_CODE',
  SL_LAND_PRCL_KEY: 'SL_LAND_PRCL_KEY',
  ADR_NO: 'ADR_NO',
  ADR_NO_SFX: 'ADR_NO_SFX',
  STR_NAME: 'STR_NAME',
  LU_STR_NAME_TYPE: 'LU_STR_NAME_TYPE',
  OFC_SBRB_NAME: 'OFC_SBRB_NAME',
  ALT_NAME: 'ALT_NAME',
  WARD_NAME: 'WARD_NAME',
  LU_LGL_STS_DSCR: 'LU_LGL_STS_DSCR',
  PRTY_NMBR: 'PRTY_NMBR',
  ZONING: 'ZONING',
  SUB_CNCL_NMBR: 'SUB_CNCL_NMBR',
  Shape__Area: 'Shape__Area',
  Shape__Length: 'Shape__Length',
});

export const COCT_PROPERTY_FIELD_SET: ReadonlySet<string> = new Set<string>(COCT_PROPERTY_FIELDS);

export function isCoctPropertyField(field: string): field is CoctPropertyField {
  return COCT_PROPERTY_FIELD_SET.has(field);
}

export function assertCoctPropertyFields(
  fields: readonly string[]
): asserts fields is readonly CoctPropertyField[] {
  const invalid = fields.filter((field) => !COCT_PROPERTY_FIELD_SET.has(field));
  if (invalid.length > 0) {
    throw new Error(
      `Invalid CoCT Property/FeatureServer/0 field(s): ${invalid.join(', ')}`
    );
  }
}

export function buildCoctPropertyOutFields(fields: readonly CoctPropertyField[]): string {
  assertCoctPropertyFields(fields);
  const seen = new Set<CoctPropertyField>();
  const ordered: CoctPropertyField[] = [];
  for (const field of fields) {
    if (!seen.has(field)) {
      seen.add(field);
      ordered.push(field);
    }
  }
  return ordered.join(',');
}
