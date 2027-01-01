#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-dms-schedule.mjs
 * PURPOSE:
 *   Fail-closed JSON Schema validator for `data/statutory/coct-dms-2015.json`
 *   against `data/statutory/coct-dms-2015.schema.json`. Ensures no malformed
 *   zone definition, missing required zone, out-of-range numeric parameter,
 *   or discontinuous SR1 erf-extent band can ship through build or CI.
 *
 * RESPONSIBILITIES:
 *   - Parse `data/statutory/coct-dms-2015.schema.json` and `data/statutory/coct-dms-2015.json`
 *   - Enforce JSON Schema Draft 2020-12 constraints ($ref/$defs, type, const,
 *     enum, pattern, minLength, minimum, maximum, minItems, required,
 *     additionalProperties)
 *   - Verify semantic invariants: zone code matches map key, SR1 area bands are
 *     contiguous starting at 0 with an unbounded top tier and valid GFA caps
 *   - Export `validateAgainstJsonSchema()` and `verifyDmsScheduleDocument()`
 *     for unit testing
 *
 * ARCHITECTURE ROLE:
 *   Build and CI guardrail invoked by `npm run qa:dms-schedule`, `npm run build`,
 *   `npm run gates`, and `.github/workflows/ci.yml`.
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url (zero external runtime dependencies)
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');

export const DEFAULT_SCHEMA_PATH = path.join(REPO_ROOT, 'data', 'statutory', 'coct-dms-2015.schema.json');
export const DEFAULT_SCHEDULE_PATH = path.join(REPO_ROOT, 'data', 'statutory', 'coct-dms-2015.json');
export const DEFAULT_LIQUOR_SCHEMA_PATH = path.join(
  REPO_ROOT,
  'data',
  'statutory',
  'coct-liquor-bylaw-2013.schema.json',
);
export const DEFAULT_LIQUOR_SCHEDULE_PATH = path.join(
  REPO_ROOT,
  'data',
  'statutory',
  'coct-liquor-bylaw-2013.json',
);

const BANNED_FABRICATED_DMS_USES = new Set(['Liquor shop', 'Tavern']);
const DISALLOWED_ALCOHOL_ZONES = new Set(['SR2', 'LB1', 'OS2']);
const GB_ZONES = ['GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7'];
const MU_ZONES = ['MU1', 'MU2', 'MU3'];

function resolveRef(rootSchema, ref) {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) {
    throw new Error(`Unsupported JSON Schema $ref: ${ref}`);
  }
  const parts = ref.slice(2).split('/');
  let current = rootSchema;
  for (const part of parts) {
    if (!current || typeof current !== 'object' || !(part in current)) {
      throw new Error(`Unresolvable JSON Schema $ref: ${ref}`);
    }
    current = current[part];
  }
  return current;
}

