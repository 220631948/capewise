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

describe('POST /api/survey/import-package multi-photo concurrency & cleanup', () => {
  const MULTI_TENANT = 'tenant_survey_multiphoto_test';
  const MULTI_PHOTO_DIR = path.join(ROOT_DIR, 'uploads', 'survey', MULTI_TENANT);
  let srv: http.Server;
  let baseUrl: string;
  let stubDir: string;
  let activeLagMonitor: ReturnType<typeof monitorEventLoopDelay> | null = null;

  before(async () => {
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

    app.use(createSurveyRouter(mockAuth, mockRole, { extractorScript: dynamicExtractorPath }));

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
    await fs.promises.rm(MULTI_PHOTO_DIR, { recursive: true, force: true });
    const tmpBefore = listCapewiseImportTmpDirs();

    const photoCount = 8;
    const photoSizeBytes = 2 * 1024 * 1024; // 2 MiB each = 16 MiB total
    const expectedDigests = new Map<string, number>();
    const zip = new AdmZip();
    const photosMeta: Record<string, unknown>[] = [];

    for (let i = 0; i < photoCount; i++) {
      const photoBytes = crypto.randomBytes(photoSizeBytes);
      const digest = crypto.createHash('sha256').update(photoBytes).digest('hex');
      expectedDigests.set(digest, (expectedDigests.get(digest) ?? 0) + 1);
      const entryName = `DCIM/multi_photo_${i}.jpg`;
      zip.addFile(entryName, photoBytes);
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

    // Verify all written photo files exist on disk and match expected SHA-256 digests
    const writtenFiles = (await fs.promises.readdir(MULTI_PHOTO_DIR)).filter((f) => f.endsWith('.jpg'));
    assert.equal(writtenFiles.length, photoCount);

    const actualDigests = new Map<string, number>();
    for (const fileName of writtenFiles) {
      const diskBytes = await fs.promises.readFile(path.join(MULTI_PHOTO_DIR, fileName));
      const diskSha = crypto.createHash('sha256').update(diskBytes).digest('hex');
      actualDigests.set(diskSha, (actualDigests.get(diskSha) ?? 0) + 1);
    }
    assert.deepEqual(actualDigests, expectedDigests, 'Written photo SHA-256 digests must match input buffers');

    const leakedDirs = await waitForTempDirsCleanup(tmpBefore);
    assert.deepEqual(leakedDirs, [], `Temp directories leaked after multi-photo import: ${leakedDirs.join(', ')}`);
  });

  it('cleans up all sibling photo writes when a mid-batch photo entry fails decompression', async () => {
    await fs.promises.rm(MULTI_PHOTO_DIR, { recursive: true, force: true });
    const tmpBefore = listCapewiseImportTmpDirs();

    const photoCount = 6;
    const corruptIndex = 3;
    const zip = new AdmZip();
    const photosMeta: Record<string, unknown>[] = [];

    for (let i = 0; i < photoCount; i++) {
      const entryName = `DCIM/cleanup_photo_${i}.jpg`;
      // Use compressible bytes for the corrupt target so AdmZip deflates it and CRC32 check triggers
      const photoBytes =
        i === corruptIndex
          ? Buffer.alloc(1024 * 1024, 0x5a)
          : crypto.randomBytes(1024 * 1024);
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

    // Verify zero orphaned photo files remain on disk
    const remainingFiles = fs.existsSync(MULTI_PHOTO_DIR)
      ? await fs.promises.readdir(MULTI_PHOTO_DIR)
      : [];
    assert.deepEqual(
      remainingFiles,
      [],
      `Mid-batch failure must leave no orphaned photo files, found: ${remainingFiles.join(', ')}`
    );

    const leakedDirs = await waitForTempDirsCleanup(tmpBefore);
    assert.deepEqual(leakedDirs, [], `Temp directories leaked after mid-batch error: ${leakedDirs.join(', ')}`);
  });

  it('pre-validates oversized photo headers before writing any sibling photos to disk', async () => {
    await fs.promises.rm(MULTI_PHOTO_DIR, { recursive: true, force: true });

    const zip = new AdmZip();
    zip.addFile('DCIM/preval_ok_0.jpg', crypto.randomBytes(256 * 1024));
    zip.addFile('DCIM/preval_ok_1.jpg', crypto.randomBytes(256 * 1024));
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

    const remainingFiles = fs.existsSync(MULTI_PHOTO_DIR)
      ? await fs.promises.readdir(MULTI_PHOTO_DIR)
      : [];
    assert.deepEqual(remainingFiles, [], 'Pre-validation rejection must not write any files to disk');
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

