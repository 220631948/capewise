/**
 * ============================================================
 * FILE: scripts/planning-changes-api.test.ts
 * PURPOSE:
 *   Unit tests verifying that `UrbanChangeDetectionService` and
 *   `GET /api/planning/changes` serve persisted municipal parcel change
 *   events with tenant isolation, zero hardcoded Retreat/Cafda Village
 *   fixtures, and aligned `VerificationStatus` query validation.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite for persisted planning changes API.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ALLOWED_VERIFICATION_STATUSES,
  UrbanChangeDetectionService,
  type PersistedParcelChangeRecord,
} from '../src/services/planning/UrbanChangeDetectionService';

test('UrbanChangeDetectionService contains zero hardcoded Cafda Village or Retreat fixtures', async () => {
  const source = readFileSync('src/services/planning/UrbanChangeDetectionService.ts', 'utf8');
  const codeOnly = source.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(codeOnly.includes('obs-cafda-new-bldg-01'), false);
  assert.equal(codeOnly.includes('obs-retreat-clearing-03'), false);
  assert.equal(codeOnly.includes('Cafda Village'), false);
  assert.equal(codeOnly.includes('change-node-retreat'), false);

  // Without persisted events, returns empty array (never static fixtures)
  UrbanChangeDetectionService.setRepository({ listEvents: async () => [] });
  try {
    const observations = await UrbanChangeDetectionService.getObservations();
    assert.deepEqual(observations, []);
  } finally {
    UrbanChangeDetectionService.resetRepository();
  }
});

test('UrbanChangeDetectionService enforces tenant isolation, suburb filter, and VerificationStatus filter', async () => {
  const persisted: PersistedParcelChangeRecord[] = [
    {
      id: 'evt-camps-bay-1',
      tenantId: 'tenant-alpha',
      erfNumber: '712',
      suburb: 'Camps Bay',
      coordinates: [18.377, -33.951],
      baselineDate: '2026-01-01',
      observationDate: '2026-04-12',
      changeCategory: 'new_structure',
      confidence: 1.0,
      areaChangeM2: 420,
      verificationStatus: 'unverified',
      evidenceId: 'a9a32e2ecc074b318ee0ad136fb7e2af:BP-1:APPROVED:2026-04-12',
      changeSummary: 'Building plan BP-1 approved on 2026-04-12.',
    },
    {
      id: 'evt-other-tenant-2',
      tenantId: 'tenant-beta',
      erfNumber: '888',
      suburb: 'Camps Bay',
      coordinates: [18.379, -33.952],
      baselineDate: '2026-01-01',
      observationDate: '2026-04-13',
      changeCategory: 'increased_density',
      confidence: 1.0,
      areaChangeM2: 0,
      verificationStatus: 'confirmed_by_planner',
      evidenceId: 'coct:zoning:SR1->GR2',
      changeSummary: 'Zoning changed from SR1 to GR2.',
    },
    {
      id: 'evt-public-sea-point-3',
      erfNumber: '120',
      suburb: 'Sea Point',
      coordinates: [18.389, -33.917],
      baselineDate: '2026-01-01',
      observationDate: '2026-04-14',
      changeCategory: 'new_structure',
      confidence: 1.0,
      areaChangeM2: 310,
      verificationStatus: 'flagged_for_fieldwork',
      evidenceId: 'a9a32e2ecc074b318ee0ad136fb7e2af:BP-2:COMPLETED:2026-04-14',
      changeSummary: 'Building work completed on 2026-04-14.',
    },
  ];

  UrbanChangeDetectionService.setRepository({
    listEvents: async () => persisted,
  });

  try {
    // Tenant-alpha sees its own Camps Bay event + unscoped public Sea Point event, NEVER tenant-beta
    const alphaAll = await UrbanChangeDetectionService.getObservations(undefined, undefined, {
      tenantId: 'tenant-alpha',
    });
    assert.deepEqual(
      alphaAll.map((o) => o.id),
      ['evt-camps-bay-1', 'evt-public-sea-point-3']
    );

    // Suburb filter
    const alphaCampsBay = await UrbanChangeDetectionService.getObservations('Camps Bay', undefined, {
      tenantId: 'tenant-alpha',
    });
    assert.deepEqual(
      alphaCampsBay.map((o) => o.id),
      ['evt-camps-bay-1']
    );

    // VerificationStatus filter matches domain enum
    const flagged = await UrbanChangeDetectionService.getObservations(
      undefined,
      'flagged_for_fieldwork',
      { tenantId: 'tenant-alpha' }
    );
    assert.deepEqual(
      flagged.map((o) => o.id),
      ['evt-public-sea-point-3']
    );

    // No tenantId provided fails closed on tenant-scoped records (only public records returned)
    const unscoped = await UrbanChangeDetectionService.getObservations();
    assert.deepEqual(
      unscoped.map((o) => o.id),
      ['evt-public-sea-point-3']
    );
  } finally {
    UrbanChangeDetectionService.resetRepository();
  }
});

test('server.ts /api/planning/changes validates verification against ALLOWED_VERIFICATION_STATUSES', () => {
  assert.deepEqual(ALLOWED_VERIFICATION_STATUSES, [
    'unverified',
    'confirmed_by_planner',
    'false_positive',
    'flagged_for_fieldwork',
  ]);
  const serverSrc = readFileSync('server.ts', 'utf8');
  assert.ok(serverSrc.includes('ALLOWED_VERIFICATION_STATUSES'));
  assert.equal(serverSrc.includes("const allowedVer = ['verified', 'pending', 'flagged', undefined]"), false);
});