function matchesType(value, expectedType) {
  if (expectedType === 'null') return value === null;
  if (expectedType === 'array') return Array.isArray(value);
  if (expectedType === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
  if (expectedType === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (expectedType === 'integer') return typeof value === 'number' && Number.isInteger(value);
  if (expectedType === 'string') return typeof value === 'string';
  if (expectedType === 'boolean') return typeof value === 'boolean';
  return false;
}

/**
 * Validates `data` strictly against `schema` (JSON Schema Draft 2020-12 subset)
 * and returns an array of human-readable error strings.
 */
export function validateAgainstJsonSchema(data, schema, rootSchema = schema, instancePath = '$') {
  const errors = [];
  const activeSchema = schema.$ref ? resolveRef(rootSchema, schema.$ref) : schema;

  if (activeSchema.type !== undefined) {
    const allowedTypes = Array.isArray(activeSchema.type) ? activeSchema.type : [activeSchema.type];
    if (!allowedTypes.some((t) => matchesType(data, t))) {
      errors.push(`${instancePath}: expected type ${allowedTypes.join('|')}, got ${data === null ? 'null' : Array.isArray(data) ? 'array' : typeof data}`);
      return errors;
    }
  }

  if ('const' in activeSchema && data !== activeSchema.const) {
    errors.push(`${instancePath}: expected const ${JSON.stringify(activeSchema.const)}, got ${JSON.stringify(data)}`);
  }

  if (Array.isArray(activeSchema.enum) && !activeSchema.enum.includes(data)) {
    errors.push(`${instancePath}: value ${JSON.stringify(data)} not in enum [${activeSchema.enum.join(', ')}]`);
  }

  if (typeof data === 'string') {
    if (typeof activeSchema.minLength === 'number' && data.length < activeSchema.minLength) {
      errors.push(`${instancePath}: string length ${data.length} < minLength ${activeSchema.minLength}`);
    }
    if (typeof activeSchema.pattern === 'string') {
      const re = new RegExp(activeSchema.pattern);
      if (!re.test(data)) {
        errors.push(`${instancePath}: string "${data}" does not match pattern /${activeSchema.pattern}/`);
      }
    }
  }

  if (typeof data === 'number') {
    if (typeof activeSchema.minimum === 'number' && data < activeSchema.minimum) {
      errors.push(`${instancePath}: number ${data} < minimum ${activeSchema.minimum}`);
    }
    if (typeof activeSchema.maximum === 'number' && data > activeSchema.maximum) {
      errors.push(`${instancePath}: number ${data} > maximum ${activeSchema.maximum}`);
    }
  }

  if (Array.isArray(data)) {
    if (typeof activeSchema.minItems === 'number' && data.length < activeSchema.minItems) {
      errors.push(`${instancePath}: array length ${data.length} < minItems ${activeSchema.minItems}`);
    }
    if (typeof activeSchema.maxItems === 'number' && data.length > activeSchema.maxItems) {
      errors.push(`${instancePath}: array length ${data.length} > maxItems ${activeSchema.maxItems}`);
    }
    if (activeSchema.items) {
      for (let i = 0; i < data.length; i += 1) {
        errors.push(...validateAgainstJsonSchema(data[i], activeSchema.items, rootSchema, `${instancePath}[${i}]`));
      }
    }
  }

  if (data !== null && typeof data === 'object' && !Array.isArray(data)) {
    if (Array.isArray(activeSchema.required)) {
      for (const reqKey of activeSchema.required) {
        if (!Object.prototype.hasOwnProperty.call(data, reqKey)) {
          errors.push(`${instancePath}: missing required property "${reqKey}"`);
        }
      }
    }

    const props = activeSchema.properties ?? {};
    for (const key of Object.keys(data)) {
      if (Object.prototype.hasOwnProperty.call(props, key)) {
        errors.push(...validateAgainstJsonSchema(data[key], props[key], rootSchema, `${instancePath}.${key}`));
      } else if (activeSchema.additionalProperties === false) {
        errors.push(`${instancePath}: unexpected additional property "${key}"`);
      } else if (activeSchema.additionalProperties && typeof activeSchema.additionalProperties === 'object') {
        errors.push(
          ...validateAgainstJsonSchema(data[key], activeSchema.additionalProperties, rootSchema, `${instancePath}.${key}`)
        );
      }
    }
  }

  return errors;
}

/**
 * Promulgated City of Cape Town Municipal Planning By-law (MPBL) / DMS
 * commencement dates. Unpromulgated or provisional future dates are rejected.
 */
export const PROMULGATED_COCT_MPBL_EFFECTIVE_DATES = Object.freeze([
  '2015-07-01',
  '2019-08-01',
  '2025-10-01',
]);

/**
 * Official CoCT DMS Schedule 3 Item 22 SR1 erf-extent tier boundaries (6 bands).
 */
const EXPECTED_SR1_ITEM22_BANDS = Object.freeze([
  { minAreaSqm: 0, maxAreaSqm: 200, floorFactor: 1.0, maxFloorSpaceSqm: null, maxHeightRoofM: 10.0, streetSetbackM: 1.0 },
  { minAreaSqm: 200, maxAreaSqm: 350, floorFactor: 1.0, maxFloorSpaceSqm: null, maxHeightRoofM: 10.0, streetSetbackM: 1.5 },
  { minAreaSqm: 350, maxAreaSqm: 650, floorFactor: 1.0, maxFloorSpaceSqm: null, maxHeightRoofM: 10.0, streetSetbackM: 3.5 },
  { minAreaSqm: 650, maxAreaSqm: 1000, floorFactor: null, maxFloorSpaceSqm: 1500, maxHeightRoofM: 11.0, streetSetbackM: 3.5 },
  { minAreaSqm: 1000, maxAreaSqm: 2000, floorFactor: null, maxFloorSpaceSqm: 1500, maxHeightRoofM: 11.0, streetSetbackM: 4.5 },
  { minAreaSqm: 2000, maxAreaSqm: null, floorFactor: null, maxFloorSpaceSqm: 1500, maxHeightRoofM: 11.0, streetSetbackM: 6.0 },
]);

/**
 * Canonical CoCT DMS Schedule 3 item ranges per zone family.
 * Used to verify citations and reject cross-family item number collisions.
 */
const ZONE_FAMILY_ITEM_RANGES = Object.freeze({
  SR1: { family: 'SR1', minItem: 21, maxItem: 22 },
  SR2: { family: 'SR2', minItem: 26, maxItem: 27 },
  GR1: { family: 'GR1', minItem: 34, maxItem: 35 },
  GR2: { family: 'GR2-GR6', minItem: 40, maxItem: 41 },
  GR3: { family: 'GR2-GR6', minItem: 40, maxItem: 41 },
  GR4: { family: 'GR2-GR6', minItem: 40, maxItem: 41 },
  GR5: { family: 'GR2-GR6', minItem: 40, maxItem: 41 },
  GR6: { family: 'GR2-GR6', minItem: 40, maxItem: 41 },
  CO1: { family: 'CO1', minItem: 46, maxItem: 47 },
  CO2: { family: 'CO2', minItem: 48, maxItem: 49 },
  LB1: { family: 'LB1', minItem: 50, maxItem: 51 },
  LB2: { family: 'LB2', minItem: 55, maxItem: 56 },
  GB1: { family: 'GB1-GB7', minItem: 59, maxItem: 60 },
  GB2: { family: 'GB1-GB7', minItem: 59, maxItem: 60 },
  GB3: { family: 'GB1-GB7', minItem: 59, maxItem: 60 },
  GB4: { family: 'GB1-GB7', minItem: 59, maxItem: 60 },
  GB5: { family: 'GB1-GB7', minItem: 59, maxItem: 60 },
  GB6: { family: 'GB1-GB7', minItem: 59, maxItem: 60 },
  GB7: { family: 'GB1-GB7', minItem: 59, maxItem: 60 },
  MU1: { family: 'MU1-MU3', minItem: 63, maxItem: 64 },
  MU2: { family: 'MU1-MU3', minItem: 63, maxItem: 64 },
  MU3: { family: 'MU1-MU3', minItem: 63, maxItem: 64 },
  GI1: { family: 'GI1-GI2', minItem: 67, maxItem: 68 },
  GI2: { family: 'GI1-GI2', minItem: 67, maxItem: 68 },
  OS1: { family: 'OS1', minItem: 83, maxItem: 84 },
  OS2: { family: 'OS2', minItem: 86, maxItem: 87 },
  OS3: { family: 'OS3', minItem: 89, maxItem: 90 },
});

function extractItemNumbers(reference) {
  if (typeof reference !== 'string') return [];
  const items = [];
  const rangeMatch = reference.match(/Items?\s+(\d+)\s*[-–]\s*(\d+)/i);
  if (rangeMatch) {
    const start = Number(rangeMatch[1]);
    const end = Number(rangeMatch[2]);
    if (Number.isInteger(start) && Number.isInteger(end) && end >= start && end - start <= 20) {
      for (let n = start; n <= end; n += 1) {
        items.push(n);
      }
      return items;
    }
  }
  const singleMatches = reference.matchAll(/Item\s+(\d+)/gi);
  for (const m of singleMatches) {
    const n = Number(m[1]);
    if (Number.isInteger(n)) items.push(n);
  }
  return items;
}

/**
 * Runs both JSON Schema validation and statutory semantic invariants on a schedule object.
 */
export function verifyDmsScheduleDocument(scheduleDoc, schemaDoc) {
  const errors = validateAgainstJsonSchema(scheduleDoc, schemaDoc);

  if (scheduleDoc && typeof scheduleDoc === 'object' && !Array.isArray(scheduleDoc)) {
    // 1. Promulgated effectiveDate & non-provisional version guard
    if (
      typeof scheduleDoc.effectiveDate === 'string' &&
      !PROMULGATED_COCT_MPBL_EFFECTIVE_DATES.includes(scheduleDoc.effectiveDate)
    ) {
      errors.push(
        `$.effectiveDate: "${scheduleDoc.effectiveDate}" is not a promulgated CoCT MPBL commencement date (expected one of: ${PROMULGATED_COCT_MPBL_EFFECTIVE_DATES.join(', ')})`
      );
    }
    if (typeof scheduleDoc.version === 'string' && /provisional/i.test(scheduleDoc.version)) {
      errors.push(`$.version: "${scheduleDoc.version}" must not reference a provisional/unpromulgated schedule`);
    }

    // 2. Zone code integrity, Schedule 3 item range & cross-family collision checks, and golden assertions
    if (scheduleDoc.zones && typeof scheduleDoc.zones === 'object') {
      const itemOwnership = new Map(); // itemNumber -> { family, zoneCode, path }

      for (const [key, zone] of Object.entries(scheduleDoc.zones)) {
        if (!zone || typeof zone !== 'object') continue;
        if (zone.code !== key) {
          errors.push(`$.zones.${key}.code: expected "${key}", got "${zone.code}"`);
        }

        const expectedRange = ZONE_FAMILY_ITEM_RANGES[key];
        if (expectedRange) {
          const checkCitation = (ref, pathLabel) => {
            const citedItems = extractItemNumbers(ref);
            if (citedItems.length === 0) {
              errors.push(`${pathLabel}: could not extract CoCT DMS Schedule 3 item number from "${ref}"`);
              return;
            }
            for (const itemNum of citedItems) {
              if (itemNum < expectedRange.minItem || itemNum > expectedRange.maxItem) {
                errors.push(
                  `${pathLabel}: cited DMS Item ${itemNum} is outside ${expectedRange.family} statutory range (Items ${expectedRange.minItem}-${expectedRange.maxItem})`
                );
              }
              const existing = itemOwnership.get(itemNum);
              if (existing && existing.family !== expectedRange.family) {
                errors.push(
                  `${pathLabel}: DMS Item ${itemNum} collides across zone families (${expectedRange.family}/${key} vs ${existing.family}/${existing.zoneCode} at ${existing.path})`
                );
              } else if (!existing) {
                itemOwnership.set(itemNum, { family: expectedRange.family, zoneCode: key, path: pathLabel });
              }
            }
          };

          if (typeof zone.bylawSection === 'string') {
            checkCitation(zone.bylawSection, `$.zones.${key}.bylawSection`);
          }
          for (const tier of ['primaryUses', 'additionalUses', 'consentUses']) {
            if (!Array.isArray(zone[tier])) continue;
            for (let idx = 0; idx < zone[tier].length; idx += 1) {
              const entry = zone[tier][idx];
              if (entry && typeof entry.sectionReference === 'string') {
                checkCitation(entry.sectionReference, `$.zones.${key}.${tier}[${idx}].sectionReference`);
              }
            }
          }
        }

        const allUseBuckets = [
          ['primaryUses', zone.primaryUses],
          ['additionalUses', zone.additionalUses],
          ['consentUses', zone.consentUses],
        ];
        for (const [bucketName, entries] of allUseBuckets) {
          if (!Array.isArray(entries)) continue;
          for (let idx = 0; idx < entries.length; idx += 1) {
            const useEntry = entries[idx];
            if (!useEntry || typeof useEntry !== 'object') continue;
            if (BANNED_FABRICATED_DMS_USES.has(useEntry.useName)) {
              errors.push(
                `$.zones.${key}.${bucketName}[${idx}].useName: "${useEntry.useName}" is not a canonical CoCT DMS 2015 defined use (use "Business premises" or "Place of entertainment")`,
              );
            }
            if (
              DISALLOWED_ALCOHOL_ZONES.has(key) &&
              useEntry.useName === 'Sale of alcoholic beverages'
            ) {
              errors.push(
                `$.zones.${key}.${bucketName}[${idx}].useName: "Sale of alcoholic beverages" is not permitted in DMS 2015 zone ${key}`,
              );
            }
          }
        }
      }

      // Golden statutory assertion: SR1 has no coverage cap and includes 2019 third-dwelling & 2025 SSRU rights without fabricated MPBL §35 / 120 m² cap
      const sr1 = scheduleDoc.zones.SR1;
      if (sr1 && typeof sr1 === 'object') {
        if (sr1.maxCoveragePct !== null) {
          errors.push(`$.zones.SR1.maxCoveragePct: DMS Item 22 imposes no SR1 coverage limit (expected null, got ${JSON.stringify(sr1.maxCoveragePct)})`);
        }
        const addUses = Array.isArray(sr1.additionalUses) ? sr1.additionalUses : [];
        const addUseNames = new Set(addUses.map((u) => (typeof u?.useName === 'string' ? u.useName.toLowerCase() : '')));
        for (const requiredUse of ['second dwelling', 'third dwelling', 'small-scale rental units']) {
          if (!addUseNames.has(requiredUse)) {
            errors.push(`$.zones.SR1.additionalUses: missing required statutory additional use "${requiredUse}"`);
          }
        }
        for (let idx = 0; idx < addUses.length; idx += 1) {
          const entry = addUses[idx];
          const serialized = JSON.stringify(entry);
          if (/MPBL §35/i.test(serialized)) {
            errors.push(`$.zones.SR1.additionalUses[${idx}]: contains fabricated "MPBL §35" citation`);
          }
          if (
            typeof entry?.useName === 'string' &&
            entry.useName.toLowerCase() === 'second dwelling' &&
            Array.isArray(entry.scaleConditions) &&
            entry.scaleConditions.some((sc) => sc?.metric === 'floor_area_sqm' && sc?.max === 120)
          ) {
            errors.push(`$.zones.SR1.additionalUses[${idx}]: contains fabricated 120 m² second-dwelling floor area cap`);
          }
        }
      }

      // Golden statutory assertion: GR6 matches CoCT DMS Item 41 (floor factor 5.0, coverage 60%)
      const gr6 = scheduleDoc.zones.GR6;
      if (gr6 && typeof gr6 === 'object') {
        if (gr6.maxFloorFactor !== 5.0) {
          errors.push(`$.zones.GR6.maxFloorFactor: expected 5.0 per DMS Item 41, got ${JSON.stringify(gr6.maxFloorFactor)}`);
        }
        if (gr6.maxCoveragePct !== 60) {
          errors.push(`$.zones.GR6.maxCoveragePct: expected 60 per DMS Item 41, got ${JSON.stringify(gr6.maxCoveragePct)}`);
        }
      }

      // Enforce parent-item parity across GB1-GB7 (Item 59)
      for (const gbCode of GB_ZONES) {
        const gbZone = scheduleDoc.zones[gbCode];
        if (!gbZone || typeof gbZone !== 'object') continue;
        const primaryUses = Array.isArray(gbZone.primaryUses) ? gbZone.primaryUses : [];
        const hasBusiness = primaryUses.some(
          (u) => u?.useName === 'Business premises' && u?.sectionReference === 'CoCT MPBL Item 59(a)',
        );
        const hasEntertainment = primaryUses.some(
          (u) => u?.useName === 'Place of entertainment' && u?.sectionReference === 'CoCT MPBL Item 59(a)',
        );
        if (!hasBusiness) {
          errors.push(
            `$.zones.${gbCode}.primaryUses: must include "Business premises" citing "CoCT MPBL Item 59(a)"`,
          );
        }
        if (!hasEntertainment) {
          errors.push(
            `$.zones.${gbCode}.primaryUses: must include "Place of entertainment" citing "CoCT MPBL Item 59(a)"`,
          );
        }
      }

      // Enforce parent-item parity across MU1-MU3 (Item 63)
      for (const muCode of MU_ZONES) {
        const muZone = scheduleDoc.zones[muCode];
        if (!muZone || typeof muZone !== 'object') continue;
        const primaryUses = Array.isArray(muZone.primaryUses) ? muZone.primaryUses : [];
        const hasBusiness = primaryUses.some(
          (u) => u?.useName === 'Business premises' && u?.sectionReference === 'CoCT MPBL Item 63(a)',
        );
        const hasEntertainment = primaryUses.some(
          (u) => u?.useName === 'Place of entertainment' && u?.sectionReference === 'CoCT MPBL Item 63(a)',
        );
        if (!hasBusiness) {
          errors.push(
            `$.zones.${muCode}.primaryUses: must include "Business premises" citing "CoCT MPBL Item 63(a)"`,
          );
        }
        if (!hasEntertainment) {
          errors.push(
            `$.zones.${muCode}.primaryUses: must include "Place of entertainment" citing "CoCT MPBL Item 63(a)"`,
          );
        }
      }
    }

    // 3. Exact 6-band SR1 Item 22 boundaries and statutory parameters
    if (Array.isArray(scheduleDoc.sr1AreaBands)) {
      if (scheduleDoc.sr1AreaBands.length !== EXPECTED_SR1_ITEM22_BANDS.length) {
        errors.push(
          `$.sr1AreaBands: expected exactly ${EXPECTED_SR1_ITEM22_BANDS.length} official CoCT DMS Item 22 bands, got ${scheduleDoc.sr1AreaBands.length}`
        );
      }

      let expectedMin = 0;
      for (let i = 0; i < scheduleDoc.sr1AreaBands.length; i += 1) {
        const band = scheduleDoc.sr1AreaBands[i];
        if (!band || typeof band !== 'object') continue;
        if (expectedMin === null) {
          errors.push(`$.sr1AreaBands[${i}]: unexpected band after unbounded top tier`);
        } else if (band.minAreaSqm !== expectedMin) {
          errors.push(`$.sr1AreaBands[${i}].minAreaSqm: expected ${expectedMin} for contiguous bands, got ${band.minAreaSqm}`);
        }
        if (band.maxAreaSqm !== null && typeof band.maxAreaSqm === 'number' && band.maxAreaSqm <= band.minAreaSqm) {
          errors.push(`$.sr1AreaBands[${i}].maxAreaSqm: must be greater than minAreaSqm (${band.minAreaSqm})`);
        }
        if (band.floorFactor === null && band.maxFloorSpaceSqm === null) {
          errors.push(`$.sr1AreaBands[${i}]: must define floorFactor or maxFloorSpaceSqm`);
        }
        if (band.coveragePct !== null) {
          errors.push(`$.sr1AreaBands[${i}].coveragePct: DMS Item 22 imposes no SR1 coverage limit (expected null, got ${JSON.stringify(band.coveragePct)})`);
        }

        const golden = EXPECTED_SR1_ITEM22_BANDS[i];
        if (golden && scheduleDoc.sr1AreaBands.length === EXPECTED_SR1_ITEM22_BANDS.length) {
          if (band.minAreaSqm !== golden.minAreaSqm || band.maxAreaSqm !== golden.maxAreaSqm) {
            errors.push(
              `$.sr1AreaBands[${i}]: expected Item 22 boundary (${golden.minAreaSqm}, ${golden.maxAreaSqm}], got (${band.minAreaSqm}, ${band.maxAreaSqm}]`
            );
          }
          if (band.floorFactor !== golden.floorFactor) {
            errors.push(`$.sr1AreaBands[${i}].floorFactor: expected ${golden.floorFactor}, got ${band.floorFactor}`);
          }
          if (band.maxFloorSpaceSqm !== golden.maxFloorSpaceSqm) {
            errors.push(`$.sr1AreaBands[${i}].maxFloorSpaceSqm: expected ${golden.maxFloorSpaceSqm}, got ${band.maxFloorSpaceSqm}`);
          }
          if (band.maxHeightRoofM !== golden.maxHeightRoofM) {
            errors.push(`$.sr1AreaBands[${i}].maxHeightRoofM: expected ${golden.maxHeightRoofM}, got ${band.maxHeightRoofM}`);
          }
          if (band.streetSetbackM !== golden.streetSetbackM) {
            errors.push(`$.sr1AreaBands[${i}].streetSetbackM: expected ${golden.streetSetbackM}, got ${band.streetSetbackM}`);
          }
        }
        expectedMin = band.maxAreaSqm;
      }
      if (scheduleDoc.sr1AreaBands.length > 0 && expectedMin !== null) {
        errors.push('$.sr1AreaBands: final band must have maxAreaSqm = null (unbounded upper tier)');
      }
    }
  }

  return errors;
}

/**
 * Validates `data/statutory/coct-liquor-bylaw-2013.json` against its strict JSON Schema
 * and checks cross-schedule semantic invariants (all DMS zones mapped, off-consumption
 * starts at 09:00, Category 2 cannot extend on-consumption hours under Section 6(5)).
 */
export function verifyLiquorBylawScheduleDocument(liquorDoc, liquorSchemaDoc, dmsScheduleDoc = null) {
  const errors = validateAgainstJsonSchema(liquorDoc, liquorSchemaDoc);

  if (liquorDoc && typeof liquorDoc === 'object' && !Array.isArray(liquorDoc)) {
    const categories = liquorDoc.categories ?? {};
    for (const [key, cat] of Object.entries(categories)) {
      if (cat && typeof cat === 'object' && cat.id !== key) {
        errors.push(`$.categories.${key}.id: expected "${key}", got "${cat.id}"`);
      }
    }

    if (categories.CATEGORY_2 && categories.CATEGORY_2.extendedHoursEligible !== false) {
      errors.push('$.categories.CATEGORY_2.extendedHoursEligible: must be false per Section 6(5)');
    }

    if (liquorDoc.offConsumption && liquorDoc.offConsumption.standardOpeningTime !== '09:00') {
      errors.push(
        `$.offConsumption.standardOpeningTime: expected "09:00" per Section 5, got "${liquorDoc.offConsumption.standardOpeningTime}"`,
      );
    }

    if (liquorDoc.zoneCategoryMap && typeof liquorDoc.zoneCategoryMap === 'object') {
      for (const [zoneCode, categoryId] of Object.entries(liquorDoc.zoneCategoryMap)) {
        if (!Object.prototype.hasOwnProperty.call(categories, categoryId)) {
          errors.push(`$.zoneCategoryMap.${zoneCode}: references unknown category "${categoryId}"`);
        }
      }
      if (dmsScheduleDoc?.zones && typeof dmsScheduleDoc.zones === 'object') {
        for (const zoneCode of Object.keys(dmsScheduleDoc.zones)) {
          if (!Object.prototype.hasOwnProperty.call(liquorDoc.zoneCategoryMap, zoneCode)) {
            errors.push(`$.zoneCategoryMap: missing mapping for CoCT DMS 2015 zone "${zoneCode}"`);
          }
        }
      }
    }
  }

  return errors;
}

function main() {
  const schedulePath = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_SCHEDULE_PATH;
  const schemaPath = process.argv[3] ? path.resolve(process.argv[3]) : DEFAULT_SCHEMA_PATH;
  const validateLiquorToo = !process.argv[2];

  let schemaDoc;
  let scheduleDoc;
  try {
    schemaDoc = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
  } catch (err) {
    console.error(`[verify-dms-schedule] Failed to read/parse schema at ${schemaPath}: ${err.message}`);
    process.exit(1);
  }

  try {
    scheduleDoc = JSON.parse(fs.readFileSync(schedulePath, 'utf8'));
  } catch (err) {
    console.error(`[verify-dms-schedule] Failed to read/parse schedule at ${schedulePath}: ${err.message}`);
    process.exit(1);
  }

  const errors = verifyDmsScheduleDocument(scheduleDoc, schemaDoc);

  let liquorCategoryCount = 0;
  let liquorVersion = '';
  if (validateLiquorToo) {
    let liquorSchemaDoc;
    let liquorDoc;
    try {
      liquorSchemaDoc = JSON.parse(fs.readFileSync(DEFAULT_LIQUOR_SCHEMA_PATH, 'utf8'));
    } catch (err) {
      console.error(
        `[verify-dms-schedule] Failed to read/parse liquor schema at ${DEFAULT_LIQUOR_SCHEMA_PATH}: ${err.message}`,
      );
      process.exit(1);
    }
    try {
      liquorDoc = JSON.parse(fs.readFileSync(DEFAULT_LIQUOR_SCHEDULE_PATH, 'utf8'));
    } catch (err) {
      console.error(
        `[verify-dms-schedule] Failed to read/parse liquor schedule at ${DEFAULT_LIQUOR_SCHEDULE_PATH}: ${err.message}`,
      );
      process.exit(1);
    }
    const liquorErrors = verifyLiquorBylawScheduleDocument(liquorDoc, liquorSchemaDoc, scheduleDoc);
    errors.push(...liquorErrors.map((e) => `[coct-liquor-bylaw-2013] ${e}`));
    liquorCategoryCount = Object.keys(liquorDoc.categories ?? {}).length;
    liquorVersion = liquorDoc.version ?? '';
  }

  if (errors.length > 0) {
    console.error(`[verify-dms-schedule] FAIL — ${errors.length} schema/invariant violation(s):`);
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const zoneCount = Object.keys(scheduleDoc.zones).length;
  const bandCount = scheduleDoc.sr1AreaBands.length;
  console.log(
    `[verify-dms-schedule] PASS — ${zoneCount} CoCT DMS 2015 zones and ${bandCount} SR1 bands validated against schema (version: ${scheduleDoc.version})${validateLiquorToo ? `; ${liquorCategoryCount} CoCT 2013 Liquor By-law categories validated (version: ${liquorVersion})` : ''}.`
  );
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  main();
}
