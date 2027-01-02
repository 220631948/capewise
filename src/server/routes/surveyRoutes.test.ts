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
  createFieldImportBatch,
  getFieldInspectionById,
  getInspectionPhotosByInspectionId,
  insertFieldInspections,
  insertInspectionPhotos,
  persistSurveyImportPackage,
} from '../../db/surveyOperations.ts';
import {
  assertSurveyTenantBlobPath,
  AzureSurveyPhotoBlobStore,
  InMemorySurveyPhotoBlobStore,
  type AzureSurveyStorageBlobModuleLike,
} from '../survey/surveyPhotoBlobStore.ts';
import {
  AuditLogService,
  InMemoryAuditLogStore,
} from '../../services/audit/AuditLogService.ts';

async function createValidJpegBuffer(): Promise<Buffer> {
  return sharp({
    create: {
      width: 4,
      height: 4,
      channels: 3,
      background: { r: 30, g: 120, b: 200 },
    },
  })
    .jpeg({ quality: 80 })
    .toBuffer();
}

async function createValidExifJpegBuffer(): Promise<Buffer> {
  return sharp({
    create: {
      width: 8,
      height: 8,
      channels: 3,
      background: { r: 220, g: 80, b: 40 },
    },
  })
    .withExif({
      IFD0: {
        Make: 'CapeWiseFieldCam',
        Model: 'QField-GPS-9000',
        Software: 'QFieldTest',
      },
      IFD3: {
        GPSLatitudeRef: 'S',
        GPSLongitudeRef: 'E',
      },
    })
    .jpeg({ quality: 85 })
    .toBuffer();
}

