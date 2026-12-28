/**
 * ============================================================
 * FILE: scripts/tiles/verify-gis-pipeline.ts
 * PURPOSE:
 *   End-to-end GIS verification harness for CI (`.github/workflows/gis-tiles-verify.yml`).
 *   Serves the committed Cape Town parcel fixture through a local ArcGIS-compatible
 *   HTTP endpoint, builds a real zoom 8-15 PMTiles archive via `buildCoctPmtiles`
 *   using real `tippecanoe` and `verifyPmtilesArchive`, serves the resulting archive
 *   over local HTTP Range, and executes `npm run smoke:pmtiles` verifying exit 0
 *   and strict SAS query redaction.
 *
 * RESPONSIBILITIES:
 *   - Load `fixtures/gis/coct-cadastre-sample.geojson`
 *   - Serve local ArcGIS metadata/count/query endpoints and HTTP Range tile serving
 *   - Run `buildCoctPmtiles` with zero mocked dependencies (real tippecanoe + verifyPmtilesArchive)
 *   - Invoke `npm run smoke:pmtiles` against the local Range URL with a synthetic query string
 *   - Assert zero credential/query leakage in smoke-test output and clean up temp files
 *
 * ARCHITECTURE ROLE:
 *   Executed by `.github/workflows/gis-tiles-verify.yml` (never part of `npm run gates`
 *   or `.github/workflows/ci.yml` because it requires `tippecanoe >= 2.0`).
 *
 * KEY ELEMENTS:
 *   - startLocalGisVerificationServer
 *   - verifyGisPipeline
 *
 * DEPENDENCIES:
 *   - scripts/tiles/build-coct-pmtiles.ts
 *   - fixtures/gis/coct-cadastre-sample.geojson
 *   - node:http, node:fs, node:os, node:path, node:child_process, node:url
 *
 * DATA FLOW:
 *   Input:  Committed Cape Town GeoJSON fixture
 *   Output: Verified .pmtiles archive + manifest + Range smoke test pass/fail
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for dedicated GIS CI workflow with real Tippecanoe verification.
 *
 * AI AGENT NOTES:
 *   - Requires `tippecanoe >= 2.0` on PATH.
 *   - Uses a harmless synthetic query parameter (`sp=r&sig=synthetic-redaction-check`)
 *     solely to verify URL redaction in `npm run smoke:pmtiles` output.
 * ============================================================
 */

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildCoctPmtiles } from './build-coct-pmtiles';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const DEFAULT_FIXTURE_PATH = path.join(REPO_ROOT, 'fixtures', 'gis', 'coct-cadastre-sample.geojson');
const SYNTHETIC_SIG_VALUE = 'synthetic-redaction-check';

interface FeatureCollection {
  type: 'FeatureCollection';
  features: unknown[];
}

function handleRangeRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  filePath: string,
): void {
  if (!fs.existsSync(filePath)) {
    res.statusCode = 404;
    res.end('Archive not found');
    return;
  }

  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const etag = `"pmtiles-${stat.size}-${Math.trunc(stat.mtimeMs)}"`;
  const rangeHeader = req.headers.range;

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('ETag', etag);
  res.setHeader('Content-Type', 'application/octet-stream');

  if (!rangeHeader) {
    res.statusCode = 200;
    res.setHeader('Content-Length', String(totalSize));
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) {
    res.statusCode = 416;
    res.setHeader('Content-Range', `bytes */${totalSize}`);
    res.end();
    return;
  }

  const start = Number(match[1]);
  const requestedEnd = match[2] ? Number(match[2]) : totalSize - 1;
  const end = Math.min(requestedEnd, totalSize - 1);

  if (start >= totalSize || start > end) {
    res.statusCode = 416;
    res.setHeader('Content-Range', `bytes */${totalSize}`);
    res.end();
    return;
  }

  const chunkLength = end - start + 1;
  res.statusCode = 206;
  res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
  res.setHeader('Content-Length', String(chunkLength));
  fs.createReadStream(filePath, { start, end }).pipe(res);
}

