/**
 * ============================================================
 * FILE: src/db/__tests__/energy-operations.test.ts
 * PURPOSE:
 *   Guards the PBI-043 energy CRUD helpers' inactive-SQL contract:
 *   with SQL_HOST unset every helper must return its documented no-op
 *   instead of throwing or opening a connection.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

// isSqlActive() reads SQL_HOST per call, so unsetting it here is enough.
delete process.env.SQL_HOST;
delete process.env.CLOUD_SQL_CONNECTION_NAME;

const { saveEnergyReading, getEnergyReadings, deleteEnergyReading } = await import('../operations.js');

test('saveEnergyReading returns null when SQL is inactive', async () => {
  const result = await saveEnergyReading('erf-12345', {
    userUid: 'uid-1',
    userEmail: 'a@example.com',
    readingAt: new Date('2026-10-28T10:00:00Z'),
    source: 'solar',
    consumptionKwh: 15.4
  });
  assert.equal(result, null);
});

test('getEnergyReadings returns [] when SQL is inactive', async () => {
  const result = await getEnergyReadings('erf-12345', { uid: 'uid-1', isSuperAdmin: false });
  assert.deepEqual(result, []);
});

test('deleteEnergyReading reports sql_not_active instead of throwing', async () => {
  const result = await deleteEnergyReading(1);
  assert.deepEqual(result, { success: false, reason: 'sql_not_active' });
});
