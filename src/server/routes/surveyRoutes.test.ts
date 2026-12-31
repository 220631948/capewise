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
import sharp from 'sharp';
import { cleanupExpiredSurveyPhotos, createSurveyRouter } from './surveyRoutes.ts';
import {
  getFieldInspectionsByParcel,
  getInspectionPhotosByInspection,
  insertFieldInspections,
  insertInspectionPhotos,
} from '../../db/surveyOperations.ts';

async function createValidJpegBuffer(width = 16, height = 12): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 24, g: 132, b: 204 },
    },
  })
    .jpeg({ quality: 90 })
    .toBuffer();
}

/**
 * Inspect a JPEG byte stream and collect all APP1..APP15 and COM marker codes
 * (excluding JFIF APP0 = 0xE0) so tests can assert zero EXIF/GPS/XMP/ICC/IPTC/COM
 * metadata segments remain after sanitization.
 */
function findJpegMetadataMarkers(jpegBuf: Buffer): number[] {
  const markers: number[] = [];
  if (jpegBuf.length < 4 || jpegBuf[0] !== 0xff || jpegBuf[1] !== 0xd8) {
    return markers;
  }
  let offset = 2;
  while (offset + 1 < jpegBuf.length) {
    if (jpegBuf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < jpegBuf.length && jpegBuf[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= jpegBuf.length) break;
    const marker = jpegBuf[offset];
    offset += 1;
    // Start of Scan (0xDA) or End of Image (0xD9) terminates header segments
    if (marker === 0xda || marker === 0xd9) break;
    // Standalone markers without length field
    if (marker >= 0xd0 && marker <= 0xd8) continue;
    if (offset + 2 > jpegBuf.length) break;
    const segLen = jpegBuf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > jpegBuf.length) break;
    if ((marker >= 0xe1 && marker <= 0xef) || marker === 0xfe) {
      markers.push(marker);
    }
    offset += segLen;
  }
  return markers;
}

/**
 * Build a valid JPEG containing an EXIF APP1 segment (with camera Make/Model,
 * Orientation=6, and GPS coordinates) plus a JPEG COM comment segment.
 */
