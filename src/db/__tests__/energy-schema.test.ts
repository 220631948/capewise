/**
 * ============================================================
 * FILE: src/db/__tests__/energy-schema.test.ts
 * PURPOSE:
 *   Guards the PBI-043 energy_readings table definition. Asserts the
 *   telemetry columns exist, that kWh columns are floating point (a
 *   meter reading of 15.4 kWh must not be truncated) and that the
 *   table is registered under the expected SQL name.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getTableName } from 'drizzle-orm';
import { energyReadings } from '../schema.js';

test('energy schema: table is registered as energy_readings', () => {
  assert.equal(getTableName(energyReadings), 'energy_readings');
});

test('energy schema: required telemetry columns exist', () => {
  for (const col of ['id', 'propertyId', 'userId', 'readingAt', 'source', 'consumptionKwh']) {
    assert.ok(energyReadings[col as keyof typeof energyReadings], `${col} column must exist`);
  }
});

test('energy schema: kWh columns are floating point, not integer', () => {
  for (const col of ['consumptionKwh', 'productionKwh', 'storedKwh'] as const) {
    const column = energyReadings[col];
    assert.equal(column.columnType, 'PgDoublePrecision', `${col} must be double precision`);
  }
});
