/**
 * ============================================================
 * FILE: src/server/routes/surveyRoutes.test.ts
 * PURPOSE:
 *   Concurrency regression and error-handling tests for
 *   POST /api/survey/import-package in src/server/routes/surveyRoutes.ts.
 *   Verifies that filesystem I/O, AdmZip decompression, and the Python
 *   GeoPackage extractor execute asynchronously without stalling the
 *   Node.js event loop for concurrent Express requests.
 *
 * RESPONSIBILITIES:
 *   - Assert concurrent GET /api/health requests remain responsive during
 *     POST /api/survey/import-package execution
 *   - Assert event-loop lag remains bounded while extraction and photo
 *     writes run
 *   - Assert corrupt or empty ZIP entries reject cleanly and clean up
 *     temporary /tmp/capewise_import_* directories
 *   - Assert cross-tenant isolation on survey inspection and photo imports
 *     (server-side UUID generation, photo remapping, ownership validation,
 *     uncompressed photo size cap, and DB-layer tenant guards)
 *
 * ARCHITECTURE ROLE:
 *   Regression safety net for non-blocking survey package ingestion.
 *
 * KEY ELEMENTS:
 *   - monitorEventLoopDelay + concurrent /api/health polling benchmark test
 *   - Corrupt ZIP entry and empty ZIP entry cleanup tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, node:perf_hooks
 *   - express, adm-zip, child_process, crypto, fs, path
 *   - ./surveyRoutes
 *
 * DATA FLOW:
 *   Input: Base64-encoded QField survey ZIP packages over HTTP
 *   Output: Assertions over HTTP status, response JSON, event-loop lag,
 *           concurrent health latency, and /tmp directory cleanup
 *
 * AI AGENT NOTES:
 *   - Uses a temporary pure-stdlib Python stub extractor script injected via
 *     createSurveyRouter(..., { extractorScript }) so the suite runs portably
 *     in CI without requiring osgeo/gdal bindings.
 *   - Cleans up test uploads under uploads/survey/tenant_survey_concurrency_test
 *     and the temporary stub extractor directory.
 * ============================================================
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import express from 'express';
import AdmZip from 'adm-zip';
import { createSurveyRouter } from './surveyRoutes.ts';
import {
  insertFieldInspections,
  insertInspectionPhotos,
} from '../../db/surveyOperations.ts';

const ROOT_DIR = process.cwd();
const TEST_TENANT = 'tenant_survey_concurrency_test';

const STUB_EXTRACTOR_PY = `
import json
import os
import sys
import time

gpkg_path = sys.argv[1] if len(sys.argv) > 1 else ""
if not gpkg_path or not os.path.exists(gpkg_path) or os.path.getsize(gpkg_path) == 0:
    print(json.dumps({"error": f"GeoPackage missing or empty: {gpkg_path}"}))
    sys.exit(0)

# Simulate real GeoPackage extraction latency so any synchronous execFileSync
# regression immediately blocks the Node.js event loop and fails the test.
time.sleep(0.25)

print(json.dumps({
    "parcels": [
        {
            "parcel_id": "PRCL_CONCURRENCY_001",
            "erf_number": "1234",
            "suburb": "Retreat",
            "zoning_code": "SR1",
        }
    ],
    "inspections": [
        {
            "id": "insp_concurrency_001",
            "parcel_id": "PRCL_CONCURRENCY_001",
            "tenant_id": "${TEST_TENANT}",
            "surveyor_user_id": "surveyor_concurrency_test",
            "access_status": "full_access",
            "blockage_reason": "none",
            "building_condition": "good",
            "observed_land_use": "single_residential",
            "lat": "-34.0598",
            "lng": "18.4728",
            "gnss_accuracy_m": "1.2",
            "survey_timestamp": "2026-12-21T10:00:00Z",
            "notes": "Concurrency regression test inspection",
            "qa_status": "pending_review",
            "qa_notes": "",
        }
    ],
    "photos": [
        {
            "id": "photo_concurrency_001",
            "inspection_id": "insp_concurrency_001",
            "file_path": "DCIM/photo_concurrency_001.jpg",
            "caption": "Front facade",
            "compass_heading_deg": "180.0",
            "photo_timestamp": "2026-12-21T10:00:05Z",
            "sha256_hash": "",
        }
    ],
}))
`.trimStart();

function listCapewiseImportTmpDirs(): Set<string> {
  return new Set(
    fs
      .readdirSync('/tmp')
      .filter((name) => name.startsWith('capewise_import_'))
  );
}

async function waitForTempDirsCleanup(beforeSet: Set<string>, timeoutMs = 500): Promise<string[]> {
  const deadline = Date.now() + timeoutMs;
  let leaked: string[] = [];
  while (Date.now() < deadline) {
    leaked = [...listCapewiseImportTmpDirs()].filter((dir) => !beforeSet.has(dir));
    if (leaked.length === 0) return [];
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  return leaked;
}

describe('POST /api/survey/import-package async I/O & concurrency', () => {
  let srv: http.Server;
  let baseUrl: string;
  let validPackageBase64: string;
  let stubDir: string;

  before(async () => {
    stubDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'capewise_survey_stub_'));
    const stubExtractorPath = path.join(stubDir, 'stub_extract_gpkg.py');
    await fs.promises.writeFile(stubExtractorPath, STUB_EXTRACTOR_PY, 'utf8');

    const gpkgBytes = Buffer.from('SQLite format 3\0capewise-synthetic-survey-gpkg', 'utf8');
    const gpkgSha = crypto.createHash('sha256').update(gpkgBytes).digest('hex');
    const photoBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
    const manifest = {
      package_uuid: 'concurrency-test-pkg-001',
      checksums: { 'survey_data.gpkg': gpkgSha },
    };

    const zip = new AdmZip();
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest), 'utf8'));
    zip.addFile('survey_data.gpkg', gpkgBytes);
    zip.addFile('DCIM/photo_concurrency_001.jpg', photoBytes);
    validPackageBase64 = zip.toBuffer().toString('base64');

    const app = express();
    app.use(express.json({ limit: '50mb' }));
    app.get('/api/health', (_req, res) => {
      res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
    });

    const mockAuth = (req: any, _res: any, next: any) => {
      req.auth = {
        decodedToken: { uid: 'surveyor_concurrency_test' },
        identity: {
          uid: 'surveyor_concurrency_test',
          role: 'tenant_admin',
          tenantId: TEST_TENANT,
          isSuperAdmin: true,
        },
      };
      next();
    };
    const mockRole = () => (_req: any, _res: any, next: any) => next();

    app.use(createSurveyRouter(mockAuth, mockRole, { extractorScript: stubExtractorPath }));

    srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, resolve));
    const port = (srv.address() as { port: number }).port;
    baseUrl = `http://127.0.0.1:${port}`;

    // Warm up the HTTP server before timing measurements
    const warmRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(warmRes.status, 200);
  });

  after(async () => {
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    if (stubDir) {
      await fs.promises.rm(stubDir, { recursive: true, force: true });
    }
    await fs.promises.rm(path.join(ROOT_DIR, 'uploads', 'survey', TEST_TENANT), {
      recursive: true,
      force: true,
    });
  });

  it('keeps concurrent /api/health responsive and avoids blocking the event loop during import', async () => {
    const tmpBefore = listCapewiseImportTmpDirs();
    const lagMonitor = monitorEventLoopDelay({ resolution: 10 });
    lagMonitor.enable();

    const healthLatencies: number[] = [];
    let importInFlight = true;

    const healthPoller = (async () => {
      while (importInFlight) {
        const t0 = performance.now();
        const res = await fetch(`${baseUrl}/api/health`);
        assert.equal(res.status, 200);
        await res.json();
        healthLatencies.push(performance.now() - t0);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    })();

    const importStart = performance.now();
    const importRes = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-tenant-id': TEST_TENANT,
      },
      body: JSON.stringify({ packageBase64: validPackageBase64 }),
    });
    const importDurationMs = performance.now() - importStart;
    const importBody = (await importRes.json()) as Record<string, unknown>;

    importInFlight = false;
    await healthPoller;
    lagMonitor.disable();

    const maxEventLoopLagMs = lagMonitor.max / 1e6;
    const maxHealthLatencyMs = Math.max(...healthLatencies);

    assert.equal(importRes.status, 200, `Expected 200 from import-package, got ${importRes.status}`);
    assert.equal(importBody.success, true);
    assert.equal(importBody.importedInspections, 1);
    assert.equal(importBody.importedPhotos, 1);
    assert.ok(
      healthLatencies.length >= 5,
      `Expected at least 5 concurrent /api/health requests to complete during import (${importDurationMs.toFixed(1)}ms), got ${healthLatencies.length}`
    );
    assert.ok(
      maxHealthLatencyMs < 150,
      `Concurrent /api/health stalled: max latency was ${maxHealthLatencyMs.toFixed(1)}ms (import took ${importDurationMs.toFixed(1)}ms)`
    );
    assert.ok(
      maxEventLoopLagMs < 150,
      `Event loop stalled during survey import: max lag was ${maxEventLoopLagMs.toFixed(1)}ms (import took ${importDurationMs.toFixed(1)}ms)`
    );

    // Ensure temporary batch directory was cleaned up asynchronously
    const leakedDirs = await waitForTempDirsCleanup(tmpBefore);
    assert.deepEqual(leakedDirs, [], `Temp directories leaked after import: ${leakedDirs.join(', ')}`);
  });

  it('rejects corrupt ZIP entry CRC cleanly and removes temp batch directory', async () => {
    const tmpBefore = listCapewiseImportTmpDirs();

    const zip = new AdmZip();
    const payload = Buffer.from('{"package_uuid":"corrupt-crc-test","checksums":{}}', 'utf8');
    zip.addFile('manifest.json', payload);
    const zipBuf = Buffer.from(zip.toBuffer());

    // Flip bytes inside the manifest.json entry data to trigger a CRC/decompression error
    const sigOffset = zipBuf.indexOf(Buffer.from('manifest.json', 'utf8'));
    assert.ok(sigOffset > 0, 'manifest.json header must exist in zip buffer');
    const dataByteIndex = sigOffset + 'manifest.json'.length + 1;
    zipBuf[dataByteIndex] ^= 0xff;

    const res = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-tenant-id': TEST_TENANT,
      },
      body: JSON.stringify({ packageBase64: zipBuf.toString('base64') }),
    });

    assert.ok(res.status >= 400, `Corrupt ZIP entry must return error status, got ${res.status}`);

    const leakedDirs = await waitForTempDirsCleanup(tmpBefore);
    assert.deepEqual(leakedDirs, [], `Temp directories leaked after corrupt ZIP error: ${leakedDirs.join(', ')}`);
  });

  it('rejects empty ZIP entry cleanly and removes temp batch directory', async () => {
    const tmpBefore = listCapewiseImportTmpDirs();

    const zip = new AdmZip();
    zip.addFile('manifest.json', Buffer.alloc(0));
    const zipBuf = zip.toBuffer();

    const res = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-tenant-id': TEST_TENANT,
      },
      body: JSON.stringify({ packageBase64: zipBuf.toString('base64') }),
    });

    assert.equal(res.status, 500, `Empty ZIP entry should fail decompression with 500, got ${res.status}`);

    const leakedDirs = await waitForTempDirsCleanup(tmpBefore);
    assert.deepEqual(leakedDirs, [], `Temp directories leaked after empty ZIP entry error: ${leakedDirs.join(', ')}`);
  });
});

const DYNAMIC_EXTRACTOR_PY = `
import json
import os
import sys

gpkg_path = sys.argv[1] if len(sys.argv) > 1 else ""
if not gpkg_path or not os.path.exists(gpkg_path) or os.path.getsize(gpkg_path) == 0:
    print(json.dumps({"error": f"GeoPackage missing or empty: {gpkg_path}"}))
    sys.exit(0)

with open(gpkg_path, "r", encoding="utf-8") as fh:
    print(fh.read())
`.trimStart();

function buildSurveyPackageBase64(
  payload: { inspections: Record<string, unknown>[]; photos: Record<string, unknown>[] },
  extraFiles: Record<string, Buffer> = {}
): string {
  const gpkgBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const gpkgSha = crypto.createHash('sha256').update(gpkgBytes).digest('hex');
  const manifest = {
    package_uuid: `pkg-${crypto.randomUUID()}`,
    checksums: { 'survey_data.gpkg': gpkgSha },
  };
  const zip = new AdmZip();
  zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest), 'utf8'));
  zip.addFile('survey_data.gpkg', gpkgBytes);
  for (const [entryPath, content] of Object.entries(extraFiles)) {
    zip.addFile(entryPath, content);
  }
  return zip.toBuffer().toString('base64');
}

describe('POST /api/survey/import-package tenant ownership isolation', () => {
  const TENANT_A = 'tenant_a_isolation_test';
  const TENANT_B = 'tenant_b_isolation_test';
  const SAMPLE_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);

  let srv: http.Server;
  let baseUrl: string;
  let stubDir: string;

  before(async () => {
    stubDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'capewise_survey_tenant_stub_'));
    const stubExtractorPath = path.join(stubDir, 'dynamic_extract_gpkg.py');
    await fs.promises.writeFile(stubExtractorPath, DYNAMIC_EXTRACTOR_PY, 'utf8');

    const app = express();
    app.use(express.json({ limit: '50mb' }));

    // Standard-user mock auth driven by x-test-tenant / x-test-uid headers
    const mockAuth = (req: any, _res: any, next: any) => {
      const tenantHeader = String(req.headers['x-test-tenant'] || TENANT_A);
      const uidHeader = String(req.headers['x-test-uid'] || `user_${tenantHeader}`);
      req.auth = {
        decodedToken: { uid: uidHeader },
        identity: {
          uid: uidHeader,
          role: 'standard_user',
          tenantId: tenantHeader,
          isSuperAdmin: false,
        },
      };
      next();
    };
    const mockRole = () => (_req: any, _res: any, next: any) => next();

    app.use(createSurveyRouter(mockAuth, mockRole, { extractorScript: stubExtractorPath }));

    srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, resolve));
    const port = (srv.address() as { port: number }).port;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    if (stubDir) {
      await fs.promises.rm(stubDir, { recursive: true, force: true });
    }
    await fs.promises.rm(path.join(ROOT_DIR, 'uploads', 'survey', TENANT_A), {
      recursive: true,
      force: true,
    });
    await fs.promises.rm(path.join(ROOT_DIR, 'uploads', 'survey', TENANT_B), {
      recursive: true,
      force: true,
    });
  });

  it('prevents cross-tenant photo attachment and cross-tenant inspection overwrite', async () => {
    const canaryId = 'insp-cross-tenant-canary-001';
    const parcelA = 'PARCEL_TENANT_A_CANARY';
    const parcelB = 'PARCEL_TENANT_B_CANARY';

    // Step 1: tenant_a imports an inspection with client ID insp-cross-tenant-canary-001
    const pkgTenantA = buildSurveyPackageBase64({
      inspections: [
        {
          id: canaryId,
          parcel_id: parcelA,
          access_status: 'full_access',
          lat: '-33.9249',
          lng: '18.4241',
          notes: 'Tenant A original inspection',
        },
      ],
      photos: [],
    });

    const importARes = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-tenant': TENANT_A,
      },
      body: JSON.stringify({ packageBase64: pkgTenantA }),
    });
    assert.equal(importARes.status, 200);
    const importABody = (await importARes.json()) as Record<string, unknown>;
    assert.equal(importABody.importedInspections, 1);

    const getARes = await fetch(`${baseUrl}/api/survey/inspections/${parcelA}`, {
      headers: { 'x-test-tenant': TENANT_A },
    });
    assert.equal(getARes.status, 200);
    const getABody = (await getARes.json()) as { count: number; inspections: Array<Record<string, unknown>> };
    assert.equal(getABody.count, 1);
    const tenantAInspection = getABody.inspections[0];
    const tenantAServerId = String(tenantAInspection.id);
    assert.notEqual(
      tenantAServerId,
      canaryId,
      'Server must mint a fresh UUID rather than trusting caller-supplied insp.id'
    );
    assert.equal(tenantAInspection.tenantId, TENANT_A);

    // Step 2a: tenant_b attempts photo-only import targeting tenant_a's client canary ID
    const pkgPhotoClientId = buildSurveyPackageBase64(
      {
        inspections: [],
        photos: [
          {
            id: 'attacker-photo-001',
            inspection_id: canaryId,
            file_path: 'DCIM/attacker.jpg',
            caption: 'Unauthorized cross-tenant photo',
          },
        ],
      },
      { 'DCIM/attacker.jpg': SAMPLE_JPEG }
    );
    const attackClientIdRes = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-tenant': TENANT_B,
      },
      body: JSON.stringify({ packageBase64: pkgPhotoClientId }),
    });
    assert.equal(attackClientIdRes.status, 400);

    // Step 2b: tenant_b attempts photo-only import targeting tenant_a's actual server UUID
    const pkgPhotoServerId = buildSurveyPackageBase64(
      {
        inspections: [],
        photos: [
          {
            id: 'attacker-photo-002',
            inspection_id: tenantAServerId,
            file_path: 'DCIM/attacker2.jpg',
            caption: 'Unauthorized cross-tenant photo via server UUID',
          },
        ],
      },
      { 'DCIM/attacker2.jpg': SAMPLE_JPEG }
    );
    const attackServerIdRes = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-tenant': TENANT_B,
      },
      body: JSON.stringify({ packageBase64: pkgPhotoServerId }),
    });
    assert.equal(attackServerIdRes.status, 400);

    // Step 3: tenant_b imports its own inspection reusing the same client GeoPackage ID
    const pkgTenantB = buildSurveyPackageBase64({
      inspections: [
        {
          id: canaryId,
          parcel_id: parcelB,
          access_status: 'full_access',
          lat: '-33.9300',
          lng: '18.4300',
          notes: 'Tenant B inspection reusing client ID',
        },
      ],
      photos: [],
    });
    const importBRes = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-tenant': TENANT_B,
      },
      body: JSON.stringify({ packageBase64: pkgTenantB }),
    });
    assert.equal(importBRes.status, 200);

    // Verify tenant_a's original inspection is completely intact
    const getAAfterRes = await fetch(`${baseUrl}/api/survey/inspections/${parcelA}`, {
      headers: { 'x-test-tenant': TENANT_A },
    });
    assert.equal(getAAfterRes.status, 200);
    const getAAfterBody = (await getAAfterRes.json()) as {
      count: number;
      inspections: Array<Record<string, unknown>>;
    };
    assert.equal(getAAfterBody.count, 1);
    assert.equal(getAAfterBody.inspections[0].id, tenantAServerId);
    assert.equal(getAAfterBody.inspections[0].notes, 'Tenant A original inspection');
    assert.equal(getAAfterBody.inspections[0].tenantId, TENANT_A);

    // Verify tenant_b got its own distinct server UUID
    const getBRes = await fetch(`${baseUrl}/api/survey/inspections/${parcelB}`, {
      headers: { 'x-test-tenant': TENANT_B },
    });
    assert.equal(getBRes.status, 200);
    const getBBody = (await getBRes.json()) as {
      count: number;
      inspections: Array<Record<string, unknown>>;
    };
    assert.equal(getBBody.count, 1);
    assert.notEqual(getBBody.inspections[0].id, tenantAServerId);
    assert.notEqual(getBBody.inspections[0].id, canaryId);

    // Step 4: Verify owning tenant_a CAN perform a legitimate incremental photo-only import
    const pkgIncrementalA = buildSurveyPackageBase64(
      {
        inspections: [],
        photos: [
          {
            id: 'legit-incremental-photo',
            inspection_id: tenantAServerId,
            file_path: 'DCIM/incremental.jpg',
            caption: 'Follow-up facade photo',
          },
        ],
      },
      { 'DCIM/incremental.jpg': SAMPLE_JPEG }
    );
    const incrementalRes = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-tenant': TENANT_A,
      },
      body: JSON.stringify({ packageBase64: pkgIncrementalA }),
    });
    assert.equal(incrementalRes.status, 200);
    const incrementalBody = (await incrementalRes.json()) as Record<string, unknown>;
    assert.equal(incrementalBody.importedPhotos, 1);
  });

  it('remaps in-batch photos to server UUIDs and uses server-generated photo filenames', async () => {
    const parcelId = 'PARCEL_TENANT_A_REMAP';
    const tenantPhotoDir = path.join(ROOT_DIR, 'uploads', 'survey', TENANT_A);
    const beforeFiles = fs.existsSync(tenantPhotoDir)
      ? new Set(fs.readdirSync(tenantPhotoDir))
      : new Set<string>();

    const pkg = buildSurveyPackageBase64(
      {
        inspections: [
          {
            id: 'client-insp-remap-001',
            parcel_id: parcelId,
            access_status: 'full_access',
            lat: '-33.9255',
            lng: '18.4255',
            notes: 'Remap test',
          },
        ],
        photos: [
          {
            id: 'caller-supplied-photo-name',
            inspection_id: 'client-insp-remap-001',
            file_path: 'DCIM/original_name.jpg',
            caption: 'Valid remapped photo',
          },
        ],
      },
      { 'DCIM/original_name.jpg': SAMPLE_JPEG }
    );

    const res = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-tenant': TENANT_A,
      },
      body: JSON.stringify({ packageBase64: pkg }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.importedInspections, 1);
    assert.equal(body.importedPhotos, 1);

    const newFiles = fs.readdirSync(tenantPhotoDir).filter((f) => !beforeFiles.has(f));
    assert.equal(newFiles.length, 1);
    assert.notEqual(newFiles[0], 'caller-supplied-photo-name.jpg');
    assert.match(
      newFiles[0],
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/i
    );
  });

  it('rejects partial batch without persisting inspections when a photo references an unknown inspection ID', async () => {
    const parcelId = 'PARCEL_TENANT_A_ATOMIC';
    const pkg = buildSurveyPackageBase64(
      {
        inspections: [
          {
            id: 'client-insp-atomic-001',
            parcel_id: parcelId,
            access_status: 'full_access',
            lat: '-33.9260',
            lng: '18.4260',
            notes: 'Should not be persisted',
          },
        ],
        photos: [
          {
            id: 'bad-photo-001',
            inspection_id: 'nonexistent-foreign-inspection',
            file_path: 'DCIM/bad.jpg',
          },
        ],
      },
      { 'DCIM/bad.jpg': SAMPLE_JPEG }
    );

    const res = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-tenant': TENANT_A,
      },
      body: JSON.stringify({ packageBase64: pkg }),
    });
    assert.equal(res.status, 400);

    const getRes = await fetch(`${baseUrl}/api/survey/inspections/${parcelId}`, {
      headers: { 'x-test-tenant': TENANT_A },
    });
    const getBody = (await getRes.json()) as { count: number };
    assert.equal(getBody.count, 0, 'No partial inspection records should be persisted on 400');
  });

  it('rejects photo ZIP entries exceeding the per-entry uncompressed size cap', async () => {
    const parcelId = 'PARCEL_TENANT_A_OVERSIZE';
    // Highly compressible 11 MiB buffer (tiny in ZIP, > 10 MiB uncompressed)
    const oversizedPhoto = Buffer.alloc(11 * 1024 * 1024, 0x41);
    const pkg = buildSurveyPackageBase64(
      {
        inspections: [
          {
            id: 'client-insp-oversize-001',
            parcel_id: parcelId,
            access_status: 'full_access',
            lat: '-33.9265',
            lng: '18.4265',
          },
        ],
        photos: [
          {
            id: 'oversize-photo-001',
            inspection_id: 'client-insp-oversize-001',
            file_path: 'DCIM/oversize.jpg',
          },
        ],
      },
      { 'DCIM/oversize.jpg': oversizedPhoto }
    );

    const res = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-tenant': TENANT_A,
      },
      body: JSON.stringify({ packageBase64: pkg }),
    });
    assert.equal(res.status, 400);

    const getRes = await fetch(`${baseUrl}/api/survey/inspections/${parcelId}`, {
      headers: { 'x-test-tenant': TENANT_A },
    });
    const getBody = (await getRes.json()) as { count: number };
    assert.equal(getBody.count, 0, 'Oversized photo rejection must not persist inspections');
  });

  it('enforces tenant ownership guards directly in surveyOperations', async () => {
    const sharedInspId = `direct-insp-${crypto.randomUUID()}`;
    const sharedPhotoId = `direct-photo-${crypto.randomUUID()}`;
    const tenantBInspId = `direct-insp-b-${crypto.randomUUID()}`;

    await insertFieldInspections([
      {
        id: sharedInspId,
        batchId: crypto.randomUUID(),
        tenantId: TENANT_A,
        parcelId: 'PARCEL_DIRECT_A',
        surveyorUserId: 'user_a',
        accessStatus: 'full_access',
        lat: '-33.9200',
        lng: '18.4200',
      },
    ]);

    // Cross-tenant inspection overwrite must throw
    await assert.rejects(
      () =>
        insertFieldInspections([
          {
            id: sharedInspId,
            batchId: crypto.randomUUID(),
            tenantId: TENANT_B,
            parcelId: 'PARCEL_DIRECT_B',
            surveyorUserId: 'user_b',
            accessStatus: 'full_access',
            lat: '-33.9210',
            lng: '18.4210',
          },
        ]),
      /Tenant ownership violation/
    );

    // Cross-tenant photo attachment to tenant_a's inspection must throw
    await assert.rejects(
      () =>
        insertInspectionPhotos(
          [
            {
              id: crypto.randomUUID(),
              inspectionId: sharedInspId,
              blobPath: '/uploads/survey/tenant_b/p.jpg',
              sha256Hash: 'abc',
            },
          ],
          TENANT_B
        ),
      /Tenant ownership violation/
    );

    // Valid photo insert for tenant_a succeeds
    await insertInspectionPhotos(
      [
        {
          id: sharedPhotoId,
          inspectionId: sharedInspId,
          blobPath: '/uploads/survey/tenant_a/p.jpg',
          sha256Hash: 'abc',
        },
      ],
      TENANT_A
    );

    // Create a valid inspection for tenant_b and attempt to collide on tenant_a's photo ID
    await insertFieldInspections([
      {
        id: tenantBInspId,
        batchId: crypto.randomUUID(),
        tenantId: TENANT_B,
        parcelId: 'PARCEL_DIRECT_B',
        surveyorUserId: 'user_b',
        accessStatus: 'full_access',
        lat: '-33.9220',
        lng: '18.4220',
      },
    ]);

    await assert.rejects(
      () =>
        insertInspectionPhotos(
          [
            {
              id: sharedPhotoId,
              inspectionId: tenantBInspId,
              blobPath: '/uploads/survey/tenant_b/collide.jpg',
              sha256Hash: 'def',
            },
          ],
          TENANT_B
        ),
      /Tenant ownership violation/
    );
  });
});

describe('Survey routes tenant authorization middleware', () => {
  let srv: http.Server;
  let baseUrl: string;
  let activeIdentity: Record<string, unknown> | null = null;

  before(async () => {
    const app = express();
    app.use(express.json());
    const mockAuth = (req: any, _res: any, next: any) => {
      if (activeIdentity) {
        req.auth = {
          decodedToken: { uid: activeIdentity.uid ?? 'u-test' },
          identity: activeIdentity,
        };
      }
      next();
    };
    const mockRole = () => (_req: any, _res: any, next: any) => next();

    app.use(createSurveyRouter(mockAuth, mockRole));
    srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  });

  after(async () => {
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it('rejects unauthenticated requests with 401 before handler execution', async () => {
    activeIdentity = null;
    const res = await fetch(`${baseUrl}/api/survey/inspections/PARCEL_1`);
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: 'Authentication required' });
  });

  it('rejects non-super-admin without tenant affiliation with 403', async () => {
    activeIdentity = { uid: 'u-notenant', role: 'standard_user', isSuperAdmin: false, tenantId: null };
    const res = await fetch(`${baseUrl}/api/survey/inspections/PARCEL_1`);
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'Requester has no tenant affiliation' });
  });

  it('rejects cross-tenant x-tenant-id header from non-super-admin with 403', async () => {
    activeIdentity = { uid: 'u-a', role: 'tenant_admin', isSuperAdmin: false, tenantId: 'tenant_a' };
    const res = await fetch(`${baseUrl}/api/survey/inspections/PARCEL_1`, {
      headers: { 'x-tenant-id': 'tenant_b' },
    });
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'Requester identity does not match requested tenant' });
  });

  it('rejects invalid tenantId format with 400', async () => {
    activeIdentity = { uid: 'u-super', role: 'super_admin', isSuperAdmin: true, tenantId: null };
    const res = await fetch(`${baseUrl}/api/survey/inspections/PARCEL_1`, {
      headers: { 'x-tenant-id': 'bad/tenant' },
    });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'Invalid tenantId format' });
  });

  it('falls back to tenant_capewise_demo for super-admin with no requested or claim tenant', async () => {
    activeIdentity = { uid: 'u-super', role: 'super_admin', isSuperAdmin: true, tenantId: null };
    const res = await fetch(`${baseUrl}/api/survey/inspections/PARCEL_DEMO_CHECK`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.tenantId, 'tenant_capewise_demo');
  });
});

describe('POST /api/survey/import-package JSON mobile capture, photo hydration, and QA review RBAC', () => {
  const MOBILE_TENANT = 'tenant_mobile_capture_test';
  let srv: http.Server;
  let baseUrl: string;
  let currentRole: 'standard_user' | 'tenant_admin' | 'super_admin' = 'standard_user';

  before(async () => {
    const app = express();
    app.use(express.json({ limit: '50mb' }));

    const mockAuth = (req: any, _res: any, next: any) => {
      req.auth = {
        decodedToken: { uid: `uid_${currentRole}` },
        identity: {
          uid: `uid_${currentRole}`,
          role: currentRole,
          tenantId: MOBILE_TENANT,
          isSuperAdmin: currentRole === 'super_admin',
        },
      };
      next();
    };

    const roleEnforcer = (allowedRoles: string[]) => (req: any, res: any, next: any) => {
      const role = req.auth?.identity?.role;
      if (!role || !allowedRoles.includes(role)) {
        res.status(403).json({ error: 'Insufficient role for QA review' });
        return;
      }
      next();
    };

    app.use(createSurveyRouter(mockAuth, roleEnforcer));
    srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  });

  after(async () => {
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    await fs.promises.rm(path.join(ROOT_DIR, 'uploads', 'survey', MOBILE_TENANT), {
      recursive: true,
      force: true,
    });
  });

  it('imports structured JSON mobile capture with EXIF-stripped photo, deduplicates by packageUuid, hydrates photos, and enforces QA RBAC', async () => {
    currentRole = 'standard_user';
    const parcelId = `PRCL_MOBILE_${Date.now()}`;
    const packageUuid = `mobile-pkg-${Date.now()}`;
    const photoBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
    const photoSha = crypto.createHash('sha256').update(photoBytes).digest('hex');

    const payload = {
      packageUuid,
      inspections: [
        {
          id: 'client-insp-1',
          parcelId,
          accessStatus: 'full_access',
          blockageReason: 'none',
          buildingCondition: 'good',
          observedLandUse: 'single_residential',
          lat: -33.9249,
          lng: 18.4241,
          gnssAccuracyM: 3.4,
          surveyTimestamp: '2026-12-28T09:00:00Z',
          notes: 'Mobile field capture test note',
        },
      ],
      photos: [
        {
          inspectionId: 'client-insp-1',
          dataBase64: photoBytes.toString('base64'),
          caption: 'North street frontage',
          compassHeadingDeg: 15,
          photoTimestamp: '2026-12-28T09:00:02Z',
          sha256Hash: photoSha,
        },
      ],
    };

    // 1. Initial sync succeeds
    const firstRes = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-tenant-id': MOBILE_TENANT,
      },
      body: JSON.stringify(payload),
    });
    assert.equal(firstRes.status, 200);
    const firstBody = (await firstRes.json()) as Record<string, any>;
    assert.equal(firstBody.importedInspections, 1);
    assert.equal(firstBody.importedPhotos, 1);
    assert.equal(firstBody.deduplicated, undefined);

    // 2. Retry with identical packageUuid is idempotent and does not duplicate
    const retryRes = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-tenant-id': MOBILE_TENANT,
      },
      body: JSON.stringify(payload),
    });
    assert.equal(retryRes.status, 200);
    const retryBody = (await retryRes.json()) as Record<string, any>;
    assert.equal(retryBody.deduplicated, true);

    // 3. GET /api/survey/inspections/:parcelId returns exactly 1 inspection with hydrated photos
    const listRes = await fetch(`${baseUrl}/api/survey/inspections/${encodeURIComponent(parcelId)}`, {
      headers: { 'x-tenant-id': MOBILE_TENANT },
    });
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as { inspections: Array<Record<string, any>> };
    assert.equal(listBody.inspections.length, 1);
    const inspection = listBody.inspections[0];
    assert.equal(inspection.parcelId, parcelId);
    assert.equal(inspection.qaStatus, 'pending_review');
    assert.equal(Array.isArray(inspection.photos), true);
    assert.equal(inspection.photos.length, 1);
    assert.equal(inspection.photos[0].sha256Hash, photoSha);
    assert.equal(inspection.photos[0].caption, 'North street frontage');

    // 4. Authenticated photo endpoint serves the persisted JPEG
    const storedFileName = path.basename(String(inspection.photos[0].blobPath));
    const photoRes = await fetch(`${baseUrl}/api/survey/photos/${encodeURIComponent(storedFileName)}`, {
      headers: { 'x-tenant-id': MOBILE_TENANT },
    });
    assert.equal(photoRes.status, 200);
    const returnedBuf = Buffer.from(await photoRes.arrayBuffer());
    assert.deepEqual(returnedBuf, photoBytes);

    // 5. standard_user cannot submit QA review (403)
    const deniedQaRes = await fetch(`${baseUrl}/api/survey/inspections/${encodeURIComponent(inspection.id)}/qa-review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-tenant-id': MOBILE_TENANT,
      },
      body: JSON.stringify({ qaStatus: 'approved', qaNotes: 'Should fail for standard_user' }),
    });
    assert.equal(deniedQaRes.status, 403);

    // 6. tenant_admin approves inspection and receives minted EVID_FIELD_<id>
    currentRole = 'tenant_admin';
    const approvedQaRes = await fetch(`${baseUrl}/api/survey/inspections/${encodeURIComponent(inspection.id)}/qa-review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-tenant-id': MOBILE_TENANT,
      },
      body: JSON.stringify({ qaStatus: 'approved', qaNotes: 'Verified against aerial imagery' }),
    });
    assert.equal(approvedQaRes.status, 200);
    const approvedBody = (await approvedQaRes.json()) as Record<string, any>;
    assert.equal(approvedBody.qaStatus, 'approved');
    assert.equal(approvedBody.evidenceId, `EVID_FIELD_${inspection.id}`);
  });

  it('rejects Null Island and out-of-Western-Cape coordinates in JSON mobile capture payloads', async () => {
    currentRole = 'standard_user';

    const nullRes = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-tenant-id': MOBILE_TENANT,
      },
      body: JSON.stringify({
        packageUuid: `mobile-null-island-${Date.now()}`,
        inspections: [
          {
            id: 'insp-null',
            parcelId: 'PRCL_NULL_ISLAND',
            accessStatus: 'full_access',
            lat: 0,
            lng: 0,
          },
        ],
      }),
    });
    assert.equal(nullRes.status, 400);
    const nullBody = (await nullRes.json()) as { error?: string };
    assert.match(String(nullBody.error), /Null Island/i);

    const oobRes = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-tenant-id': MOBILE_TENANT,
      },
      body: JSON.stringify({
        packageUuid: `mobile-oob-${Date.now()}`,
        inspections: [
          {
            id: 'insp-oob',
            parcelId: 'PRCL_OUT_OF_WC',
            accessStatus: 'full_access',
            lat: -26.2041,
            lng: 28.0473,
          },
        ],
      }),
    });
    assert.equal(oobRes.status, 400);
    const oobBody = (await oobRes.json()) as { error?: string };
    assert.match(String(oobBody.error), /outside Western Cape/i);
  });
});