async function createValidPngBuffer(): Promise<Buffer> {
  return sharp({
    create: {
      width: 4,
      height: 4,
      channels: 4,
      background: { r: 50, g: 160, b: 90, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

async function createValidWebpBuffer(): Promise<Buffer> {
  return sharp({
    create: {
      width: 4,
      height: 4,
      channels: 3,
      background: { r: 180, g: 140, b: 60 },
    },
  })
    .webp()
    .toBuffer();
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

describe('POST /api/survey/import-package multi-photo concurrency & cleanup', () => {
  const MULTI_TENANT = 'tenant_survey_multiphoto_test';
  const MULTI_PHOTO_DIR = path.join(ROOT_DIR, 'uploads', 'survey', MULTI_TENANT);
  let srv: http.Server;
  let baseUrl: string;
  let stubDir: string;
  let multiBlobStore: InMemorySurveyPhotoBlobStore;
  let activeLagMonitor: ReturnType<typeof monitorEventLoopDelay> | null = null;

  async function createLargeValidJpegBuffer(width = 900, height = 900): Promise<Buffer> {
    const rawPixels = crypto.randomBytes(width * height * 3);
    return sharp(rawPixels, { raw: { width, height, channels: 3 } })
      .jpeg({ quality: 92 })
      .toBuffer();
  }

  before(async () => {
    multiBlobStore = new InMemorySurveyPhotoBlobStore();
    stubDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'capewise_survey_multi_stub_'));
    const dynamicExtractorPath = path.join(stubDir, 'dynamic_extract_gpkg.py');
    await fs.promises.writeFile(dynamicExtractorPath, DYNAMIC_EXTRACTOR_PY, 'utf8');

    const app = express();
    app.use(express.raw({ type: 'application/zip', limit: '50mb' }));
    app.get('/api/health', (_req, res) => {
      res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
    });

    // Enable lag monitoring after body parsing completes so measurements isolate handler execution
    app.use('/api/survey/import-package', (_req, res, next) => {
      if (activeLagMonitor) {
        activeLagMonitor.enable();
        setImmediate(() => activeLagMonitor?.reset());
        res.once('finish', () => {
          activeLagMonitor?.disable();
        });
      }
      next();
    });

    const mockAuth = (
      req: express.Request & { auth?: unknown },
      _res: express.Response,
      next: express.NextFunction
    ) => {
      req.auth = {
        decodedToken: { uid: 'surveyor_multiphoto_test' },
        identity: {
          uid: 'surveyor_multiphoto_test',
          role: 'tenant_admin',
          tenantId: MULTI_TENANT,
          isSuperAdmin: true,
        },
      };
      next();
    };
    const mockRole =
      () => (_req: express.Request, _res: express.Response, next: express.NextFunction) =>
        next();

    app.use(
      createSurveyRouter(mockAuth, mockRole, {
        extractorScript: dynamicExtractorPath,
        photoBlobStore: multiBlobStore,
      })
    );

    srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, resolve));
    const port = (srv.address() as { port: number }).port;
    baseUrl = `http://127.0.0.1:${port}`;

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
    await fs.promises.rm(MULTI_PHOTO_DIR, { recursive: true, force: true });
  });

  it('imports multiple multi-megabyte photos concurrently without stalling /api/health or the event loop and verifies SHA-256 digests', async () => {
    multiBlobStore.clear();
    const tmpBefore = listCapewiseImportTmpDirs();

    const photoCount = 8;
    const zip = new AdmZip();
    const photosMeta: Record<string, unknown>[] = [];

    const generatedPhotos = await Promise.all(
      Array.from({ length: photoCount }, () => createLargeValidJpegBuffer(900, 900))
    );

    for (let i = 0; i < photoCount; i++) {
      const entryName = `DCIM/multi_photo_${i}.jpg`;
      zip.addFile(entryName, generatedPhotos[i]);
      photosMeta.push({
        id: `multi-photo-${i}`,
        inspection_id: 'insp-multi-001',
        file_path: entryName,
        caption: `Multi photo ${i}`,
        compass_heading_deg: String(i * 45),
        sha256_hash: '',
      });
    }

    const gpkgPayload = {
      inspections: [
        {
          id: 'insp-multi-001',
          parcel_id: 'PARCEL_MULTI_CONCURRENCY',
          access_status: 'full_access',
          lat: '-33.9249',
          lng: '18.4241',
          notes: 'Multi-photo concurrency test',
        },
      ],
      photos: photosMeta,
    };
    const gpkgBytes = Buffer.from(JSON.stringify(gpkgPayload), 'utf8');
    const gpkgSha = crypto.createHash('sha256').update(gpkgBytes).digest('hex');
    const manifest = {
      package_uuid: `multi-pkg-${crypto.randomUUID()}`,
      checksums: { 'survey_data.gpkg': gpkgSha },
    };
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest), 'utf8'));
    zip.addFile('survey_data.gpkg', gpkgBytes);
    const zipBuf = zip.toBuffer();

    const lagMonitor = monitorEventLoopDelay({ resolution: 10 });
    activeLagMonitor = lagMonitor;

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
        'Content-Type': 'application/zip',
        'x-tenant-id': MULTI_TENANT,
      },
      body: zipBuf,
    });
    const importDurationMs = performance.now() - importStart;
    const importBody = (await importRes.json()) as Record<string, unknown>;

    importInFlight = false;
    await healthPoller;
    lagMonitor.disable();
    activeLagMonitor = null;

    const maxEventLoopLagMs = lagMonitor.max / 1e6;
    const maxHealthLatencyMs = Math.max(...healthLatencies);

    assert.equal(importRes.status, 200, `Expected 200, got ${importRes.status}`);
    assert.equal(importBody.success, true);
    assert.equal(importBody.importedInspections, 1);
    assert.equal(importBody.importedPhotos, photoCount);
    assert.ok(
      healthLatencies.length >= 2,
      `Expected concurrent /api/health polling during multi-photo import (${importDurationMs.toFixed(1)}ms), got ${healthLatencies.length}`
    );
    assert.ok(
      maxHealthLatencyMs < 150,
      `Concurrent /api/health stalled during multi-photo import: max latency was ${maxHealthLatencyMs.toFixed(1)}ms`
    );
    assert.ok(
      maxEventLoopLagMs < 150,
      `Event loop stalled during multi-photo import: max lag was ${maxEventLoopLagMs.toFixed(1)}ms`
    );

    // Verify all sanitized photo blobs exist in tenant-scoped blob store with matching SHA-256 digests
    const storedKeys = multiBlobStore.listKeys();
    assert.equal(storedKeys.length, photoCount);
    for (const blobKey of storedKeys) {
      assert.match(blobKey, new RegExp(`^tenants/${MULTI_TENANT}/survey/[0-9a-f-]+\\.jpg$`, 'i'));
      const stored = multiBlobStore.get(blobKey);
      assert.ok(stored, `Expected stored blob for key ${blobKey}`);
      const computedSha = crypto.createHash('sha256').update(stored.buffer).digest('hex');
      assert.equal(stored.metadata.sha256Hash, computedSha);
      const meta = await sharp(stored.buffer).metadata();
      assert.equal(meta.format, 'jpeg');
      assert.equal(meta.exif, undefined);
    }
    assert.equal(fs.existsSync(MULTI_PHOTO_DIR), false, 'Zero survey photos should be written to local disk');

    const leakedDirs = await waitForTempDirsCleanup(tmpBefore);
    assert.deepEqual(leakedDirs, [], `Temp directories leaked after multi-photo import: ${leakedDirs.join(', ')}`);
  });

  it('cleans up all sibling photo writes when a mid-batch photo entry fails decompression', async () => {
    multiBlobStore.clear();
    const tmpBefore = listCapewiseImportTmpDirs();

    const photoCount = 6;
    const corruptIndex = 3;
    const validJpeg = await createValidJpegBuffer();
    const zip = new AdmZip();
    const photosMeta: Record<string, unknown>[] = [];

    for (let i = 0; i < photoCount; i++) {
      const entryName = `DCIM/cleanup_photo_${i}.jpg`;
      // Use compressible bytes for the corrupt target so AdmZip deflates it and CRC32 check triggers
      const photoBytes =
        i === corruptIndex
          ? Buffer.alloc(1024 * 1024, 0x5a)
          : validJpeg;
      zip.addFile(entryName, photoBytes);
      photosMeta.push({
        id: `cleanup-photo-${i}`,
        inspection_id: 'insp-cleanup-001',
        file_path: entryName,
        caption: `Cleanup photo ${i}`,
      });
    }

    const gpkgPayload = {
      inspections: [
        {
          id: 'insp-cleanup-001',
          parcel_id: 'PARCEL_MID_BATCH_CLEANUP',
          access_status: 'full_access',
          lat: '-33.9250',
          lng: '18.4250',
        },
      ],
      photos: photosMeta,
    };
    const gpkgBytes = Buffer.from(JSON.stringify(gpkgPayload), 'utf8');
    const gpkgSha = crypto.createHash('sha256').update(gpkgBytes).digest('hex');
    const manifest = {
      package_uuid: `cleanup-pkg-${crypto.randomUUID()}`,
      checksums: { 'survey_data.gpkg': gpkgSha },
    };
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest), 'utf8'));
    zip.addFile('survey_data.gpkg', gpkgBytes);

    const zipBuf = Buffer.from(zip.toBuffer());
    const targetName = `DCIM/cleanup_photo_${corruptIndex}.jpg`;
    const headerOffset = zipBuf.indexOf(Buffer.from(targetName, 'utf8'));
    assert.ok(headerOffset > 0, 'Target photo header must exist in zip buffer');
    // Flip a byte inside the compressed payload right after the local file header filename
    const payloadOffset = headerOffset + targetName.length + 16;
    zipBuf[payloadOffset] ^= 0xff;

    const res = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/zip',
        'x-tenant-id': MULTI_TENANT,
      },
      body: zipBuf,
    });
    assert.equal(res.status, 500, `Mid-batch corrupt photo entry must return 500, got ${res.status}`);

    // Verify zero orphaned photo blobs remain in blob store or on disk
    assert.equal(
      multiBlobStore.size,
      0,
      `Mid-batch failure must leave zero orphaned photo blobs, found: ${multiBlobStore.listKeys().join(', ')}`
    );
    assert.equal(fs.existsSync(MULTI_PHOTO_DIR), false);

    const leakedDirs = await waitForTempDirsCleanup(tmpBefore);
    assert.deepEqual(leakedDirs, [], `Temp directories leaked after mid-batch error: ${leakedDirs.join(', ')}`);
  });

  it('pre-validates oversized photo headers before uploading any sibling photos to blob storage', async () => {
    multiBlobStore.clear();
    const validJpeg = await createValidJpegBuffer();

    const zip = new AdmZip();
    zip.addFile('DCIM/preval_ok_0.jpg', validJpeg);
    zip.addFile('DCIM/preval_ok_1.jpg', validJpeg);
    zip.addFile('DCIM/preval_oversize.jpg', Buffer.alloc(11 * 1024 * 1024, 0x42));

    const gpkgPayload = {
      inspections: [
        {
          id: 'insp-preval-001',
          parcel_id: 'PARCEL_PREVAL_OVERSIZE',
          access_status: 'full_access',
          lat: '-33.9251',
          lng: '18.4251',
        },
      ],
      photos: [
        { id: 'p0', inspection_id: 'insp-preval-001', file_path: 'DCIM/preval_ok_0.jpg' },
        { id: 'p1', inspection_id: 'insp-preval-001', file_path: 'DCIM/preval_ok_1.jpg' },
        { id: 'p2', inspection_id: 'insp-preval-001', file_path: 'DCIM/preval_oversize.jpg' },
      ],
    };
    const gpkgBytes = Buffer.from(JSON.stringify(gpkgPayload), 'utf8');
    const gpkgSha = crypto.createHash('sha256').update(gpkgBytes).digest('hex');
    const manifest = {
      package_uuid: `preval-pkg-${crypto.randomUUID()}`,
      checksums: { 'survey_data.gpkg': gpkgSha },
    };
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest), 'utf8'));
    zip.addFile('survey_data.gpkg', gpkgBytes);

    const res = await fetch(`${baseUrl}/api/survey/import-package`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/zip',
        'x-tenant-id': MULTI_TENANT,
      },
      body: zip.toBuffer(),
    });
    assert.equal(res.status, 400);

    assert.equal(
      multiBlobStore.size,
      0,
      'Pre-validation rejection must not upload any photo blobs'
    );
    assert.equal(fs.existsSync(MULTI_PHOTO_DIR), false);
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
  let blobStore: InMemorySurveyPhotoBlobStore;

  let srv: http.Server;
  let baseUrl: string;
  let stubDir: string;

  before(async () => {
    SAMPLE_JPEG = await createValidJpegBuffer();
    blobStore = new InMemorySurveyPhotoBlobStore();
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

    app.use(
      createSurveyRouter(mockAuth, mockRole, {
        extractorScript: stubExtractorPath,
        photoBlobStore: blobStore,
      })
    );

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

  it('remaps in-batch photos to server UUIDs and uses tenant-scoped Azure blob keys without local disk writes', async () => {
    const parcelId = 'PARCEL_TENANT_A_REMAP';
    const tenantPhotoDir = path.join(ROOT_DIR, 'uploads', 'survey', TENANT_A);
    const beforeKeys = new Set(blobStore.listKeys());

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

    const newKeys = blobStore.listKeys().filter((k) => !beforeKeys.has(k));
    assert.equal(newKeys.length, 1);
    assert.notEqual(newKeys[0], `tenants/${TENANT_A}/survey/caller-supplied-photo-name.jpg`);
    assert.match(
      newKeys[0],
      new RegExp(`^tenants/${TENANT_A}/survey/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.jpg$`, 'i')
    );
    assert.equal(fs.existsSync(tenantPhotoDir), false, 'Zero survey photos should be written to uploads/survey');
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

describe('Survey photo EXIF sanitization, Azure Blob Storage, rollback & audited deletion', () => {
  const TENANT_A = 'tenant_a_popia_blob';
  const TENANT_B = 'tenant_b_popia_blob';

  let srv: http.Server;
  let baseUrl: string;
  let stubDir: string;
  let stubExtractorPath: string;
  let blobStore: InMemorySurveyPhotoBlobStore;
  let auditStore: InMemoryAuditLogStore;
  let auditService: AuditLogService;

  before(async () => {
    stubDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'capewise_survey_popia_stub_'));
    stubExtractorPath = path.join(stubDir, 'dynamic_extract_gpkg.py');
    await fs.promises.writeFile(stubExtractorPath, DYNAMIC_EXTRACTOR_PY, 'utf8');

    blobStore = new InMemorySurveyPhotoBlobStore();
    auditStore = new InMemoryAuditLogStore();
    auditService = new AuditLogService(auditStore, 'test-survey-audit-salt-01');

    const app = express();
    app.use(express.json({ limit: '50mb' }));

    const mockAuth = (req: any, _res: any, next: any) => {
      const tenantHeader = String(req.headers['x-test-tenant'] || TENANT_A);
      const roleHeader = String(req.headers['x-test-role'] || 'tenant_admin');
      const uidHeader = String(req.headers['x-test-uid'] || `uid_${tenantHeader}_${roleHeader}`);
      req.auth = {
        decodedToken: { uid: uidHeader, email: `${uidHeader}@capewise.test` },
        identity: {
          uid: uidHeader,
          role: roleHeader,
          tenantId: tenantHeader,
          isSuperAdmin: roleHeader === 'super_admin',
        },
      };
      next();
    };

    const mockRole = (allowedRoles: string[]) => (req: any, res: any, next: any) => {
      const role = req.auth?.identity?.role;
      if (!allowedRoles.includes(role)) {
        return res.status(403).json({ error: 'Insufficient role permissions' });
      }
      next();
    };

    app.use(
      createSurveyRouter(mockAuth, mockRole, {
        extractorScript: stubExtractorPath,
        photoBlobStore: blobStore,
        auditLogService: auditService,
      })
    );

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
  });

  it('strips EXIF/GPS metadata from uploaded JPEGs, stores stripped blobs in tenant prefix, and writes zero files to uploads/survey', async () => {
    const exifJpeg = await createValidExifJpegBuffer();
    const rawMeta = await sharp(exifJpeg).metadata();
    assert.ok(rawMeta.exif && rawMeta.exif.length > 0, 'Test fixture must contain EXIF bytes');
    assert.ok(exifJpeg.includes(Buffer.from('CapeWiseFieldCam')), 'Test fixture must contain camera EXIF string');

    const beforeKeys = new Set(blobStore.listKeys());
    const parcelId = 'PARCEL_EXIF_STRIP_001';
    const pkg = buildSurveyPackageBase64(
      {
        inspections: [
          {
            id: 'insp-exif-001',
            parcel_id: parcelId,
            access_status: 'full_access',
            lat: '-33.9249',
            lng: '18.4241',
            notes: 'EXIF sanitization check',
          },
        ],
        photos: [
          {
            id: 'photo-exif-001',
            inspection_id: 'insp-exif-001',
            file_path: 'DCIM/site_with_exif.jpg',
            caption: 'Site facade with EXIF',
          },
        ],
      },
      { 'DCIM/site_with_exif.jpg': exifJpeg }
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

    const newKeys = blobStore.listKeys().filter((k) => !beforeKeys.has(k));
    assert.equal(newKeys.length, 1);
    const blobKey = newKeys[0];
    assert.match(blobKey, new RegExp(`^tenants/${TENANT_A}/survey/[0-9a-f-]+\\.jpg$`, 'i'));

    const stored = blobStore.get(blobKey);
    assert.ok(stored, 'Sanitized blob must exist in blob store');
    assert.equal(stored.contentType, 'image/jpeg');
    assert.equal(stored.cacheControl, 'private, no-store');

    const sanitizedMeta = await sharp(stored.buffer).metadata();
    assert.equal(sanitizedMeta.format, 'jpeg');
    assert.equal(sanitizedMeta.exif, undefined, 'EXIF metadata must be completely stripped');
    assert.equal(
      stored.buffer.includes(Buffer.from('CapeWiseFieldCam')),
      false,
      'Sanitized JPEG bytes must not retain camera EXIF strings'
    );

    const expectedSha = crypto.createHash('sha256').update(stored.buffer).digest('hex');
    assert.equal(stored.metadata.sha256Hash, expectedSha);

    const getRes = await fetch(`${baseUrl}/api/survey/inspections/${parcelId}`, {
      headers: { 'x-test-tenant': TENANT_A },
    });
    const getBody = (await getRes.json()) as { inspections: Array<{ id: string }> };
    const storedPhotos = await getInspectionPhotosByInspectionId(getBody.inspections[0].id, TENANT_A);
    assert.equal(storedPhotos.length, 1);
    assert.equal(storedPhotos[0].blobPath, blobKey);
    assert.equal(storedPhotos[0].sha256Hash, expectedSha);

    assert.equal(
      fs.existsSync(path.join(ROOT_DIR, 'uploads', 'survey', TENANT_A)),
      false,
      'No survey photo binaries should persist on local disk'
    );
  });

  it('accepts valid PNG and WebP photos and re-encodes them as stripped JPEGs', async () => {
    const pngBuf = await createValidPngBuffer();
    const webpBuf = await createValidWebpBuffer();
    const beforeKeys = new Set(blobStore.listKeys());

    const pkg = buildSurveyPackageBase64(
      {
        inspections: [
          {
            id: 'insp-formats-001',
            parcel_id: 'PARCEL_FORMATS_001',
            access_status: 'full_access',
            lat: '-33.9249',
            lng: '18.4241',
          },
        ],
        photos: [
          {
            id: 'photo-png-001',
            inspection_id: 'insp-formats-001',
            file_path: 'DCIM/facade.png',
          },
          {
            id: 'photo-webp-001',
            inspection_id: 'insp-formats-001',
            file_path: 'DCIM/rear.webp',
          },
        ],
      },
      {
        'DCIM/facade.png': pngBuf,
        'DCIM/rear.webp': webpBuf,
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

    const newKeys = blobStore.listKeys().filter((k) => !beforeKeys.has(k));
    assert.equal(newKeys.length, 2);
    for (const key of newKeys) {
      const stored = blobStore.get(key)!;
      const meta = await sharp(stored.buffer).metadata();
      assert.equal(meta.format, 'jpeg');
      assert.equal(meta.exif, undefined);
    }
  });

  it('rejects non-image and corrupt binary photo entries with HTTP 400 and leaves zero orphaned blobs', async () => {
    const validJpeg = await createValidJpegBuffer();
    const nonImageBytes = Buffer.from('<html><script>alert(1)</script></html>', 'utf8');
    const corruptJpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);

    for (const [label, badBytes] of [
      ['non-image HTML', nonImageBytes],
      ['corrupt truncated JPEG', corruptJpegBytes],
    ] as const) {
      const beforeCount = blobStore.size;
      const pkg = buildSurveyPackageBase64(
        {
          inspections: [
            {
              id: `insp-bad-${label}`,
              parcel_id: `PARCEL_BAD_${label}`,
              access_status: 'full_access',
              lat: '-33.9249',
              lng: '18.4241',
            },
          ],
          photos: [
            {
              id: 'good-first',
              inspection_id: `insp-bad-${label}`,
              file_path: 'DCIM/good.jpg',
            },
            {
              id: 'bad-second',
              inspection_id: `insp-bad-${label}`,
              file_path: 'DCIM/bad.jpg',
            },
          ],
        },
        {
          'DCIM/good.jpg': validJpeg,
          'DCIM/bad.jpg': badBytes,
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

      assert.equal(res.status, 400, `${label} must return HTTP 400`);
      assert.equal(blobStore.size, beforeCount, `${label} must leave zero orphaned blobs`);
    }
  });

  it('rolls back all uploaded Azure blobs in finally when database persistence fails', async () => {
    const rollbackBlobStore = new InMemorySurveyPhotoBlobStore();
    const deletedPaths: string[] = [];
    const originalDelete = rollbackBlobStore.deletePhoto.bind(rollbackBlobStore);
    rollbackBlobStore.deletePhoto = async (tenantId: string, blobPath: string) => {
      deletedPaths.push(blobPath);
      return originalDelete(tenantId, blobPath);
    };

    const failApp = express();
    failApp.use(express.json({ limit: '50mb' }));
    const mockAuth = (req: any, _res: any, next: any) => {
      req.auth = {
        decodedToken: { uid: 'u-rollback' },
        identity: { uid: 'u-rollback', role: 'tenant_admin', tenantId: TENANT_A, isSuperAdmin: false },
      };
      next();
    };
    const mockRole = () => (_req: any, _res: any, next: any) => next();

    failApp.use(
      createSurveyRouter(mockAuth, mockRole, {
        extractorScript: stubExtractorPath,
        photoBlobStore: rollbackBlobStore,
        dbOperations: {
          insertInspectionPhotos: async () => {
            throw new Error('Simulated PostgreSQL insert failure');
          },
        },
      })
    );

    const failSrv = http.createServer(failApp);
    await new Promise<void>((resolve) => failSrv.listen(0, resolve));
    const failUrl = `http://127.0.0.1:${(failSrv.address() as { port: number }).port}`;

    try {
      const validJpeg = await createValidJpegBuffer();
      const pkg = buildSurveyPackageBase64(
        {
          inspections: [
            {
              id: 'insp-rollback-001',
              parcel_id: 'PARCEL_ROLLBACK_001',
              access_status: 'full_access',
              lat: '-33.9249',
              lng: '18.4241',
            },
          ],
          photos: [
            {
              id: 'photo-rb-1',
              inspection_id: 'insp-rollback-001',
              file_path: 'DCIM/rb1.jpg',
            },
            {
              id: 'photo-rb-2',
              inspection_id: 'insp-rollback-001',
              file_path: 'DCIM/rb2.jpg',
            },
          ],
        },
        {
          'DCIM/rb1.jpg': validJpeg,
          'DCIM/rb2.jpg': validJpeg,
        }
      );

      const res = await fetch(`${failUrl}/api/survey/import-package`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packageBase64: pkg }),
      });

      assert.equal(res.status, 500);
      assert.equal(deletedPaths.length, 2, 'Both uploaded blobs must be rolled back in finally');
      assert.equal(rollbackBlobStore.size, 0, 'Zero blobs may remain after DB failure rollback');
    } finally {
      await new Promise<void>((resolve) => failSrv.close(() => resolve()));
    }
  });

  it('deletes inspection records and Azure blobs on DELETE /api/survey/inspections/:id with audit log, and blocks unauthorized tenants and non-admins with 403', async () => {
    const validJpeg = await createValidJpegBuffer();
    const parcelId = 'PARCEL_DELETE_AUDIT_001';
    const pkg = buildSurveyPackageBase64(
      {
        inspections: [
          {
            id: 'insp-delete-001',
            parcel_id: parcelId,
            access_status: 'full_access',
            lat: '-33.9249',
            lng: '18.4241',
          },
        ],
        photos: [
          {
            id: 'photo-delete-001',
            inspection_id: 'insp-delete-001',
            file_path: 'DCIM/delete_me.jpg',
          },
        ],
      },
      { 'DCIM/delete_me.jpg': validJpeg }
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

    const listRes = await fetch(`${baseUrl}/api/survey/inspections/${parcelId}`, {
      headers: { 'x-test-tenant': TENANT_A },
    });
    const listBody = (await listRes.json()) as { inspections: Array<{ id: string }> };
    assert.equal(listBody.inspections.length, 1);
    const inspectionId = listBody.inspections[0].id;
    const photosBefore = await getInspectionPhotosByInspectionId(inspectionId, TENANT_A);
    assert.equal(photosBefore.length, 1);
    const targetBlobPath = photosBefore[0].blobPath;
    assert.equal(blobStore.has(targetBlobPath), true);

    // 1. Non-admin role (standard_user) in same tenant -> 403, blobs & DB intact
    const nonAdminRes = await fetch(`${baseUrl}/api/survey/inspections/${inspectionId}`, {
      method: 'DELETE',
      headers: {
        'x-test-tenant': TENANT_A,
        'x-test-role': 'standard_user',
      },
    });
    assert.equal(nonAdminRes.status, 403);
    assert.equal(blobStore.has(targetBlobPath), true);

    // 2. Unauthorized tenant admin with cross-tenant x-tenant-id header -> 403
    const crossHeaderRes = await fetch(`${baseUrl}/api/survey/inspections/${inspectionId}`, {
      method: 'DELETE',
      headers: {
        'x-test-tenant': TENANT_B,
        'x-test-role': 'tenant_admin',
        'x-tenant-id': TENANT_A,
      },
    });
    assert.equal(crossHeaderRes.status, 403);
    assert.equal(blobStore.has(targetBlobPath), true);

    // 3. Unauthorized tenant admin targeting tenant A's inspection ID directly -> 403
    const crossIdRes = await fetch(`${baseUrl}/api/survey/inspections/${inspectionId}`, {
      method: 'DELETE',
      headers: {
        'x-test-tenant': TENANT_B,
        'x-test-role': 'tenant_admin',
      },
    });
    assert.equal(crossIdRes.status, 403);
    assert.equal(blobStore.has(targetBlobPath), true);

    // 4. Authorized tenant_admin deletes inspection -> 200, blob removed, DB removed, audit log written
    const delRes = await fetch(`${baseUrl}/api/survey/inspections/${inspectionId}`, {
      method: 'DELETE',
      headers: {
        'x-test-tenant': TENANT_A,
        'x-test-role': 'tenant_admin',
        'x-test-uid': 'admin_tenant_a',
      },
    });
    assert.equal(delRes.status, 200);
    const delBody = (await delRes.json()) as Record<string, unknown>;
    assert.equal(delBody.success, true);
    assert.equal(delBody.inspectionId, inspectionId);
    assert.equal(delBody.deletedPhotosCount, 1);
    assert.ok(typeof delBody.auditLogId === 'string' && delBody.auditLogId.length > 0);

    assert.equal(blobStore.has(targetBlobPath), false, 'Azure blob must be deleted');

    const listAfterRes = await fetch(`${baseUrl}/api/survey/inspections/${parcelId}`, {
      headers: { 'x-test-tenant': TENANT_A },
    });
    const listAfterBody = (await listAfterRes.json()) as { count: number };
    assert.equal(listAfterBody.count, 0, 'Inspection DB record must be deleted');

    const photosAfter = await getInspectionPhotosByInspectionId(inspectionId, TENANT_A);
    assert.equal(photosAfter.length, 0, 'Inspection photo DB records must be deleted');

    const auditEntries = await auditStore.queryEntries({
      tenantId: TENANT_A,
      action: 'survey.inspection.delete',
    });
    assert.equal(auditEntries.length, 1);
    assert.equal(auditEntries[0].scope, 'tenant');
    assert.equal(auditEntries[0].resourceId, inspectionId);
    assert.equal(auditEntries[0].actor.uid, 'admin_tenant_a');
    assert.equal(auditEntries[0].outcome, 'success');
    assert.equal(auditEntries[0].metadata?.deletedPhotoCount, 1);
  });

  it('fails closed with HTTP 503 in production when Azure Blob Storage is unconfigured', async () => {
    const prodApp = express();
    prodApp.use(express.json({ limit: '50mb' }));
    const mockAuth = (req: any, _res: any, next: any) => {
      req.auth = {
        decodedToken: { uid: 'u-prod' },
        identity: { uid: 'u-prod', role: 'tenant_admin', tenantId: TENANT_A, isSuperAdmin: false },
      };
      next();
    };
    const mockRole = () => (_req: any, _res: any, next: any) => next();

    const prevConn = process.env.AZURE_STORAGE_CONNECTION_STRING;
    delete process.env.AZURE_STORAGE_CONNECTION_STRING;
    try {
      prodApp.use(
        createSurveyRouter(mockAuth, mockRole, {
          extractorScript: stubExtractorPath,
          isProduction: true,
        })
      );
    } finally {
      if (prevConn !== undefined) {
        process.env.AZURE_STORAGE_CONNECTION_STRING = prevConn;
      }
    }

    const prodSrv = http.createServer(prodApp);
    await new Promise<void>((resolve) => prodSrv.listen(0, resolve));
    const prodUrl = `http://127.0.0.1:${(prodSrv.address() as { port: number }).port}`;

    try {
      const validJpeg = await createValidJpegBuffer();
      const pkg = buildSurveyPackageBase64(
        {
          inspections: [
            {
              id: 'insp-prod-503',
              parcel_id: 'PARCEL_PROD_503',
              access_status: 'full_access',
              lat: '-33.9249',
              lng: '18.4241',
            },
          ],
          photos: [
            {
              id: 'photo-prod-503',
              inspection_id: 'insp-prod-503',
              file_path: 'DCIM/prod.jpg',
            },
          ],
        },
        { 'DCIM/prod.jpg': validJpeg }
      );

      const res = await fetch(`${prodUrl}/api/survey/import-package`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packageBase64: pkg }),
      });
      assert.equal(res.status, 503);
    } finally {
      await new Promise<void>((resolve) => prodSrv.close(() => resolve()));
    }
  });

  it('AzureSurveyPhotoBlobStore memoizes ContainerClient, sets private headers, treats BlobNotFound as idempotent, and blocks path traversal', async () => {
    let sdkLoads = 0;
    const uploadedCalls: Array<{ blobPath: string; options: unknown }> = [];
    const deletedPaths: string[] = [];

    const mockSdk: AzureSurveyStorageBlobModuleLike = {
      BlobServiceClient: {
        fromConnectionString: () => ({
          getContainerClient: () => ({
            getBlockBlobClient: (blobPath: string) => ({
              uploadData: async (_data, options) => {
                uploadedCalls.push({ blobPath, options });
              },
              deleteIfExists: async () => {
                deletedPaths.push(blobPath);
                if (blobPath.endsWith('missing.jpg')) {
                  throw { statusCode: 404, code: 'BlobNotFound' };
                }
                return { succeeded: true };
              },
            }),
          }),
        }),
      },
    };

    const store = new AzureSurveyPhotoBlobStore({
      connectionString: 'DefaultEndpointsProtocol=https;AccountName=testacct;AccountKey=dGVzdA==;',
      container: 'app-uploads',
      loadSdk: async () => {
        sdkLoads += 1;
        return mockSdk;
      },
    });

    const blobPath = await store.uploadPhoto(TENANT_A, 'photo_123', Buffer.from([0xff, 0xd8, 0xff]), {
      sha256Hash: 'abc123',
      inspectionId: 'insp_1',
    });
    assert.equal(blobPath, `tenants/${TENANT_A}/survey/photo_123.jpg`);
    assert.equal(uploadedCalls.length, 1);
    assert.deepEqual((uploadedCalls[0].options as any).blobHTTPHeaders, {
      blobContentType: 'image/jpeg',
      blobCacheControl: 'private, no-store',
    });

    // Second operation reuses memoized ContainerClient
    const deletedMissing = await store.deletePhoto(TENANT_A, `tenants/${TENANT_A}/survey/missing.jpg`);
    assert.equal(deletedMissing, false, 'BlobNotFound must resolve idempotently without throwing');
    assert.equal(sdkLoads, 1, 'ContainerClient must be memoized across calls');

    // Path traversal and cross-tenant prefixes must be rejected
    assert.throws(
      () => assertSurveyTenantBlobPath(TENANT_A, `tenants/${TENANT_A}/survey/../other/a.jpg`),
      /Forbidden blob path/
    );
    assert.throws(
      () => assertSurveyTenantBlobPath(TENANT_A, `tenants/${TENANT_B}/survey/a.jpg`),
      /Forbidden blob path/
    );
  });

  it('removes expired survey photo DB records, Azure blobs, and legacy local files during retention cleanup while preserving newer items', async () => {
    const retentionTenant = 'tenant_photo_retention_test';
    const retentionDir = path.join(process.cwd(), 'uploads', 'survey', retentionTenant);
    await fs.promises.rm(retentionDir, { recursive: true, force: true });
    await fs.promises.mkdir(retentionDir, { recursive: true });

    try {
      const now = new Date('2026-12-31T12:00:00Z');
      const oldDate = new Date(now.getTime() - 120 * 24 * 60 * 60 * 1000); // 120 days old
      const freshDate = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000); // 5 days old

      const inspId = crypto.randomUUID();
      const oldLocalPhotoId = crypto.randomUUID();
      const oldBlobPhotoId = crypto.randomUUID();
      const freshPhotoId = crypto.randomUUID();
      const oldFileName = `${oldLocalPhotoId}.jpg`;
      const freshFileName = `${freshPhotoId}.jpg`;
      const orphanOldFileName = `orphan-${crypto.randomUUID()}.jpg`;

      const oldFilePath = path.join(retentionDir, oldFileName);
      const freshFilePath = path.join(retentionDir, freshFileName);
      const orphanOldFilePath = path.join(retentionDir, orphanOldFileName);

      const sampleJpeg = await createValidJpegBuffer();
      const sampleSha = crypto.createHash('sha256').update(sampleJpeg).digest('hex');
      await fs.promises.writeFile(oldFilePath, sampleJpeg);
      await fs.promises.writeFile(freshFilePath, sampleJpeg);
      await fs.promises.writeFile(orphanOldFilePath, sampleJpeg);

      await fs.promises.utimes(oldFilePath, oldDate, oldDate);
      await fs.promises.utimes(freshFilePath, freshDate, freshDate);
      await fs.promises.utimes(orphanOldFilePath, oldDate, oldDate);

      const blobStore = new InMemorySurveyPhotoBlobStore();
      const oldBlobPath = await blobStore.uploadPhoto(retentionTenant, oldBlobPhotoId, sampleJpeg, {
        sha256Hash: sampleSha,
        inspectionId: inspId,
      });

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
            id: oldLocalPhotoId,
            inspectionId: inspId,
            blobPath: `/uploads/survey/${retentionTenant}/${oldFileName}`,
            sha256Hash: sampleSha,
            createdAt: oldDate,
          },
          {
            id: oldBlobPhotoId,
            inspectionId: inspId,
            blobPath: oldBlobPath,
            sha256Hash: sampleSha,
            createdAt: oldDate,
          },
          {
            id: freshPhotoId,
            inspectionId: inspId,
            blobPath: `/uploads/survey/${retentionTenant}/${freshFileName}`,
            sha256Hash: sampleSha,
            createdAt: freshDate,
          },
        ],
        retentionTenant
      );

      const result = await cleanupExpiredSurveyPhotos({
        retentionDays: 90,
        tenantId: retentionTenant,
        now,
        photoBlobStore: blobStore,
      });

      assert.equal(result.deletedDbRecords, 2);
      assert.deepEqual(result.removedBlobs, [oldBlobPath]);
      assert.equal(blobStore.has(oldBlobPath), false, 'Expired Azure blob must be deleted');
      assert.equal(fs.existsSync(oldFilePath), false, 'Expired DB-tracked local photo must be unlinked');
      assert.equal(fs.existsSync(orphanOldFilePath), false, 'Expired orphaned local photo must be unlinked');
      assert.equal(fs.existsSync(freshFilePath), true, 'Newer photo within retention window must be preserved');

      const remainingPhotos = await getInspectionPhotosByInspectionId(inspId, retentionTenant);
      assert.equal(remainingPhotos.length, 1);
      assert.equal(remainingPhotos[0].id, freshPhotoId);
    } finally {
      await fs.promises.rm(retentionDir, { recursive: true, force: true });
    }
  });

  it('preserves DB photo records on blob deletion failure, captures Sentry errors, and retries idempotently', async () => {
    const retryTenant = 'tenant_retention_retry_test';
    const now = new Date('2026-12-31T12:00:00Z');
    const oldDate = new Date(now.getTime() - 120 * 24 * 60 * 60 * 1000);
    const inspId = crypto.randomUUID();
    const photoId = crypto.randomUUID();
    const sampleJpeg = await createValidJpegBuffer();
    const sampleSha = crypto.createHash('sha256').update(sampleJpeg).digest('hex');

    const backingStore = new InMemorySurveyPhotoBlobStore();
    const blobPath = await backingStore.uploadPhoto(retryTenant, photoId, sampleJpeg, {
      sha256Hash: sampleSha,
      inspectionId: inspId,
    });

    await insertFieldInspections([
      {
        id: inspId,
        batchId: crypto.randomUUID(),
        tenantId: retryTenant,
        parcelId: 'PARCEL_RETENTION_RETRY',
        surveyorUserId: 'surveyor_retry',
        accessStatus: 'full_access',
        lat: '-33.9270',
        lng: '18.4270',
      },
    ]);
    await insertInspectionPhotos(
      [
        {
          id: photoId,
          inspectionId: inspId,
          blobPath,
          sha256Hash: sampleSha,
          createdAt: oldDate,
        },
      ],
      retryTenant
    );

    // 1. When photoBlobStore is null in production, skip Azure photo rows without deleting DB rows
    const prodNullResult = await cleanupExpiredSurveyPhotos({
      retentionDays: 90,
      tenantId: retryTenant,
      now,
      photoBlobStore: null,
      isProduction: true,
    });
    assert.equal(prodNullResult.deletedDbRecords, 0);
    assert.deepEqual(prodNullResult.skippedPaths, [blobPath]);
    assert.equal(backingStore.has(blobPath), true);
    assert.equal((await getInspectionPhotosByInspectionId(inspId, retryTenant)).length, 1);

    // 2. First attempt fails in Azure Blob Storage -> DB row kept intact and error captured to Sentry
    let failFirst = true;
    const capturedErrors: unknown[] = [];
    const flakyStore: InMemorySurveyPhotoBlobStore = Object.assign(
      Object.create(Object.getPrototypeOf(backingStore)),
      backingStore
    );
    flakyStore.deletePhoto = async (tenantId: string, targetPath: string) => {
      if (failFirst) {
        failFirst = false;
        throw new Error('Transient Azure Blob 503');
      }
      return backingStore.deletePhoto(tenantId, targetPath);
    };

    const firstAttempt = await cleanupExpiredSurveyPhotos({
      retentionDays: 90,
      tenantId: retryTenant,
      now,
      photoBlobStore: flakyStore,
      captureException: (err) => capturedErrors.push(err),
    });

    assert.equal(firstAttempt.deletedDbRecords, 0, 'DB row must remain when blob delete fails');
    assert.deepEqual(firstAttempt.removedBlobs, []);
    assert.deepEqual(firstAttempt.skippedPaths, [blobPath]);
    assert.equal(capturedErrors.length, 1, 'Storage error must be reported to Sentry');
    assert.equal(backingStore.has(blobPath), true);
    assert.equal((await getInspectionPhotosByInspectionId(inspId, retryTenant)).length, 1);

    // 3. Retry succeeds -> blob deleted and DB row purged
    const retryAttempt = await cleanupExpiredSurveyPhotos({
      retentionDays: 90,
      tenantId: retryTenant,
      now,
      photoBlobStore: flakyStore,
      captureException: (err) => capturedErrors.push(err),
    });

    assert.equal(retryAttempt.deletedDbRecords, 1);
    assert.deepEqual(retryAttempt.removedBlobs, [blobPath]);
    assert.deepEqual(retryAttempt.skippedPaths, []);
    assert.equal(backingStore.has(blobPath), false);
    assert.equal((await getInspectionPhotosByInspectionId(inspId, retryTenant)).length, 0);
  });

  it('rolls back transactional survey package persistence on failure and rethrows SQL batch errors', async () => {
    const txTenant = 'tenant_tx_rollback_test';
    const inspId = crypto.randomUUID();
    const batchId = crypto.randomUUID();

    // 1. In-memory transactional rollback: invalid photo inspection reference leaves zero persisted rows
    await assert.rejects(
      () =>
        persistSurveyImportPackage({
          batch: {
            id: batchId,
            tenantId: txTenant,
            surveyorUserId: 'surveyor_tx',
            packageUuid: batchId,
            archiveSha256: 'abc123',
            recordsCount: 1,
            photosCount: 1,
          },
          inspections: [
            {
              id: inspId,
              batchId,
              tenantId: txTenant,
              parcelId: 'PARCEL_TX_ROLLBACK',
              surveyorUserId: 'surveyor_tx',
              accessStatus: 'full_access',
              lat: '-33.9270',
              lng: '18.4270',
            },
          ],
          photos: [
            {
              id: crypto.randomUUID(),
              inspectionId: 'unknown-inspection-id',
              blobPath: `tenants/${txTenant}/survey/p1.jpg`,
              sha256Hash: 'deadbeef',
            },
          ],
        }),
      /Tenant ownership violation/
    );
    assert.equal(
      await getFieldInspectionById(inspId),
      null,
      'Inspection must not be persisted when photo validation fails in persistSurveyImportPackage'
    );

    // 2. SQL transaction wrapper: executes batch, inspection, and photo inserts inside a single transaction and propagates rollback errors
    let txStarted = 0;
    let txRolledBack = false;
    const txTablesInserted: string[] = [];
    const fakeTx = {
      insert: (table: any) => ({
        values: async () => {
          const tableName = table?.[Symbol.for('drizzle:Name')] ?? 'unknown';
          txTablesInserted.push(String(tableName));
          if (tableName === 'inspection_photos') {
            throw new Error('Simulated SQL photo insert constraint violation');
          }
        },
      }),
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: inspId }],
          }),
        }),
      }),
    };

    await assert.rejects(
      () =>
        persistSurveyImportPackage(
          {
            batch: {
              id: batchId,
              tenantId: txTenant,
              surveyorUserId: 'surveyor_tx',
              packageUuid: batchId,
              archiveSha256: 'abc123',
              recordsCount: 1,
              photosCount: 1,
            },
            inspections: [
              {
                id: inspId,
                batchId,
                tenantId: txTenant,
                parcelId: 'PARCEL_TX_SQL',
                surveyorUserId: 'surveyor_tx',
                accessStatus: 'full_access',
                lat: '-33.9270',
                lng: '18.4270',
              },
            ],
            photos: [
              {
                id: crypto.randomUUID(),
                inspectionId: inspId,
                blobPath: `tenants/${txTenant}/survey/p_sql.jpg`,
                sha256Hash: 'deadbeef',
              },
            ],
          },
          {
            isSqlActive: () => true,
            runTransaction: async (fn) => {
              txStarted += 1;
              try {
                return await fn(fakeTx as any);
              } catch (err) {
                txRolledBack = true;
                throw err;
              }
            },
          }
        ),
      /Simulated SQL photo insert constraint violation/
    );
    assert.equal(txStarted, 1, 'All three writes must run inside a single SQL transaction');
    assert.equal(txRolledBack, true, 'SQL transaction must roll back on insert failure');
    assert.deepEqual(txTablesInserted, [
      'field_import_batches',
      'field_inspections',
      'inspection_photos',
    ]);

    // 3. createFieldImportBatch rethrows PostgreSQL errors instead of silently falling back to memBatches
    const prevSqlHost = process.env.SQL_HOST;
    process.env.SQL_HOST = '127.0.0.1';
    try {
      await assert.rejects(() =>
        createFieldImportBatch({
          id: crypto.randomUUID(),
          tenantId: txTenant,
          surveyorUserId: 'surveyor_tx',
          packageUuid: 'pkg-sql-fail',
          archiveSha256: 'abc123',
          recordsCount: 0,
          photosCount: 0,
        })
      );
    } finally {
      if (prevSqlHost === undefined) {
        delete process.env.SQL_HOST;
      } else {
        process.env.SQL_HOST = prevSqlHost;
      }
    }
  });

  it('preserves Azure blobs when DB delete fails on DELETE /api/survey/inspections/:id and reports post-delete blob errors to Sentry', async () => {
    const sampleJpeg = await createValidJpegBuffer();
    const sampleSha = crypto.createHash('sha256').update(sampleJpeg).digest('hex');
    const orderTenant = 'tenant_delete_order_test';

    // Case A: DB delete throws -> zero Azure blobs deleted
    const inspFailId = crypto.randomUUID();
    const blobFailStore = new InMemorySurveyPhotoBlobStore();
    const protectedBlobPath = await blobFailStore.uploadPhoto(
      orderTenant,
      crypto.randomUUID(),
      sampleJpeg,
      { sha256Hash: sampleSha, inspectionId: inspFailId }
    );
    let deletePhotoCalls = 0;
    const origDelete = blobFailStore.deletePhoto.bind(blobFailStore);
    blobFailStore.deletePhoto = async (t, p) => {
      deletePhotoCalls += 1;
      return origDelete(t, p);
    };

    const failApp = express();
    failApp.use(express.json());
    const mockAuth = (req: any, _res: any, next: any) => {
      req.auth = {
        decodedToken: { uid: 'admin-del' },
        identity: { uid: 'admin-del', role: 'tenant_admin', tenantId: orderTenant, isSuperAdmin: false },
      };
      next();
    };
    const mockRole = () => (_req: any, _res: any, next: any) => next();

    failApp.use(
      createSurveyRouter(mockAuth, mockRole, {
        photoBlobStore: blobFailStore,
        dbOperations: {
          getFieldInspectionById: async () => ({
            id: inspFailId,
            tenantId: orderTenant,
            parcelId: 'PARCEL_DEL_FAIL',
            batchId: 'batch-1',
          }),
          getInspectionPhotosByInspectionId: async () => [
            {
              id: crypto.randomUUID(),
              inspectionId: inspFailId,
              blobPath: protectedBlobPath,
              sha256Hash: sampleSha,
            },
          ],
          deleteFieldInspection: async () => {
            throw new Error('PostgreSQL deadlock during delete');
          },
        },
      })
    );

    const failSrv = http.createServer(failApp);
    await new Promise<void>((resolve) => failSrv.listen(0, resolve));
    const failUrl = `http://127.0.0.1:${(failSrv.address() as { port: number }).port}`;
    try {
      const res = await fetch(`${failUrl}/api/survey/inspections/${inspFailId}`, {
        method: 'DELETE',
      });
      assert.equal(res.status, 500);
      assert.equal(deletePhotoCalls, 0, 'Azure blobs must NOT be deleted when DB delete fails');
      assert.equal(blobFailStore.has(protectedBlobPath), true);
    } finally {
      await new Promise<void>((resolve) => failSrv.close(() => resolve()));
    }

    // Case B: DB delete succeeds, first blob delete throws -> error captured to Sentry, second blob deleted, HTTP 200 + audit log
    const inspPostErrId = crypto.randomUUID();
    const postErrStore = new InMemorySurveyPhotoBlobStore();
    const blob1 = await postErrStore.uploadPhoto(orderTenant, crypto.randomUUID(), sampleJpeg, {
      sha256Hash: sampleSha,
      inspectionId: inspPostErrId,
    });
    const blob2 = await postErrStore.uploadPhoto(orderTenant, crypto.randomUUID(), sampleJpeg, {
      sha256Hash: sampleSha,
      inspectionId: inspPostErrId,
    });
    const origPostErrDelete = postErrStore.deletePhoto.bind(postErrStore);
    postErrStore.deletePhoto = async (t, p) => {
      if (p === blob1) {
        throw new Error('Azure blob delete transient failure');
      }
      return origPostErrDelete(t, p);
    };

    const capturedBlobErrors: unknown[] = [];
    const postErrAuditStore = new InMemoryAuditLogStore();
    const postErrApp = express();
    postErrApp.use(express.json());
    postErrApp.use(
      createSurveyRouter(mockAuth, mockRole, {
        photoBlobStore: postErrStore,
        auditLogService: new AuditLogService(postErrAuditStore, 'test-salt'),
        captureException: (err) => capturedBlobErrors.push(err),
        dbOperations: {
          getFieldInspectionById: async () => ({
            id: inspPostErrId,
            tenantId: orderTenant,
            parcelId: 'PARCEL_DEL_POST_ERR',
            batchId: 'batch-2',
          }),
          getInspectionPhotosByInspectionId: async () => [
            { id: crypto.randomUUID(), inspectionId: inspPostErrId, blobPath: blob1, sha256Hash: sampleSha },
            { id: crypto.randomUUID(), inspectionId: inspPostErrId, blobPath: blob2, sha256Hash: sampleSha },
          ],
          deleteFieldInspection: async () => ({ deleted: true }),
        },
      })
    );

    const postErrSrv = http.createServer(postErrApp);
    await new Promise<void>((resolve) => postErrSrv.listen(0, resolve));
    const postErrUrl = `http://127.0.0.1:${(postErrSrv.address() as { port: number }).port}`;
    try {
      const res = await fetch(`${postErrUrl}/api/survey/inspections/${inspPostErrId}`, {
        method: 'DELETE',
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { deletedBlobPaths: string[]; auditLogId: string };
      assert.deepEqual(body.deletedBlobPaths, [blob2]);
      assert.ok(body.auditLogId.length > 0);
      assert.equal(capturedBlobErrors.length, 1, 'Post-delete blob error must be reported to Sentry');
      assert.equal(postErrStore.has(blob2), false);
    } finally {
      await new Promise<void>((resolve) => postErrSrv.close(() => resolve()));
    }
  });

  it('redacts raw internal error messages in production HTTP 500 responses and captures exceptions to Sentry across all 4 survey routes', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const captured: unknown[] = [];
    const secretDetail = 'pg_secret_host=10.0.0.99 password_auth_failed';

    const prodErrApp = express();
    prodErrApp.use(express.json({ limit: '50mb' }));
    const mockAuth = (req: any, _res: any, next: any) => {
      req.auth = {
        decodedToken: { uid: 'u-prod-500' },
        identity: { uid: 'u-prod-500', role: 'tenant_admin', tenantId: TENANT_A, isSuperAdmin: false },
      };
      next();
    };
    const mockRole = () => (_req: any, _res: any, next: any) => next();

    prodErrApp.use(
      createSurveyRouter(mockAuth, mockRole, {
        extractorScript: stubExtractorPath,
        photoBlobStore: new InMemorySurveyPhotoBlobStore(),
        isProduction: true,
        captureException: (err) => captured.push(err),
        dbOperations: {
          persistSurveyImportPackage: async () => {
            throw new Error(`import crash: ${secretDetail}`);
          },
          getFieldInspectionsByParcel: async () => {
            throw new Error(`fetch crash: ${secretDetail}`);
          },
          updateFieldInspectionQa: async () => {
            throw new Error(`qa crash: ${secretDetail}`);
          },
          getFieldInspectionById: async () => {
            throw new Error(`delete crash: ${secretDetail}`);
          },
        },
      })
    );

    const srv = http.createServer(prodErrApp);
    await new Promise<void>((resolve) => srv.listen(0, resolve));
    const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;

    try {
      const pkg = buildSurveyPackageBase64({
        inspections: [
          {
            id: 'insp-500',
            parcel_id: 'PARCEL_500',
            access_status: 'full_access',
            lat: '-33.9249',
            lng: '18.4241',
          },
        ],
        photos: [],
      });

      const responses = await Promise.all([
        fetch(`${url}/api/survey/import-package`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ packageBase64: pkg }),
        }),
        fetch(`${url}/api/survey/inspections/PARCEL_500`),
        fetch(`${url}/api/survey/inspections/insp-500/qa-review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ qaStatus: 'approved' }),
        }),
        fetch(`${url}/api/survey/inspections/insp-500`, {
          method: 'DELETE',
        }),
      ]);

      for (const res of responses) {
        assert.equal(res.status, 500);
        const body = (await res.json()) as { error: string; code?: string };
        assert.equal(
          body.error.includes(secretDetail),
          false,
          `Production 500 response must redact internal error detail: got "${body.error}"`
        );
        assert.ok(typeof body.code === 'string' && body.code.length > 0);
      }

      assert.equal(captured.length, 4, 'All 4 survey route 500 errors must be captured to Sentry');
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
    }
  });
});

