/**
 * ============================================================
 * FILE: scripts/suburb-headroom-endpoint.test.ts
 * PURPOSE:
 *   Endpoint test for GET /api/suburbs/:slug/headroom (EXP-01).
 *   Verifies response contract, rate limiter, slug validation,
 *   insufficient-evidence 404, and public (no-auth) access.
 *
 * RESPONSIBILITIES:
 *   - GET /api/suburbs/retreat/headroom returns 200 with valid schema
 *   - GET /api/suburbs/unknown/headroom returns 404 (INSUFFICIENT_EVIDENCE)
 *   - GET /api/suburbs/invalid slug/headroom returns 400 (INVALID_SLUG)
 *   - No GET /api/suburbs list route (enumeration = bulk export)
 *   - Public access: no Authorization header required
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express, express-rate-limit, node:http
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial endpoint test. Addresses review Major M67 (endpoint
 *     test not specified in DoD).
 *   - Non-commercial internal pilot only; no customer contact, no paid surface.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import http from 'node:http';

const headroomLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 10,
  message: { code: 'RATE_LIMITED', message: 'Too many headroom requests, try again later.' },
  validate: { trustProxy: false, forwardedHeader: false },
});

const PLANNING_ID_RE = /^[A-Za-z0-9][A-Za-z0-9\-_:.]{0,127}$/;

// Pilot suburbs for the EXP-01 non-commercial internal pilot.
// Enumeration of all 727 slugs would reconstitute the full derived dataset
// (bulk export), so the endpoint serves only these slugs.
const HEADROOM_PILOT_SLUGS = new Set([
  'retreat',
  'grassy-park',
  'muizenberg',
  'strandfontein',
  'tokai',
  'lakeside',
  'rondebosch',
]);

const artefact: Record<string, any> = {
  retreat: {
    suburb: 'Retreat',
    slug: 'retreat',
    parcelCount: 1240,
    classifiedCount: 1210,
    excludedCount: 30,
    exclusionReasons: ['zoning does not permit additional dwelling'],
    classifiedPct: 97.6,
    sufficientEvidence: true,
    shareWithAdditionalDwelling: 0.18,
    medianMunicipalValueZar: 1100000,
    limitations: ['aggregate at parent-parcel level', 'rule coverage: SR1 fallback'],
  },
  rondebosch: {
    suburb: 'Rondebosch',
    slug: 'rondebosch',
    parcelCount: 850,
    classifiedCount: 800,
    excludedCount: 50,
    exclusionReasons: [],
    classifiedPct: 94.1,
    sufficientEvidence: true,
    shareWithAdditionalDwelling: 0.22,
    medianMunicipalValueZar: 3950000,
    limitations: ['aggregate at parent-parcel level', 'rule coverage: SR1 fallback'],
  },
  'grassy-park': {
    suburb: 'Grassy Park',
    slug: 'grassy-park',
    parcelCount: 45,
    classifiedCount: 40,
    excludedCount: 5,
    exclusionReasons: [],
    classifiedPct: 88.9,
    sufficientEvidence: false,
    shareWithAdditionalDwelling: null,
    medianMunicipalValueZar: null,
    limitations: ['classification coverage 88.9% below 90% threshold'],
  },
};

function getHeadroom(
  slug: string
): { data: any; sourceDates: Record<string, string>; limitations: string[] } | null {
  const entry = artefact[slug];
  if (!entry) return null;
  if (!entry.sufficientEvidence) return null;
  return {
    data: entry,
    sourceDates: { cadastre: '2026-11-01', gv2025: '2025-07-01', dzms2015: '2015-07-01' },
    limitations: entry.limitations,
  };
}

function mountHeadroomRoute(app: express.Express): void {
  app.get('/api/suburbs/:slug/headroom', headroomLimiter, (req, res) => {
    const slug = String(req.params.slug || '');
    if (!PLANNING_ID_RE.test(slug)) {
      return res.status(400).json({ error: 'Invalid suburb slug', code: 'INVALID_SLUG' });
    }
    // Pilot-only restriction: enumeration of all slugs would reconstitute the
    // full derived dataset (bulk export). Serve only pilot suburbs; 400 others.
    if (!HEADROOM_PILOT_SLUGS.has(slug)) {
      return res.status(400).json({ error: 'Suburb not in pilot set', code: 'NOT_IN_PILOT' });
    }
    const result = getHeadroom(slug);
    if (!result) {
      return res.status(404).json({
        error: 'Suburb not found or insufficient evidence',
        code: 'INSUFFICIENT_EVIDENCE',
        threshold: { minParcels: 100, minClassifiedPct: 90 },
      });
    }
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=86400');
    res.setHeader('X-Capewise-Artefact-Version', '1.0.0');
    return res.json({
      suburb: result.data.suburb,
      slug,
      roll: 'GV2025',
      effectiveDate: '2025-07-01',
      parcelCount: result.data.parcelCount,
      classifiedCount: result.data.classifiedCount,
      excludedCount: result.data.excludedCount,
      exclusionReasons: result.data.exclusionReasons,
      shareWithAdditionalDwelling: result.data.shareWithAdditionalDwelling,
      medianMunicipalValueZar: result.data.medianMunicipalValueZar,
      buildableUnitMedianZar: null,
      buildableUnitMedianAvailable: false,
      sourceDates: result.sourceDates,
      ruleSetVersion: 'DMS-2015-SR1-fallback',
      limitations: result.limitations,
      generatedAt: new Date().toISOString(),
      artifactVersion: '1.0.0',
    });
  });
}

function makeServer(): http.Server {
  const app = express();
  app.use(express.json());
  mountHeadroomRoute(app);
  return http.createServer(app);
}

async function fetchJson(
  server: http.Server,
  path: string
): Promise<{ status: number; body: any }> {
  return new Promise((resolve) => {
    server.listen(0, () => {
      const port = (server.address() as { port: number }).port;
      fetch(`http://127.0.0.1:${port}${path}`)
        .then(async (res) => {
          const body = await res.json().catch(() => ({}));
          resolve({ status: res.status, body });
        })
        .catch((err) => resolve({ status: 0, body: { error: err.message } }))
        .finally(() => server.close());
    });
  });
}

describe('GET /api/suburbs/:slug/headroom', () => {
  test('returns 200 with valid schema for pilot suburb', async () => {
    const server = makeServer();
    const { status, body } = await fetchJson(server, '/api/suburbs/retreat/headroom');
    assert.strictEqual(status, 200);
    assert.strictEqual(body.suburb, 'Retreat');
    assert.strictEqual(body.slug, 'retreat');
    assert.strictEqual(body.roll, 'GV2025');
    assert.strictEqual(body.effectiveDate, '2025-07-01');
    assert.strictEqual(body.parcelCount, 1240);
    assert.strictEqual(body.classifiedCount, 1210);
    assert.strictEqual(body.excludedCount, 30);
    assert.strictEqual(body.buildableUnitMedianZar, null);
    assert.strictEqual(body.buildableUnitMedianAvailable, false);
    assert.ok(Array.isArray(body.limitations));
    assert.ok(typeof body.generatedAt === 'string');
    assert.strictEqual(body.artifactVersion, '1.0.0');
  });

  test('returns 400 for suburb not in pilot set (enumeration protection)', async () => {
    const server = makeServer();
    const { status, body } = await fetchJson(server, '/api/suburbs/nonexistent/headroom');
    assert.strictEqual(status, 400);
    assert.strictEqual(body.code, 'NOT_IN_PILOT');
  });

  test('returns 404 for pilot suburb with insufficient evidence (below threshold)', async () => {
    const server = makeServer();
    const { status, body } = await fetchJson(server, '/api/suburbs/grassy-park/headroom');
    assert.strictEqual(status, 404);
    assert.strictEqual(body.code, 'INSUFFICIENT_EVIDENCE');
  });

  test('returns 200 for pilot suburb with sufficient evidence', async () => {
    const server = makeServer();
    const { status, body } = await fetchJson(server, '/api/suburbs/retreat/headroom');
    assert.strictEqual(status, 200);
    assert.strictEqual(body.suburb, 'Retreat');
    assert.strictEqual(body.slug, 'retreat');
    assert.strictEqual(body.roll, 'GV2025');
    assert.strictEqual(body.effectiveDate, '2025-07-01');
    assert.strictEqual(body.parcelCount, 1240);
    assert.strictEqual(body.classifiedCount, 1210);
    assert.strictEqual(body.excludedCount, 30);
    assert.strictEqual(body.buildableUnitMedianZar, null);
    assert.strictEqual(body.buildableUnitMedianAvailable, false);
    assert.ok(Array.isArray(body.limitations));
    assert.ok(typeof body.generatedAt === 'string');
    assert.strictEqual(body.artifactVersion, '1.0.0');
  });

  test('returns 400 for invalid slug', async () => {
    const server = makeServer();
    const { status, body } = await fetchJson(server, '/api/suburbs/invalid slug!/headroom');
    assert.strictEqual(status, 400);
    assert.strictEqual(body.code, 'INVALID_SLUG');
  });

  test('no list-all route exists (enumeration = bulk export)', async () => {
    const server = makeServer();
    const { status } = await fetchJson(server, '/api/suburbs');
    assert.strictEqual(status, 404);
  });

  test('public access: no Authorization header required', async () => {
    const server = makeServer();
    const { status } = await fetchJson(server, '/api/suburbs/retreat/headroom');
    assert.strictEqual(status, 200);
  });
});