async function createJpegWithExifGpsAndComment(): Promise<Buffer> {
  const baseJpeg = await sharp({
    create: {
      width: 24,
      height: 12,
      channels: 3,
      background: { r: 14, g: 152, b: 217 },
    },
  })
    .withMetadata({
      orientation: 6,
      exif: {
        IFD0: {
          Make: 'CapeWiseCameraCorp',
          Model: 'FieldPhone-9000',
        },
        IFD3: {
          GPSLatitudeRef: 'S',
          GPSLatitude: '33/1 55/1 30/1',
          GPSLongitudeRef: 'E',
          GPSLongitude: '18/1 25/1 27/1',
        },
      },
    })
    .jpeg({ quality: 90 })
    .toBuffer();

  // Inject a COM (0xFF 0xFE) comment segment right after SOI (0xFF 0xD8)
  const commentPayload = Buffer.from('SensitiveSurveyorDeviceID=DEV-42', 'utf8');
  const comSegment = Buffer.alloc(4 + commentPayload.length);
  comSegment[0] = 0xff;
  comSegment[1] = 0xfe;
  comSegment.writeUInt16BE(commentPayload.length + 2, 2);
  commentPayload.copy(comSegment, 4);

  return Buffer.concat([baseJpeg.subarray(0, 2), comSegment, baseJpeg.subarray(2)]);
}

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
    const photoBytes = await createValidJpegBuffer();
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
  let SAMPLE_JPEG: Buffer;

  let srv: http.Server;
  let baseUrl: string;
  let stubDir: string;

  before(async () => {
    SAMPLE_JPEG = await createValidJpegBuffer();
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

describe('Survey photo sanitization, deletion, and POPIA retention cleanup', () => {
  const TENANT_A = 'tenant_photo_security_a';
  const TENANT_B = 'tenant_photo_security_b';
  const TENANT_A_DIR = path.join(ROOT_DIR, 'uploads', 'survey', TENANT_A);
  const TENANT_B_DIR = path.join(ROOT_DIR, 'uploads', 'survey', TENANT_B);

  let srv: http.Server;
  let baseUrl: string;
  let stubDir: string;

  before(async () => {
    await fs.promises.rm(TENANT_A_DIR, { recursive: true, force: true });
    await fs.promises.rm(TENANT_B_DIR, { recursive: true, force: true });

    stubDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'capewise_survey_photo_sec_'));
    const stubExtractorPath = path.join(stubDir, 'dynamic_extract_gpkg.py');
    await fs.promises.writeFile(stubExtractorPath, DYNAMIC_EXTRACTOR_PY, 'utf8');

    const app = express();
    app.use(express.json({ limit: '50mb' }));

    const mockAuth = (req: any, _res: any, next: any) => {
      const roleHeader = String(req.headers['x-test-role'] || 'tenant_admin');
      const tenantHeader = String(req.headers['x-test-tenant'] || TENANT_A);
      const uidHeader = String(req.headers['x-test-uid'] || `user_${tenantHeader}_${roleHeader}`);
      req.auth = {
        decodedToken: { uid: uidHeader },
        identity: {
          uid: uidHeader,
          role: roleHeader,
          tenantId: roleHeader === 'super_admin' ? null : tenantHeader,
          isSuperAdmin: roleHeader === 'super_admin',
        },
      };
      next();
    };

    const enforceRole = (allowedRoles: string[]) => (req: any, res: any, next: any) => {
      const role = req.auth?.identity?.role;
      if (!role || !allowedRoles.includes(role)) {
        return res.status(403).json({ error: 'Insufficient role permissions' });
      }
      next();
    };

    app.use(createSurveyRouter(mockAuth, enforceRole, { extractorScript: stubExtractorPath }));

    srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  });

  after(async () => {
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    if (stubDir) {
      await fs.promises.rm(stubDir, { recursive: true, force: true });
    }
    await fs.promises.rm(TENANT_A_DIR, { recursive: true, force: true });
    await fs.promises.rm(TENANT_B_DIR, { recursive: true, force: true });
  });

  it('strips EXIF GPS, camera make/model, and comments while auto-orienting uploaded JPEGs', async () => {
    const parcelId = 'PARCEL_EXIF_STRIP_001';
    const dirtyJpeg = await createJpegWithExifGpsAndComment();

    // Precondition: confirm input JPEG actually carries EXIF + GPS + comment
    const dirtyMeta = await sharp(dirtyJpeg).metadata();
    assert.ok(dirtyMeta.exif && dirtyMeta.exif.length > 0, 'Test fixture must contain EXIF');
    assert.ok(dirtyJpeg.includes(Buffer.from('CapeWiseCameraCorp', 'utf8')));
    assert.ok(dirtyJpeg.includes(Buffer.from('SensitiveSurveyorDeviceID', 'utf8')));

    const pkg = buildSurveyPackageBase64(
      {
        inspections: [
          {
            id: 'insp-exif-001',
            parcel_id: parcelId,
            access_status: 'full_access',
            lat: '-33.9249',
            lng: '18.4241',
            notes: 'EXIF stripping check',
          },
        ],
        photos: [
          {
            id: 'photo-exif-001',
            inspection_id: 'insp-exif-001',
            file_path: 'DCIM/phone_with_gps.jpg',
            caption: 'Site facade with GPS EXIF',
          },
        ],
      },
      { 'DCIM/phone_with_gps.jpg': dirtyJpeg }
    );

    const importRes = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-tenant': TENANT_A,
      },
      body: JSON.stringify({ packageBase64: pkg }),
    });
    assert.equal(importRes.status, 200);

    const inspections = await getFieldInspectionsByParcel(parcelId, TENANT_A);
    assert.equal(inspections.length, 1);
    const photos = await getInspectionPhotosByInspection(inspections[0].id, TENANT_A);
    assert.equal(photos.length, 1);

    const diskPath = path.join(TENANT_A_DIR, path.basename(photos[0].blobPath));
    assert.ok(fs.existsSync(diskPath), 'Sanitized photo file must exist on disk');

    const sanitizedBytes = await fs.promises.readFile(diskPath);
    const sanitizedMeta = await sharp(sanitizedBytes).metadata();

    assert.equal(sanitizedMeta.format, 'jpeg');
    // Orientation=6 rotates 24x12 -> 12x24 pixels
    assert.equal(sanitizedMeta.width, 12);
    assert.equal(sanitizedMeta.height, 24);
    assert.equal(sanitizedMeta.exif, undefined, 'EXIF metadata must be stripped');
    assert.equal(sanitizedMeta.icc, undefined, 'ICC profile must be stripped');
    assert.equal(sanitizedMeta.iptc, undefined, 'IPTC metadata must be stripped');
    assert.equal(sanitizedMeta.xmp, undefined, 'XMP metadata must be stripped');
    assert.deepEqual(
      findJpegMetadataMarkers(sanitizedBytes),
      [],
      'Sanitized JPEG must contain zero APP1-APP15 or COM metadata markers'
    );
    assert.equal(sanitizedBytes.includes(Buffer.from('CapeWiseCameraCorp', 'utf8')), false);
    assert.equal(sanitizedBytes.includes(Buffer.from('FieldPhone-9000', 'utf8')), false);
    assert.equal(sanitizedBytes.includes(Buffer.from('SensitiveSurveyorDeviceID', 'utf8')), false);

    // SHA-256 stored in inspection_photos must match sanitized disk bytes, not raw input
    const diskSha = crypto.createHash('sha256').update(sanitizedBytes).digest('hex');
    const rawSha = crypto.createHash('sha256').update(dirtyJpeg).digest('hex');
    assert.equal(photos[0].sha256Hash, diskSha);
    assert.notEqual(photos[0].sha256Hash, rawSha);
  });

  it('accepts PNG and WebP photos, re-encodes them to JPEG, and persists matching sanitized SHA-256 hashes', async () => {
    const parcelId = 'PARCEL_PNG_WEBP_001';
    const rawPng = await sharp({
      create: {
        width: 20,
        height: 16,
        channels: 4,
        background: { r: 220, g: 80, b: 40, alpha: 0.5 },
      },
    })
      .png()
      .toBuffer();

    const rawWebp = await sharp({
      create: {
        width: 18,
        height: 14,
        channels: 3,
        background: { r: 40, g: 180, b: 90 },
      },
    })
      .webp({ quality: 85 })
      .toBuffer();

    const pkg = buildSurveyPackageBase64(
      {
        inspections: [
          {
            id: 'insp-formats-001',
            parcel_id: parcelId,
            access_status: 'full_access',
            lat: '-33.9250',
            lng: '18.4250',
          },
        ],
        photos: [
          {
            id: 'photo-png-001',
            inspection_id: 'insp-formats-001',
            file_path: 'DCIM/site_plan.png',
            caption: 'PNG photo',
          },
          {
            id: 'photo-webp-001',
            inspection_id: 'insp-formats-001',
            file_path: 'DCIM/street_view.webp',
            caption: 'WebP photo',
          },
        ],
      },
      {
        'DCIM/site_plan.png': rawPng,
        'DCIM/street_view.webp': rawWebp,
      }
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
    assert.equal(body.importedPhotos, 2);

    const inspections = await getFieldInspectionsByParcel(parcelId, TENANT_A);
    const photos = await getInspectionPhotosByInspection(inspections[0].id, TENANT_A);
    assert.equal(photos.length, 2);

    const rawPngSha = crypto.createHash('sha256').update(rawPng).digest('hex');
    const rawWebpSha = crypto.createHash('sha256').update(rawWebp).digest('hex');

    for (const photo of photos) {
      assert.ok(photo.blobPath.endsWith('.jpg'), `Expected .jpg blobPath, got ${photo.blobPath}`);
      const diskPath = path.join(TENANT_A_DIR, path.basename(photo.blobPath));
      const diskBytes = await fs.promises.readFile(diskPath);
      const meta = await sharp(diskBytes).metadata();
      assert.equal(meta.format, 'jpeg');
      assert.deepEqual(findJpegMetadataMarkers(diskBytes), []);

      const diskSha = crypto.createHash('sha256').update(diskBytes).digest('hex');
      assert.equal(photo.sha256Hash, diskSha);
      assert.notEqual(photo.sha256Hash, rawPngSha);
      assert.notEqual(photo.sha256Hash, rawWebpSha);
    }
  });

  it('rejects HTML, text, truncated image bytes, and partial-failure batches with 400 and leaves zero files on disk or in /tmp', async () => {
    const cleanTenant = 'tenant_photo_reject_clean';
    const cleanTenantDir = path.join(ROOT_DIR, 'uploads', 'survey', cleanTenant);
    await fs.promises.rm(cleanTenantDir, { recursive: true, force: true });

    try {
      const validJpeg = await createValidJpegBuffer();
      const truncatedJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
      const htmlPayload = Buffer.from('<html><body><script>alert("xss")</script></body></html>', 'utf8');
      const textPayload = Buffer.from('not an image at all', 'utf8');

      const cases: Array<{ name: string; photos: Record<string, unknown>[]; files: Record<string, Buffer> }> = [
        {
          name: 'HTML payload disguised as .jpg',
          photos: [{ id: 'p-html', inspection_id: 'i-rej', file_path: 'DCIM/evil.jpg' }],
          files: { 'DCIM/evil.jpg': htmlPayload },
        },
        {
          name: 'plain text payload disguised as .jpg',
          photos: [{ id: 'p-txt', inspection_id: 'i-rej', file_path: 'DCIM/note.jpg' }],
          files: { 'DCIM/note.jpg': textPayload },
        },
        {
          name: 'truncated JPEG bytes',
          photos: [{ id: 'p-trunc', inspection_id: 'i-rej', file_path: 'DCIM/trunc.jpg' }],
          files: { 'DCIM/trunc.jpg': truncatedJpeg },
        },
        {
          name: 'valid photo followed by invalid photo cleans up partial write',
          photos: [
            { id: 'p-ok', inspection_id: 'i-rej', file_path: 'DCIM/ok.jpg' },
            { id: 'p-bad', inspection_id: 'i-rej', file_path: 'DCIM/bad.jpg' },
          ],
          files: { 'DCIM/ok.jpg': validJpeg, 'DCIM/bad.jpg': htmlPayload },
        },
      ];

      for (const tc of cases) {
        const tmpBefore = listCapewiseImportTmpDirs();
        const pkg = buildSurveyPackageBase64(
          {
            inspections: [
              {
                id: 'i-rej',
                parcel_id: 'PARCEL_REJECT_CHECK',
                access_status: 'full_access',
                lat: '-33.9250',
                lng: '18.4250',
              },
            ],
            photos: tc.photos,
          },
          tc.files
        );

        const res = await fetch(`${baseUrl}/api/survey/import-package`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-test-tenant': cleanTenant,
          },
          body: JSON.stringify({ packageBase64: pkg }),
        });

        assert.equal(res.status, 400, `${tc.name}: expected HTTP 400, got ${res.status}`);

        const remainingFiles = fs.existsSync(cleanTenantDir) ? fs.readdirSync(cleanTenantDir) : [];
        assert.deepEqual(
          remainingFiles,
          [],
          `${tc.name}: expected zero files in uploads/survey/${cleanTenant}, found ${remainingFiles.join(', ')}`
        );

        const leakedDirs = await waitForTempDirsCleanup(tmpBefore);
        assert.deepEqual(leakedDirs, [], `${tc.name}: leaked /tmp dirs ${leakedDirs.join(', ')}`);
      }
    } finally {
      await fs.promises.rm(cleanTenantDir, { recursive: true, force: true });
    }
  });

  it('enforces role and tenant isolation on DELETE /api/survey/inspections/:id and removes DB rows + local files for authorized admins', async () => {
    const validJpeg = await createValidJpegBuffer();
    const parcelA = 'PARCEL_DELETE_ADMIN_A';
    const parcelSuper = 'PARCEL_DELETE_SUPER_A';

    const importOne = async (parcelId: string) => {
      const pkg = buildSurveyPackageBase64(
        {
          inspections: [
            {
              id: `insp-${parcelId}`,
              parcel_id: parcelId,
              access_status: 'full_access',
              lat: '-33.9260',
              lng: '18.4260',
            },
          ],
          photos: [
            {
              id: `photo-${parcelId}`,
              inspection_id: `insp-${parcelId}`,
              file_path: 'DCIM/site.jpg',
            },
          ],
        },
        { 'DCIM/site.jpg': validJpeg }
      );

      const res = await fetch(`${baseUrl}/api/survey/import-package`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-tenant': TENANT_A,
          'x-test-role': 'tenant_admin',
        },
        body: JSON.stringify({ packageBase64: pkg }),
      });
      assert.equal(res.status, 200);

      const inspections = await getFieldInspectionsByParcel(parcelId, TENANT_A);
      assert.equal(inspections.length, 1);
      const photos = await getInspectionPhotosByInspection(inspections[0].id, TENANT_A);
      assert.equal(photos.length, 1);
      const diskPath = path.join(TENANT_A_DIR, path.basename(photos[0].blobPath));
      assert.ok(fs.existsSync(diskPath));
      return { inspectionId: inspections[0].id as string, diskPath };
    };

    const targetA = await importOne(parcelA);

    // 1. Non-admin (standard_user) in same tenant -> 403, file untouched
    const stdUserRes = await fetch(`${baseUrl}/api/survey/inspections/${targetA.inspectionId}`, {
      method: 'DELETE',
      headers: {
        'x-test-tenant': TENANT_A,
        'x-test-role': 'standard_user',
      },
    });
    assert.equal(stdUserRes.status, 403);
    assert.ok(fs.existsSync(targetA.diskPath), 'File must remain untouched after 403 non-admin delete');

    // 2. Another tenant sending cross-tenant header -> 403, file untouched
    const crossHeaderRes = await fetch(`${baseUrl}/api/survey/inspections/${targetA.inspectionId}`, {
      method: 'DELETE',
      headers: {
        'x-test-tenant': TENANT_B,
        'x-tenant-id': TENANT_A,
        'x-test-role': 'tenant_admin',
      },
    });
    assert.equal(crossHeaderRes.status, 403);
    assert.ok(fs.existsSync(targetA.diskPath), 'File must remain untouched after cross-tenant header 403');

    // 3. Another tenant's tenant_admin targeting Tenant A's inspection ID -> 403, file untouched
    const crossTenantRes = await fetch(`${baseUrl}/api/survey/inspections/${targetA.inspectionId}`, {
      method: 'DELETE',
      headers: {
        'x-test-tenant': TENANT_B,
        'x-test-role': 'tenant_admin',
      },
    });
    assert.equal(crossTenantRes.status, 403);
    assert.ok(fs.existsSync(targetA.diskPath), 'File must remain untouched after cross-tenant delete 403');

    // 4. Owning tenant_admin deletes inspection -> 200, DB rows & local file removed
    const ownerDeleteRes = await fetch(`${baseUrl}/api/survey/inspections/${targetA.inspectionId}`, {
      method: 'DELETE',
      headers: {
        'x-test-tenant': TENANT_A,
        'x-test-role': 'tenant_admin',
      },
    });
    assert.equal(ownerDeleteRes.status, 200);
    const ownerDeleteBody = (await ownerDeleteRes.json()) as Record<string, unknown>;
    assert.equal(ownerDeleteBody.success, true);
    assert.equal(ownerDeleteBody.deletedPhotos, 1);
    assert.equal(ownerDeleteBody.removedFiles, 1);

    assert.equal(fs.existsSync(targetA.diskPath), false, 'Local photo file must be unlinked on delete');
    assert.equal((await getFieldInspectionsByParcel(parcelA, TENANT_A)).length, 0);
    assert.equal((await getInspectionPhotosByInspection(targetA.inspectionId, TENANT_A)).length, 0);

    // 5. Deleting already-deleted / nonexistent inspection -> 404
    const notFoundRes = await fetch(`${baseUrl}/api/survey/inspections/${targetA.inspectionId}`, {
      method: 'DELETE',
      headers: {
        'x-test-tenant': TENANT_A,
        'x-test-role': 'tenant_admin',
      },
    });
    assert.equal(notFoundRes.status, 404);

    // 6. super_admin deletes inspection for Tenant A -> 200, DB rows & local file removed
    const targetSuper = await importOne(parcelSuper);
    const superDeleteRes = await fetch(`${baseUrl}/api/survey/inspections/${targetSuper.inspectionId}`, {
      method: 'DELETE',
      headers: {
        'x-test-role': 'super_admin',
        'x-tenant-id': TENANT_A,
      },
    });
    assert.equal(superDeleteRes.status, 200);
    assert.equal(fs.existsSync(targetSuper.diskPath), false);
    assert.equal((await getFieldInspectionsByParcel(parcelSuper, TENANT_A)).length, 0);
  });

  it('removes expired survey photos and DB records during retention cleanup while preserving newer files', async () => {
    const retentionTenant = 'tenant_photo_retention_test';
    const retentionDir = path.join(ROOT_DIR, 'uploads', 'survey', retentionTenant);
    await fs.promises.rm(retentionDir, { recursive: true, force: true });
    await fs.promises.mkdir(retentionDir, { recursive: true });

    try {
      const now = new Date('2026-12-31T12:00:00Z');
      const oldDate = new Date(now.getTime() - 120 * 24 * 60 * 60 * 1000); // 120 days old
      const freshDate = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000); // 5 days old

      const inspId = crypto.randomUUID();
      const oldPhotoId = crypto.randomUUID();
      const freshPhotoId = crypto.randomUUID();
      const oldFileName = `${oldPhotoId}.jpg`;
      const freshFileName = `${freshPhotoId}.jpg`;
      const orphanOldFileName = `orphan-${crypto.randomUUID()}.jpg`;

      const oldFilePath = path.join(retentionDir, oldFileName);
      const freshFilePath = path.join(retentionDir, freshFileName);
      const orphanOldFilePath = path.join(retentionDir, orphanOldFileName);

      const sampleJpeg = await createValidJpegBuffer();
      await fs.promises.writeFile(oldFilePath, sampleJpeg);
      await fs.promises.writeFile(freshFilePath, sampleJpeg);
      await fs.promises.writeFile(orphanOldFilePath, sampleJpeg);

      await fs.promises.utimes(oldFilePath, oldDate, oldDate);
      await fs.promises.utimes(freshFilePath, freshDate, freshDate);
      await fs.promises.utimes(orphanOldFilePath, oldDate, oldDate);

      await insertFieldInspections([
        {
          id: inspId,
          batchId: crypto.randomUUID(),
          tenantId: retentionTenant,
          parcelId: 'PARCEL_RETENTION_001',
          surveyorUserId: 'surveyor_retention',
          accessStatus: 'full_access',
          lat: '-33.9270',
          lng: '18.4270',
        },
      ]);

      await insertInspectionPhotos(
        [
          {
            id: oldPhotoId,
            inspectionId: inspId,
            blobPath: `/uploads/survey/${retentionTenant}/${oldFileName}`,
            sha256Hash: crypto.createHash('sha256').update(sampleJpeg).digest('hex'),
            createdAt: oldDate,
          },
          {
            id: freshPhotoId,
            inspectionId: inspId,
            blobPath: `/uploads/survey/${retentionTenant}/${freshFileName}`,
            sha256Hash: crypto.createHash('sha256').update(sampleJpeg).digest('hex'),
            createdAt: freshDate,
          },
        ],
        retentionTenant
      );

      const result = await cleanupExpiredSurveyPhotos({
        retentionDays: 90,
        tenantId: retentionTenant,
        now,
      });

      assert.equal(result.deletedDbRecords, 1);
      assert.equal(fs.existsSync(oldFilePath), false, 'Expired DB-tracked photo must be unlinked');
      assert.equal(fs.existsSync(orphanOldFilePath), false, 'Expired orphaned local photo must be unlinked');
      assert.equal(fs.existsSync(freshFilePath), true, 'Newer photo within retention window must be preserved');

      const remainingPhotos = await getInspectionPhotosByInspection(inspId, retentionTenant);
      assert.equal(remainingPhotos.length, 1);
      assert.equal(remainingPhotos[0].id, freshPhotoId);
    } finally {
      await fs.promises.rm(retentionDir, { recursive: true, force: true });
    }
  });
});

