/**
 * ============================================================
 * FILE: src/db/__tests__/energy-migration.test.ts
 * PURPOSE:
 *   Guards the PBI-043 migration contract: the up migration must be
 *   additive-only (creates energy_readings and nothing else, drops
 *   nothing) and the down migration must reverse exactly that one
 *   object. The up file is hand-trimmed from drizzle-kit output, so
 *   this test is the regression guard for that trim.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const migrationsDir = fileURLToPath(new URL('../../../drizzle/', import.meta.url));
const up = readFileSync(`${migrationsDir}0000_add_energy_readings.sql`, 'utf8');
const down = readFileSync(`${migrationsDir}0000_add_energy_readings.down.sql`, 'utf8');

test('migration: up creates energy_readings only', () => {
  const created = [...up.matchAll(/CREATE TABLE "(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(created, ['energy_readings']);
});

test('migration: up is additive-only (drops nothing)', () => {
  assert.ok(!/DROP\s+(TABLE|COLUMN|SCHEMA|INDEX)/i.test(up), 'up migration must not drop objects');
});

test('migration: up keeps the fractional kWh column types', () => {
  assert.match(up, /"consumption_kwh" double precision NOT NULL/);
});

test('migration: down drops exactly energy_readings', () => {
  const dropped = [...down.matchAll(/DROP TABLE "(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(dropped, ['energy_readings']);
});
