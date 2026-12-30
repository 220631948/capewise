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
 * Runs both JSON Schema validation and statutory semantic invariants on a schedule object.
 */
export function verifyDmsScheduleDocument(scheduleDoc, schemaDoc) {
  const errors = validateAgainstJsonSchema(scheduleDoc, schemaDoc);

  if (scheduleDoc && typeof scheduleDoc === 'object' && !Array.isArray(scheduleDoc)) {
    if (scheduleDoc.zones && typeof scheduleDoc.zones === 'object') {
      for (const [key, zone] of Object.entries(scheduleDoc.zones)) {
        if (zone && typeof zone === 'object' && zone.code !== key) {
          errors.push(`$.zones.${key}.code: expected "${key}", got "${zone.code}"`);
        }
        if (
          zone &&
          typeof zone === 'object' &&
          typeof zone.maxHeightM === 'number' &&
          typeof zone.maxHeightRoofM === 'number' &&
          zone.maxHeightRoofM < zone.maxHeightM
        ) {
          errors.push(
            `$.zones.${key}.maxHeightRoofM: (${zone.maxHeightRoofM}) must be >= maxHeightM (${zone.maxHeightM})`
          );
        }
      }
    }

    if (Array.isArray(scheduleDoc.sr1AreaBands)) {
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
        expectedMin = band.maxAreaSqm;
      }
      if (scheduleDoc.sr1AreaBands.length > 0 && expectedMin !== null) {
        errors.push('$.sr1AreaBands: final band must have maxAreaSqm = null (unbounded upper tier)');
      }
    }
  }

  return errors;
}

function main() {
  const schedulePath = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_SCHEDULE_PATH;
  const schemaPath = process.argv[3] ? path.resolve(process.argv[3]) : DEFAULT_SCHEMA_PATH;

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
    `[verify-dms-schedule] PASS — ${zoneCount} CoCT DMS 2015 zones and ${bandCount} SR1 bands validated against schema (version: ${scheduleDoc.version}).`
  );
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  main();
}
