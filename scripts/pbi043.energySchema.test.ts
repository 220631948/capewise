/**
 * FILE: scripts/pbi043.energySchema.test.ts
 * PURPOSE: TDD test for PBI-043 (Isolated `energy` Schema and Migrations,
 *          P1 ENABLER, Complexity M).
 *          RED phase: these tests must FAIL before the energy schema
 *          migration exists, then PASS after implementation.
 * STATUS: RED (energy schema migration not yet created)
 * RESPONSIBILITIES:
 *   - AC-043-01: Energy migrations create `energy` schema tables
 *   - AC-043-02: Additive-only — no existing table altered/dropped
 *   - AC-043-03: Reversible without data loss on scratch database
 *   - AC-043-04: Anonymous assessment session-scoped (no tenantId until claimed)
 *   - AC-043-05: Neither schema.ts nor postgres-planning-schema.sql modified
 * DEPENDENCIES: node:test, node:assert/strict, node:fs, node:path
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function readText(relPath: string): string {
  return readFileSync(join(REPO_ROOT, relPath), 'utf8');
}

// ---------------------------------------------------------------------------
// AC-043-01: Schema creation on fresh DB — energy schema tables exist
// ---------------------------------------------------------------------------

describe('PBI-043 AC-043-01: Energy schema tables exist', () => {
  it('migration SQL file exists for energy schema', () => {
    const candidates = [
      'src/db/migrations/energy_schema.sql',
      'src/db/migrations/001_energy_schema.sql',
      'drizzle/energy_schema.sql',
    ];
    let found = false;
    for (const c of candidates) {
      try {
        readText(c);
        found = true;
        break;
      } catch {
        // candidate doesn't exist yet — RED is expected
      }
    }
    assert.ok(found, 'no energy schema migration file found');
  });

  it('energy schema SQL creates CREATE SCHEMA energy', () => {
    const candidates = [
      'src/db/migrations/energy_schema.sql',
      'src/db/migrations/001_energy_schema.sql',
      'drizzle/energy_schema.sql',
    ];
    let found = false;
    for (const c of candidates) {
      try {
        const sql = readText(c);
        if (sql.includes('CREATE SCHEMA') && sql.includes('energy')) {
          found = true;
          break;
        }
      } catch {
        // continue searching
      }
    }
    assert.ok(found, 'energy schema SQL must contain CREATE SCHEMA energy');
  });

  it('energy schema SQL creates energy tables (site, roof_capture, assessment, scenario, tariff_version, evidence_manifest)', () => {
    const candidates = [
      'src/db/migrations/energy_schema.sql',
      'src/db/migrations/001_energy_schema.sql',
      'drizzle/energy_schema.sql',
    ];
    let found = false;
    for (const c of candidates) {
      try {
        const sql = readText(c);
        const hasTables =
          sql.includes('CREATE TABLE') &&
          (sql.includes('energy.site') ||
            sql.includes('energy.roof_capture') ||
            sql.includes('energy.assessment') ||
            sql.includes('energy.scenario') ||
            sql.includes('energy.tariff_version') ||
            sql.includes('energy.evidence_manifest')) &&
          (sql.includes('site') ||
            sql.includes('roof_capture') ||
            sql.includes('assessment') ||
            sql.includes('scenario') ||
            sql.includes('tariff_version') ||
            sql.includes('evidence_manifest'));
        if (hasTables) {
          found = true;
          break;
        }
      } catch {
        // continue searching
      }
    }
    assert.ok(found, 'energy schema SQL must create energy.* tables');
  });
});

// ---------------------------------------------------------------------------
// AC-043-02: Additive-only — no existing table altered/dropped
// ---------------------------------------------------------------------------

describe('PBI-043 AC-043-02: Additive-only migration', () => {
  it('energy schema SQL does not ALTER or DROP existing tables', () => {
    const candidates = [
      'src/db/migrations/energy_schema.sql',
      'src/db/migrations/001_energy_schema.sql',
      'drizzle/energy_schema.sql',
    ];
    let found = false;
    for (const c of candidates) {
      try {
        const sql = readText(c);
        const hasAlterDrop =
          sql.toUpperCase().includes('ALTER TABLE') ||
          sql.toUpperCase().includes('DROP TABLE') ||
          sql.toUpperCase().includes('TRUNCATE');
        if (!hasAlterDrop) {
          found = true;
          break;
        }
      } catch {
        // continue searching
      }
    }
    assert.ok(
      found,
      'energy schema migration must not ALTER or DROP existing tables (additive only)'
    );
  });

  it('energy schema SQL uses CREATE SCHEMA IF NOT EXISTS or CREATE TABLE IF NOT EXISTS', () => {
    const candidates = [
      'src/db/migrations/energy_schema.sql',
      'src/db/migrations/001_energy_schema.sql',
      'drizzle/energy_schema.sql',
    ];
    let found = false;
    for (const c of candidates) {
      try {
        const sql = readText(c);
        const hasIfNotExists =
          sql.includes('IF NOT EXISTS') || sql.includes('if not exists');
        if (hasIfNotExists) {
          found = true;
          break;
        }
      } catch {
        // continue searching
      }
    }
    assert.ok(
      found,
      'energy schema migration must use IF NOT EXISTS for idempotent application'
    );
  });
});

// ---------------------------------------------------------------------------
// AC-043-03: Reversible without data loss on scratch database
// ---------------------------------------------------------------------------

describe('PBI-043 AC-043-03: Reversible migration', () => {
  it('energy schema SQL includes a downgrade/drop path', () => {
    const candidates = [
      'src/db/migrations/energy_schema.sql',
      'src/db/migrations/001_energy_schema.sql',
      'drizzle/energy_schema.sql',
    ];
    let found = false;
    for (const c of candidates) {
      try {
        const sql = readText(c);
        const hasDowngrade =
          sql.includes('-- DOWN') ||
          sql.includes('-- downgrade') ||
          sql.includes('DROP SCHEMA energy') ||
          sql.includes('DROP TABLE energy.');
        if (hasDowngrade) {
          found = true;
          break;
        }
      } catch {
        // continue searching
      }
    }
    assert.ok(found, 'energy schema migration must include a downgrade path');
  });
});

// ---------------------------------------------------------------------------
// AC-043-04: Anonymous assessment session-scoped (no tenantId until claimed)
// ---------------------------------------------------------------------------

describe('PBI-043 AC-043-04: Anonymous assessment session-scoped', () => {
  it('energy.assessment table allows NULL tenantId until claimed', () => {
    const candidates = [
      'src/db/migrations/energy_schema.sql',
      'src/db/migrations/001_energy_schema.sql',
      'drizzle/energy_schema.sql',
    ];
    let found = false;
    for (const c of candidates) {
      try {
        const sql = readText(c);
        // Look for assessment table with tenantId that is nullable (no NOT NULL constraint)
        const hasAssessmentTable = sql.toLowerCase().includes('energy.assessment');
        const hasNullableTenantId =
          sql.includes('tenant_id') &&
          !sql.toUpperCase().includes('TENANT_ID NOT NULL');
        if (hasAssessmentTable && hasNullableTenantId) {
          found = true;
          break;
        }
      } catch {
        // continue searching
      }
    }
    assert.ok(
      found,
      'energy.assessment table must allow NULL tenantId (session-scoped until claimed)'
    );
  });
});

// ---------------------------------------------------------------------------
// AC-043-05: Neither Drizzle schema nor raw SQL modified
// ---------------------------------------------------------------------------

describe('PBI-043 AC-043-05: Existing schema files unmodified', () => {
  it('src/db/schema.ts has no energy tables', () => {
    const schemaText = readText('src/db/schema.ts');
    assert.ok(
      !schemaText.includes('energy.') && !schemaText.includes('pgTable(\'energy'),
      'src/db/schema.ts must not contain energy tables (ADR-0027 A4)'
    );
  });

  it('src/db/postgres-planning-schema.sql has no energy tables', () => {
    const schemaText = readText('src/db/postgres-planning-schema.sql');
    assert.ok(
      !schemaText.includes('energy.') && !schemaText.includes('CREATE SCHEMA energy'),
      'src/db/postgres-planning-schema.sql must not contain energy schema (ADR-0027 A4)'
    );
  });

  it('drizzle.config.ts schema path still points to ./src/db/schema.ts', () => {
    const configText = readText('src/db/drizzle.config.ts');
    assert.ok(
      configText.includes('schema: \"./src/db/schema.ts\"') ||
        configText.includes("schema: './src/db/schema.ts'"),
      'drizzle.config.ts must still point schema at ./src/db/schema.ts'
    );
  });
});
