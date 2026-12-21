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
 *   - Requires python3 with osgeo/gdal bindings (installed before test:domain in CI).
 *   - Cleans up test uploads under uploads/survey/tenant_survey_concurrency_test.
 * ============================================================
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import express from 'express';
import AdmZip from 'adm-zip';
import { createSurveyRouter } from './surveyRoutes.ts';

const ROOT_DIR = process.cwd();
const PKG_SCRIPT = path.join(ROOT_DIR, 'scripts', 'field', 'package_survey_pilot.py');
const OUTPUT_DIR = path.join(ROOT_DIR, 'dist', 'field_pilot');
const TEST_TENANT = 'tenant_survey_concurrency_test';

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

  before(async () => {
    const gpkgPath = path.join(OUTPUT_DIR, 'survey_data.gpkg');
    if (!fs.existsSync(gpkgPath)) {
      execFileSync('python3', [PKG_SCRIPT], { encoding: 'utf8' });
    }

    const gpkgBytes = fs.readFileSync(gpkgPath);
    const gpkgSha = crypto.createHash('sha256').update(gpkgBytes).digest('hex');
    const manifest = {
      package_uuid: 'concurrency-test-pkg-001',
      checksums: { 'survey_data.gpkg': gpkgSha },
    };

    const zip = new AdmZip();
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest), 'utf8'));
    zip.addFile('survey_data.gpkg', gpkgBytes);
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

    app.use(createSurveyRouter(mockAuth, mockRole));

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
