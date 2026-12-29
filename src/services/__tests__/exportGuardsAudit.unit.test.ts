/**
 * ============================================================
 * FILE: src/services/__tests__/exportGuardsAudit.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying POPIA PII allowlisting, embedded attribution/license
 *   metadata, and mandatory fail-closed auditService.logAction('data_export')
 *   gating across cadastreExportService and geoExport serializers.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCadastreJsonPayload,
  buildDealsCsvContent,
  buildDealsJsonPayload,
  buildEnrichedImportCsvContent,
  DEAL_CSV_HEADERS,
  exportCadastreCsv,
  exportCadastreDxf,
  exportCadastreGeoJson,
  exportCadastreJson,
  exportDealsCsv,
  exportDealsGeoJson,
  exportDealsJson,
  exportEnrichedImportCsv,
  type CadastreExportRecord,
  type DealExportRecord,
  type EnrichedImportExportRow,
} from '../cadastreExportService';
import { auditService } from '../AuditService';
import {
  convertGeoJsonToCsv,
  convertGeoJsonToDxf,
  convertGeoJsonToKml,
} from '@/utils/geoExport';

const SAMPLE_DEAL: DealExportRecord = {
  id: 'deal-1',
  parcelId: '1029',
  projectName: 'Observatory Mixed Use',
  address: '14 Main Road, Observatory',
  stage: 'due_diligence',
  priority: 'High',
  value: 12500000,
  monthlyRatesZar: 4200,
  netAnnualYield: 8.5,
  ownerUid: 'uid-owner-secret-999',
  assignedTo: ['uid-agent-a', 'uid-agent-b'],
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-10T00:00:00Z',
  expectedCloseDate: '2027-03-31',
  notes: 'Confidential seller phone 082-555-0199 and ID number',
  zoning: 'MU2',
  floorFactor: 2.5,
  coordinates: [18.4721, -33.9389],
  tenantId: 'tenant-alpha',
  secretArbitraryField: 'MUST_NOT_EXPORT',
};

const SAMPLE_PARCEL: CadastreExportRecord = {
  id: 'erf-1029',
  erfNumber: '1029',
  address: '14 Main Road, Observatory',
  suburb: 'Observatory',
  municipality: 'City of Cape Town',
  allotmentArea: 'Cape Town',
  zoningCode: 'SR1',
  zoningDescription: 'Single Residential 1',
  extentM2: 540,
  valuationZar: 3250000,
  center: { lng: 18.4721, lat: -33.9389 },
  ownerUid: 'uid-parcel-owner-secret',
  assignedTo: ['uid-agent-z'],
  notes: 'Private owner contact details',
  internalSecret: 'LEAK_CHECK',
};

const SAMPLE_IMPORT_ROW: EnrichedImportExportRow = {
  row: 1,
  status: 'matched',
  field: null,
  reason: null,
  originalRow: {
    client_ref: 'REF-001',
    address: '14 Main Road, Observatory',
    owner_name: 'John Sensitive',
    owner_email: 'john@example.com',
    phone: '+27820001111',
    notes: 'Private negotiation note',
  },
  erfNumber: '1029',
  address: '14 MAIN RD, OBSERVATORY',
  suburb: 'OBSERVATORY',
  zoningCode: 'SR1',
  zoningDescription: 'Single Residential 1',
  extentM2: 540,
  valuationZar: 3250000,
  lng: 18.4721,
  lat: -33.9389,
  geometry: { type: 'Point' },
  provenance: 'City of Cape Town Open Data Cadastre',
  verificationStatus: 'verified',
  retrievedAt: '2026-12-28T00:00:00Z',
};

function withMockDownloadDom<T>(
  fn: (state: { clicks: number; downloads: string[] }) => Promise<T>,
): Promise<T> {
  const state = { clicks: 0, downloads: [] as string[] };
  const originalDocument = globalThis.document;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  URL.createObjectURL = () => 'blob:mock-url';
  URL.revokeObjectURL = () => {};
  globalThis.document = {
    createElement: () => ({
      href: '',
      download: '',
      style: { display: '' },
      setAttribute(name: string, val: string) {
        if (name === 'download') state.downloads.push(val);
      },
      click() {
        state.clicks += 1;
      },
    }),
    body: {
      appendChild() {},
      removeChild() {},
    },
  } as unknown as Document;

  return fn(state).finally(() => {
    globalThis.document = originalDocument;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });
}

describe('Client export PII allowlists, attribution/license, and audit gating', () => {
  test('1. Deal CSV and JSON exports strip ownerUid, assignedTo, notes, and arbitrary fields', () => {
    assert.ok(!(DEAL_CSV_HEADERS as readonly string[]).includes('Owner'));
    assert.ok(!(DEAL_CSV_HEADERS as readonly string[]).includes('AssignedTo'));
    assert.ok(!(DEAL_CSV_HEADERS as readonly string[]).includes('Notes'));

    const csv = buildDealsCsvContent([SAMPLE_DEAL]);
    assert.ok(csv.includes('Observatory Mixed Use'));
    assert.ok(!csv.includes('uid-owner-secret-999'));
    assert.ok(!csv.includes('uid-agent-a'));
    assert.ok(!csv.includes('Confidential seller phone'));
    assert.ok(!csv.includes('MUST_NOT_EXPORT'));

    const jsonPayload = buildDealsJsonPayload([SAMPLE_DEAL], 'filtered');
    const serialized = JSON.stringify(jsonPayload);
    assert.ok(jsonPayload.attribution.length > 0);
    assert.ok(jsonPayload.license.length > 0);
    assert.ok(!serialized.includes('ownerUid'));
    assert.ok(!serialized.includes('assignedTo'));
    assert.ok(!serialized.includes('Confidential seller phone'));
    assert.ok(!serialized.includes('MUST_NOT_EXPORT'));
  });

  test('2. Cadastre JSON export strips ownerUid, assignedTo, notes, and arbitrary index-signature fields', () => {
    const payload = buildCadastreJsonPayload([SAMPLE_PARCEL], 'full', { tenantId: 'tenant-alpha' });
    const serialized = JSON.stringify(payload);
    assert.ok(payload.attribution.length > 0);
    assert.ok(payload.license.length > 0);
    assert.ok(serialized.includes('14 Main Road, Observatory'));
    assert.ok(!serialized.includes('uid-parcel-owner-secret'));
    assert.ok(!serialized.includes('uid-agent-z'));
    assert.ok(!serialized.includes('Private owner contact details'));
    assert.ok(!serialized.includes('LEAK_CHECK'));
  });

  test('3. Enriched import CSV strips unallowlisted originalRow PII columns by default', () => {
    const csv = buildEnrichedImportCsvContent(
      [SAMPLE_IMPORT_ROW],
      ['client_ref', 'address', 'owner_name', 'owner_email', 'phone', 'notes'],
    );
    assert.ok(csv.includes('client_ref,address,Match Status'));
    assert.ok(csv.includes('REF-001'));
    assert.ok(!csv.includes('owner_name'));
    assert.ok(!csv.includes('John Sensitive'));
    assert.ok(!csv.includes('john@example.com'));
    assert.ok(!csv.includes('+27820001111'));
    assert.ok(!csv.includes('Private negotiation note'));
  });

  test('4. geoExport serializers embed Attribution and License in DXF, KML, and CSV', () => {
    const fc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'erf-1',
          properties: {
            erfNumber: '1029',
            attribution: 'City of Cape Town / Western Cape Government',
            license: 'City of Cape Town Open Data Terms of Use',
          },
          geometry: { type: 'Point', coordinates: [18.4721, -33.9389] },
        },
      ],
    };

    const dxf = convertGeoJsonToDxf(fc, { crs: 'lo19' });
    assert.ok(dxf.includes('999\nAttribution: City of Cape Town / Western Cape Government\n'));
    assert.ok(dxf.includes('999\nLicense: City of Cape Town Open Data Terms of Use\n'));

    const kml = convertGeoJsonToKml(fc);
    assert.ok(kml.includes('Attribution: City of Cape Town / Western Cape Government'));
    assert.ok(kml.includes('License: City of Cape Town Open Data Terms of Use'));

    const csv = convertGeoJsonToCsv(fc);
    assert.ok(csv.includes('attribution'));
    assert.ok(csv.includes('license'));
    assert.ok(csv.includes('City of Cape Town Open Data Terms of Use'));
  });

  test('5. All cadastreExportService download functions await auditService.logAction(data_export) before downloadBlob', async () => {
    const events: Array<{ action: string; metadata?: Record<string, unknown> }> = [];
    const originalLogAction = auditService.logAction.bind(auditService);
    auditService.logAction = async (payload) => {
      events.push({ action: payload.action, metadata: payload.metadata });
      return { success: true, id: `audit-${events.length}` };
    };

    try {
      await withMockDownloadDom(async (state) => {
        await exportCadastreCsv([SAMPLE_PARCEL], 'filtered', { tenantId: 'tenant-alpha' });
        await exportCadastreGeoJson([SAMPLE_PARCEL], { mode: 'filtered', tenantId: 'tenant-alpha' });
        await exportCadastreDxf([SAMPLE_PARCEL], { mode: 'filtered', crs: 'lo19', tenantId: 'tenant-alpha' });
        await exportCadastreJson([SAMPLE_PARCEL], 'filtered', { tenantId: 'tenant-alpha' });
        await exportDealsCsv([SAMPLE_DEAL], 'filtered', { tenantId: 'tenant-alpha' });
        await exportDealsGeoJson([SAMPLE_DEAL], 'filtered', { tenantId: 'tenant-alpha' });
        await exportDealsJson([SAMPLE_DEAL], 'filtered', { tenantId: 'tenant-alpha' });
        await exportEnrichedImportCsv([SAMPLE_IMPORT_ROW], ['client_ref', 'address'], { tenantId: 'tenant-alpha' });

        assert.strictEqual(events.length, 8);
        assert.strictEqual(state.clicks, 8);
        for (const ev of events) {
          assert.strictEqual(ev.action, 'data_export');
          assert.ok(typeof ev.metadata?.scope === 'string' && ev.metadata.scope.length > 0);
          assert.ok(typeof ev.metadata?.format === 'string' && ev.metadata.format.length > 0);
          assert.ok(Array.isArray(ev.metadata?.layerIds) && ev.metadata.layerIds.length > 0);
          assert.strictEqual(ev.metadata?.recordCount, 1);
        }
      });
    } finally {
      auditService.logAction = originalLogAction;
    }
  });

  test('6. Aborts download cleanly without invoking downloadBlob when auditService.logAction throws', async () => {
    const originalLogAction = auditService.logAction.bind(auditService);
    auditService.logAction = async () => {
      throw new Error('Audit service unreachable (HTTP 503)');
    };

    try {
      await withMockDownloadDom(async (state) => {
        await assert.rejects(
          () => exportDealsCsv([SAMPLE_DEAL], 'filtered', { tenantId: 'tenant-alpha' }),
          /Audit service unreachable/,
        );
        await assert.rejects(
          () => exportCadastreJson([SAMPLE_PARCEL], 'full', { tenantId: 'tenant-alpha' }),
          /Audit service unreachable/,
        );
        await assert.rejects(
          () => exportEnrichedImportCsv([SAMPLE_IMPORT_ROW], ['client_ref', 'address']),
          /Audit service unreachable/,
        );
        assert.strictEqual(state.clicks, 0, 'downloadBlob must never run when audit logging fails');
      });
    } finally {
      auditService.logAction = originalLogAction;
    }
  });
});
