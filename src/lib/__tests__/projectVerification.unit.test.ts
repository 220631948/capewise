/**
 * ============================================================
 * FILE: src/lib/__tests__/projectVerification.unit.test.ts
 * PURPOSE:
 *   Unit tests for pure deterministic project verification, bookmark
 *   navigation handoff, dossier parcel promotion, spatial findings
 *   aggregation, and preflight evaluation helpers.
 *
 * RESPONSIBILITIES:
 *   - Verify resolveBookmarkNavigation handles feature IDs, valid coords, and Null Island
 *   - Verify extractAdoptableDossierParcels deduplicates dossier parcels
 *   - Verify buildSpatialFindingsSummary aggregates provenance and reopen URLs
 *   - Verify evaluateProjectPreflight enforces linked parcel, live-cadastre,
 *     statutory dossier, and unverified field photo separation rules
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test discovered by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/lib/projectVerification
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial unit test suite for ProjectDetailPage verification helpers.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSpatialFindingsSummary,
  buildStatutoryDossierReopenUrl,
  evaluateProjectPreflight,
  extractAdoptableDossierParcels,
  resolveBookmarkNavigation,
} from '@/lib/projectVerification';
import type { StatutoryDossierRecord } from '@/types/statutoryDossier';
import type { ProjectEvidence } from '@/hooks/useProjectEvidence';

function makeDossier(overrides: Partial<StatutoryDossierRecord> = {}): StatutoryDossierRecord {
  return {
    id: 'dossier-1',
    projectId: 'proj-1',
    ownerUid: 'user-1',
    tenantId: 'tenant-1',
    dossierType: 'rezoning',
    erfNumber: '14289',
    parcelId: 'cct-14289',
    suburb: 'Sea Point',
    title: 'Erf 14289 Rezoning Assessment',
    version: 2,
    provenance: {
      parcelSource: 'live-cadastre',
      heritageSource: null,
      datasetId: 'cct-parcels',
      retrievedAt: '2026-12-20T10:00:00.000Z',
    },
    payload: {},
    createdAt: '2026-12-19T10:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
    ...overrides,
  };
}

function makeEvidence(overrides: Partial<ProjectEvidence> = {}): ProjectEvidence {
  return {
    id: 'ev-1',
    projectId: 'proj-1',
    ownerUid: 'user-1',
    type: 'image',
    url: 'https://example.test/photo.jpg',
    caption: 'site-front.jpg',
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
    ...overrides,
  };
}

describe('projectVerification helpers', () => {
  it('resolves feature bookmarks with parcel ID to /app/parcel/:id', () => {
    const target = resolveBookmarkNavigation({
      type: 'feature',
      featureRef: { id: 'cct-14289' },
      mapState: { lng: 18.39, lat: -33.92, zoom: 16 },
    });
    assert.deepEqual(target, { to: '/app/parcel/cct-14289' });
  });

  it('resolves map-state bookmarks with valid EPSG:4326 coords to buildCameraHandoff', () => {
    const target = resolveBookmarkNavigation({
      type: 'map-state',
      mapState: { lng: 18.4241, lat: -33.9249, zoom: 15 },
    });
    assert.equal(target.to, '/app/map');
    assert.deepEqual(target.state?.mapHandoff, {
      mode: 'camera',
      center: [18.4241, -33.9249],
      zoom: 15,
    });
  });

  it('rejects Null Island [0, 0] in bookmark mapState and falls back to /app/map without camera handoff', () => {
    const target = resolveBookmarkNavigation({
      type: 'map-state',
      mapState: { lng: 0, lat: 0, zoom: 14 },
    });
    assert.deepEqual(target, { to: '/app/map' });
  });

  it('builds canonical reopen URLs for rezoning, heritage, and valuation_appeal dossiers', () => {
    assert.equal(
      buildStatutoryDossierReopenUrl(makeDossier({ dossierType: 'rezoning' })),
      '/app/planning/wizard?erf=14289&projectId=proj-1&dossierId=dossier-1'
    );
    assert.equal(
      buildStatutoryDossierReopenUrl(makeDossier({ id: 'd-2', dossierType: 'heritage' })),
      '/app/heritage?erf=14289&projectId=proj-1&dossierId=d-2'
    );
    assert.equal(
      buildStatutoryDossierReopenUrl(makeDossier({ id: 'd-3', dossierType: 'valuation_appeal' })),
      '/app/appeals?erf=14289&projectId=proj-1&dossierId=d-3'
    );
  });

  it('deduplicates adoptable dossier parcels while preserving provenance', () => {
    const parcels = extractAdoptableDossierParcels([
      makeDossier({ id: 'd-1', parcelId: 'cct-14289', erfNumber: '14289', suburb: 'Sea Point' }),
      makeDossier({ id: 'd-2', parcelId: 'cct-14289', erfNumber: '14289', suburb: 'Sea Point', dossierType: 'heritage' }),
      makeDossier({
        id: 'd-3',
        parcelId: 'wcgp-1029',
        erfNumber: '1029',
        suburb: 'Cafda Village',
        provenance: {
          parcelSource: 'DEMO_FIXTURE_CADASTRE',
          heritageSource: 'cct-hpoz-static-seed',
          datasetId: null,
          retrievedAt: '2026-12-20T12:00:00.000Z',
        },
      }),
    ]);

    assert.equal(parcels.length, 2);
    assert.equal(parcels[0].parcelId, 'cct-14289');
    assert.equal(parcels[0].source, 'live-cadastre');
    assert.equal(parcels[1].parcelId, 'wcgp-1029');
    assert.equal(parcels[1].source, 'DEMO_FIXTURE_CADASTRE');
  });

  it('aggregates deterministic spatial findings with provenance and linked parcel matching', () => {
    const summary = buildSpatialFindingsSummary(
      {
        parcelId: 'cct-14289',
        erfNumber: '14289',
        suburb: 'Sea Point',
        source: 'live-cadastre',
        linkedAt: '2026-12-20T09:00:00.000Z',
      },
      [
        makeDossier({
          id: 'd-1',
          dossierType: 'heritage',
          provenance: {
            parcelSource: 'live-cadastre',
            heritageSource: 'cct-odp-split3-live',
            datasetId: 'cct-hpoz',
            retrievedAt: '2026-12-20T10:30:00.000Z',
          },
        }),
        makeDossier({
          id: 'd-2',
          parcelId: 'cct-9999',
          erfNumber: '9999',
          suburb: 'Gardens',
        }),
      ]
    );

    assert.equal(summary.totalCount, 2);
    assert.equal(summary.matchingLinkedParcelCount, 1);
    assert.equal(summary.liveCadastreCount, 2);
    assert.equal(summary.findings[0].heritageSource, 'cct-odp-split3-live');
    assert.equal(summary.findings[0].matchesLinkedParcel, true);
    assert.equal(summary.findings[1].matchesLinkedParcel, false);
  });

  it('evaluates preflight checklist as incomplete when unlinked and ready when live parcel + dossiers exist', () => {
    const unlinked = evaluateProjectPreflight({}, [], [makeEvidence()]);
    assert.equal(unlinked.isReadyForPrint, false);
    assert.equal(unlinked.passedRequiredCount, 0);
    assert.equal(unlinked.totalRequiredCount, 3);
    const separationCheck = unlinked.checks.find((c) => c.id === 'evidence-separation');
    assert.ok(separationCheck?.detail.includes('uploaded · not verified'));

    const demoParcel = evaluateProjectPreflight(
      {
        linkedParcel: {
          parcelId: 'wcgp-1029',
          erfNumber: '1029',
          suburb: 'Cafda Village',
          source: 'DEMO_FIXTURE_CADASTRE',
          linkedAt: '2026-12-20T09:00:00.000Z',
        },
      },
      [makeDossier({ parcelId: 'wcgp-1029', erfNumber: '1029' })],
      []
    );
    assert.equal(demoParcel.isReadyForPrint, false);
    assert.equal(demoParcel.checks.find((c) => c.id === 'live-cadastre')?.status, 'warn');

    const ready = evaluateProjectPreflight(
      {
        linkedParcel: {
          parcelId: 'cct-14289',
          erfNumber: '14289',
          suburb: 'Sea Point',
          source: 'live-cadastre',
          linkedAt: '2026-12-20T09:00:00.000Z',
        },
      },
      [makeDossier()],
      [makeEvidence()]
    );
    assert.equal(ready.isReadyForPrint, true);
    assert.equal(ready.passedRequiredCount, 3);
    assert.equal(ready.unverifiedPhotoCount, 1);
  });

  it('surfaces persisted due_diligence dossiers in findings summary and preflight while keeping field photos segregated', () => {
    const ddDossier = makeDossier({
      id: 'dd-1',
      dossierType: 'due_diligence',
      title: 'Portfolio Due Diligence (2 parcels · 2 docs)',
      payload: {
        overallSummary: {
          totalDocuments: 2,
          matchCount: 5,
          mismatchCount: 1,
          unverifiedCount: 2,
        },
      },
    });

    assert.equal(
      buildStatutoryDossierReopenUrl(ddDossier),
      '/app/projects/proj-1?tab=findings&dossierId=dd-1'
    );

    const summary = buildSpatialFindingsSummary(
      {
        parcelId: 'cct-14289',
        erfNumber: '14289',
        suburb: 'Sea Point',
        source: 'live-cadastre',
        linkedAt: '2026-12-28T09:00:00.000Z',
      },
      [ddDossier]
    );

    assert.equal(summary.dueDiligenceCount, 1);
    assert.deepEqual(summary.findings[0].dueDiligenceSummary, {
      totalDocuments: 2,
      matchCount: 5,
      mismatchCount: 1,
      unverifiedCount: 2,
    });

    const preflight = evaluateProjectPreflight(
      {
        linkedParcel: {
          parcelId: 'cct-14289',
          erfNumber: '14289',
          suburb: 'Sea Point',
          source: 'live-cadastre',
          linkedAt: '2026-12-28T09:00:00.000Z',
        },
      },
      [ddDossier],
      [makeEvidence()]
    );

    assert.equal(preflight.isReadyForPrint, true);
    assert.equal(preflight.dueDiligenceDossierCount, 1);
    assert.equal(preflight.unverifiedPhotoCount, 1);
    const dossierCheck = preflight.checks.find((c) => c.id === 'statutory-dossier');
    assert.ok(dossierCheck?.detail.includes('1 document due diligence'));
    const photoCheck = preflight.checks.find((c) => c.id === 'evidence-separation');
    assert.ok(photoCheck?.detail.includes('uploaded · not verified'));
  });
});