export async function verifyGisPipeline(fixturePath: string = DEFAULT_FIXTURE_PATH): Promise<void> {
  const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as FeatureCollection;
  if (fixture.type !== 'FeatureCollection' || !Array.isArray(fixture.features) || fixture.features.length === 0) {
    throw new Error(`Invalid GeoJSON fixture at ${fixturePath}`);
  }

  const tempOutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capewise-gis-verify-'));
  let builtArchivePath = '';

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');

    if (reqUrl.pathname === '/FeatureServer/0') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ copyrightText: 'City of Cape Town — Corporate GIS Cadastre (CI Fixture)' }));
      return;
    }

    if (reqUrl.pathname === '/FeatureServer/0/query') {
      res.setHeader('Content-Type', 'application/json');
      if (reqUrl.searchParams.get('returnCountOnly') === 'true') {
        res.end(JSON.stringify({ count: fixture.features.length }));
        return;
      }
      const offset = Number(reqUrl.searchParams.get('resultOffset') ?? '0');
      const count = Number(reqUrl.searchParams.get('resultRecordCount') ?? String(fixture.features.length));
      const slice = fixture.features.slice(offset, offset + count);
      res.end(JSON.stringify({ type: 'FeatureCollection', features: slice }));
      return;
    }

    if (reqUrl.pathname.startsWith('/tiles/') && builtArchivePath) {
      handleRangeRequest(req, res, builtArchivePath);
      return;
    }

    res.statusCode = 404;
    res.end('Not found');
  });

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });

    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind local GIS verification HTTP server');
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;

    // Route canonical HTTPS CoCT FeatureServer requests to the local fixture HTTP server
    // so buildCoctPmtiles exercises real fetchArcGisJson + HTTPS manifest validation without
    // hitting external ArcGIS servers during CI.
    const localFixtureFetch: typeof fetch = (input, init) => {
      const requested = new URL(typeof input === 'string' ? input : input.toString());
      const rewritten = new URL(`${baseUrl}${requested.pathname.endsWith('/query') ? '/FeatureServer/0/query' : '/FeatureServer/0'}${requested.search}`);
      return fetch(rewritten, init);
    };

    console.log(`[gis-verify] Building real zoom 8-15 PMTiles archive from ${path.relative(REPO_ROOT, fixturePath)}...`);
    const buildResult = await buildCoctPmtiles({
      outputDir: tempOutDir,
      pageSize: 2,
      dependencies: {
        fetchImpl: localFixtureFetch as never,
      },
    });
    builtArchivePath = buildResult.archivePath;

    console.log(
      `[gis-verify] Built ${buildResult.manifest.archive} (${buildResult.manifest.bytes} bytes, ${buildResult.manifest.featureCount} features, tippecanoe ${buildResult.manifest.build.version})`,
    );

    const rangeUrlWithSyntheticQuery = `${baseUrl}/tiles/${encodeURIComponent(buildResult.manifest.archive)}?sp=r&sig=${SYNTHETIC_SIG_VALUE}`;
    console.log('[gis-verify] Running `npm run --silent smoke:pmtiles` against local HTTP Range server...');

    const smokeRun = await new Promise<{ status: number | null; stdout: string; stderr: string }>(
      (resolve, reject) => {
        const child = spawn('npm', ['run', '--silent', 'smoke:pmtiles', '--', rangeUrlWithSyntheticQuery], {
          cwd: REPO_ROOT,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk: Buffer) => {
          stdout += chunk.toString('utf8');
        });
        child.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
        });
        child.once('error', reject);
        child.once('close', (status) => resolve({ status, stdout, stderr }));
      },
    );

    const combinedOutput = `${smokeRun.stdout}\n${smokeRun.stderr}`;
    if (smokeRun.stdout) process.stdout.write(smokeRun.stdout);
    if (smokeRun.stderr) process.stderr.write(smokeRun.stderr);

    if (smokeRun.status !== 0) {
      throw new Error(`npm run smoke:pmtiles exited with status ${String(smokeRun.status)}`);
    }

    if (
      combinedOutput.includes('sig=') ||
      combinedOutput.includes(SYNTHETIC_SIG_VALUE) ||
      combinedOutput.includes('?sp=r')
    ) {
      throw new Error('Redaction failure: smoke:pmtiles output leaked query parameters or sig=');
    }

    console.log('[gis-verify] PASS — real Tippecanoe build, verifyPmtilesArchive, Range serving, and redacted smoke:pmtiles verified.');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tempOutDir, { recursive: true, force: true });
  }
}

const invokedDirectly =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  verifyGisPipeline(process.argv[2] || DEFAULT_FIXTURE_PATH).catch((err: unknown) => {
    console.error(`[gis-verify] FAILED: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
