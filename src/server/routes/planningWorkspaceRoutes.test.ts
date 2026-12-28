/**
 * ============================================================
 * FILE: src/server/routes/planningWorkspaceRoutes.test.ts
 * PURPOSE:
 *   Unit and integration tests for the unified Planning Workspace API:
 *   GET /api/planning/workspace, POST /api/planning/community,
 *   POST /api/planning/community/:id/upvote,
 *   PATCH /api/planning/change-observations/:id, and
 *   POST /api/planning/workspace/report.
 *
 * RESPONSIBILITIES:
 *   - Verify fail-closed HTTP 401 on unauthenticated workspace requests
 *   - Verify tenant isolation derives tenantId strictly from verified req.auth
 *   - Verify provenance metadata and commercial clearance gating (availability: 'gated')
 *   - Verify zero Retreat/Cafda string or coordinate drift for non-Retreat suburbs
 *   - Verify BigQuery guardrails (maximumBytesBilled, useLegacySql: false, parameterMode: 'NAMED')
 *   - Verify EPSG:4326 validation, Null Island rejection, POPIA PII stripping,
 *     per-tenant rate limiting, atomic upvotes, and change-observation verification
 *
 * ARCHITECTURE ROLE:
 *   Server route regression suite auto-discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - Ephemeral Express server harness with in-memory Firestore mock
 *   - Captured BigQuery query options and mocked allowlisted CoCT parcel lookup
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express, express-rate-limit
 *   - ./planningWorkspaceRoutes.ts, ../authGuard.ts, ./bigqueryAnalyticsRoutes.ts
 *
 * DATA FLOW:
 *   Input: HTTP requests against ephemeral Express app mounting planning workspace handlers
 *   Output: Assertions on HTTP status codes, JSON payloads, Firestore docs, and BigQuery options
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation for unified planning workspace API.
 *   - 2026-12-27: Mounted express-rate-limit on test harness routes, switched
 *     cadastre URL assertion to parsed URL hostname check, and added ReDoS
 *     regression coverage for stripPopiaPii.
 * ============================================================
 */

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Firestore } from 'firebase-admin/firestore';
import { createRequireAuth, type AuthedRequest } from '../authGuard.ts';
import { BIGQUERY_MAX_BYTES_BILLED } from './bigqueryAnalyticsRoutes.ts';
import {
  PLANNING_COMMUNITY_COLLECTION,
  PLANNING_CHANGE_COLLECTION,
  BIGQUERY_JOB_TIMEOUT_MS,
  BIGQUERY_SPATIAL_CACHE_TTL_MS,
  BIGQUERY_SPATIAL_CACHE_MAX_ENTRIES,
  createPlanningWorkspaceGetHandler,
  createPlanningCommunityPostHandler,
  createPlanningCommunityUpvoteHandler,
  createPlanningChangeVerificationPatchHandler,
  createPlanningReportPostHandler,
  resetCommunityRateBucketsForTest,
  resetPlanningWorkspaceCachesForTest,
  stripPopiaPii,
  type PlanningBigQueryClientLike,
  type PlanningBigQueryQueryOptions,
} from './planningWorkspaceRoutes.ts';
import type { SuburbListItem } from '../../types/suburb.ts';
import type { PlanningWorkspaceResponse } from '../../types/planning.ts';

const FIXED_DATE = new Date('2026-12-27T12:00:00.000Z');

const MOCK_SUBURBS: SuburbListItem[] = [
  {
    suburb: 'Sea Point',
    medianValueZar: 6800000,
    zarPerSqm: 28500,
    propertyCount: 4120,
    valueChangePct: 12.4,
    provenanceBadge: 'CoCT GV2025 Valuation Roll',
  },
  {
    suburb: 'Bellville',
    medianValueZar: 2450000,
    zarPerSqm: 5200,
    propertyCount: 9380,
    valueChangePct: 8.1,
    provenanceBadge: 'CoCT GV2025 Valuation Roll',
  },
  {
    suburb: 'Claremont',
    medianValueZar: 4950000,
    zarPerSqm: 14800,
    propertyCount: 6210,
    valueChangePct: 10.2,
    provenanceBadge: 'CoCT GV2025 Valuation Roll',
  },
];

const RETREAT_FORBIDDEN_STRINGS = [
  'Retreat Road',
  'Keysers River',
  'Cafda 11kV Substation',
  'Retreat CHC',
  '18.4720',
  '-34.0580',
];

function createMockFirestore(
  seed: Record<string, Record<string, Record<string, unknown>>> = {},
) {
  const collections = new Map<string, Map<string, Record<string, unknown>>>();
  for (const [colName, docs] of Object.entries(seed)) {
    const map = new Map<string, Record<string, unknown>>();
    for (const [id, data] of Object.entries(docs)) {
      map.set(id, { ...data });
    }
    collections.set(colName, map);
  }

  let autoIdCounter = 0;

  function ensureCol(name: string) {
    let map = collections.get(name);
    if (!map) {
      map = new Map<string, Record<string, unknown>>();
      collections.set(name, map);
    }
    return map;
  }

  const db = {
    collection(collectionName: string) {
      const col = ensureCol(collectionName);
      return {
        where(field: string, _op: string, value: unknown) {
          return {
            limit(n: number) {
              return {
                async get() {
                  const matched: Array<{ id: string; data: () => Record<string, unknown> }> = [];
                  for (const [id, data] of col.entries()) {
                    if (data[field] === value) {
                      matched.push({ id, data: () => ({ ...data }) });
                      if (matched.length >= n) break;
                    }
                  }
                  return {
                    forEach(cb: (doc: { id: string; data: () => Record<string, unknown> }) => void) {
                      matched.forEach(cb);
                    },
                  };
                },
              };
            },
          };
        },
        async add(payload: Record<string, unknown>) {
          autoIdCounter += 1;
          const id = `doc-${autoIdCounter}`;
          col.set(id, { ...payload });
          return { id };
        },
        doc(docId: string) {
          return {
            async get() {
              const found = col.get(docId);
              if (!found) {
                return { exists: false, data: () => undefined };
              }
              return { exists: true, data: () => ({ ...found }) };
            },
            async set(payload: Record<string, unknown>) {
              col.set(docId, { ...payload });
            },
            async update(patch: Record<string, unknown>) {
              const existing = col.get(docId);
              if (!existing) throw new Error('Document not found');
              const next = { ...existing };
              for (const [k, v] of Object.entries(patch)) {
                if (v && typeof v === 'object' && '__inc' in (v as Record<string, unknown>)) {
                  const delta = Number((v as { __inc: number }).__inc) || 0;
                  next[k] = (Number(next[k]) || 0) + delta;
                } else {
                  next[k] = v;
                }
              }
              col.set(docId, next);
            },
          };
        },
      };
    },
  } as unknown as Firestore;

  return { db, collections };
}

let server: http.Server | undefined;

interface StartServerOptions {
  auth?: Partial<AuthedRequest['auth']> | null;
  useRealAuthGuard?: boolean;
  db?: Firestore | null;
  commercialClearanceApproved?: boolean;
  suburbs?: SuburbListItem[];
  getSuburbList?: () => Promise<SuburbListItem[]>;
  fetchImpl?: typeof fetch;
  bqRows?: Array<{ feature_count?: number; amenity_count?: number }>;
  bqQueryImpl?: (
    queryOpts: PlanningBigQueryQueryOptions,
  ) => Promise<[Array<{ feature_count?: unknown; amenity_count?: unknown }>]>;
  now?: () => Date;
}

async function startTestServer(opts: StartServerOptions = {}) {
  const capturedQueries: PlanningBigQueryQueryOptions[] = [];
  let cachedBq: PlanningBigQueryClientLike | null = null;

  const mockBqClient: PlanningBigQueryClientLike = {
    async query(queryOpts: PlanningBigQueryQueryOptions) {
      capturedQueries.push(queryOpts);
      if (opts.bqQueryImpl) {
        return opts.bqQueryImpl(queryOpts);
      }
      return [opts.bqRows ?? [{ feature_count: 145, amenity_count: 24 }]];
    },
  };

  const app = express();
  app.use(express.json());

  const authMiddleware: express.RequestHandler = opts.useRealAuthGuard
    ? createRequireAuth({
        verifyToken: async () => {
          throw new Error('Invalid token');
        },
        resolveIdentity: async () => {
          throw new Error('Should not resolve unauthenticated identity');
        },
      })
    : (req, _res, next) => {
        if (opts.auth !== null) {
          (req as AuthedRequest).auth = {
            token: 'test-token',
            decodedToken: { uid: 'uid-alpha', tenantId: 'tenant-alpha' },
            identity: {
              uid: 'uid-alpha',
              tenantId: 'tenant-alpha',
              isSuperAdmin: false,
              roles: ['planner'],
              workspaceRole: 'admin',
            },
            ...(opts.auth ?? {}),
          } as AuthedRequest['auth'];
        }
        next();
      };

  const deps = {
    getDb: () => (opts.db === undefined ? createMockFirestore().db : opts.db),
    getSuburbList: opts.getSuburbList ?? (async () => opts.suburbs ?? MOCK_SUBURBS),
    getBigQueryClient: () => cachedBq,
    setBigQueryClient: (c: PlanningBigQueryClientLike) => {
      cachedBq = c;
    },
    createBigQueryClient: () => mockBqClient,
    fetchImpl:
      opts.fetchImpl ??
      (async () =>
        new Response(JSON.stringify({ features: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })),
    isCommercialClearanceApproved: () => opts.commercialClearanceApproved ?? false,
    increment: (n: number) => ({ __inc: n }),
    now: opts.now ?? (() => FIXED_DATE),
  };

  const testPlanningLimiter = rateLimit({
    windowMs: 60_000,
    max: 1000,
    standardHeaders: false,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
  });

  app.get(
    '/api/planning/workspace',
    testPlanningLimiter,
    authMiddleware,
    createPlanningWorkspaceGetHandler(deps),
  );
  app.post(
    '/api/planning/community',
    testPlanningLimiter,
    authMiddleware,
    createPlanningCommunityPostHandler(deps),
  );
  app.post(
    '/api/planning/community/:id/upvote',
    testPlanningLimiter,
    authMiddleware,
    createPlanningCommunityUpvoteHandler(deps),
  );
  app.patch(
    '/api/planning/change-observations/:id',
    testPlanningLimiter,
    authMiddleware,
    createPlanningChangeVerificationPatchHandler(deps),
  );
  app.post(
    '/api/planning/workspace/report',
    testPlanningLimiter,
    authMiddleware,
    createPlanningReportPostHandler(deps),
  );

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server!.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return { baseUrl, capturedQueries };
}

afterEach(async () => {
  resetCommunityRateBucketsForTest();
  resetPlanningWorkspaceCachesForTest();
  if (server) {
    const s = server;
    server = undefined;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

test('GET /api/planning/workspace returns HTTP 401 without Authorization header', async () => {
  const { baseUrl } = await startTestServer({ useRealAuthGuard: true });
  const res = await fetch(`${baseUrl}/api/planning/workspace?suburb=Sea+Point`);
  assert.equal(res.status, 401);
});

test('GET /api/planning/workspace scopes tenant from verified auth, stamps provenance, gates uncleared layers, and enforces BigQuery guardrails', async () => {
  const { db } = createMockFirestore({
    [PLANNING_COMMUNITY_COLLECTION]: {
      'pin-alpha': {
        tenantId: 'tenant-alpha',
        suburb: 'Sea Point',
        category: 'public_lighting_concern',
        title: 'Dark promenade section',
        description: 'Streetlights out along Beach Road.',
        geometryType: 'Point',
        coordinates: [18.389, -33.916],
        moderationState: 'approved',
        upvotes: 3,
        anonymisedAuthorTag: 'Resident #101',
        createdAt: '2026-12-26T10:00:00.000Z',
      },
      'pin-beta': {
        tenantId: 'tenant-beta',
        suburb: 'Sea Point',
        category: 'illegal_dumping_spot',
        title: 'Cross-tenant pin that must never leak',
        description: 'Should not appear for tenant-alpha.',
        geometryType: 'Point',
        coordinates: [18.389, -33.916],
        moderationState: 'approved',
        upvotes: 1,
        anonymisedAuthorTag: 'Resident #202',
        createdAt: '2026-12-26T11:00:00.000Z',
      },
    },
  });

  const { baseUrl, capturedQueries } = await startTestServer({
    db,
    commercialClearanceApproved: false,
  });

  // Attempt tenant spoofing via query parameter
  const res = await fetch(
    `${baseUrl}/api/planning/workspace?suburb=Sea+Point&tenantId=tenant-beta`,
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, any>;

  assert.equal(body.success, true);
  assert.equal(body.tenantId, 'tenant-alpha');
  assert.equal(body.suburb, 'Sea Point');
  assert.equal(body.commercialClearanceApproved, false);

  // Tenant isolation on community submissions
  assert.equal(body.studios.community.submissions.length, 1);
  assert.equal(body.studios.community.submissions[0].id, 'pin-alpha');

  // Provenance present on all 11 studios
  const expectedStudios = [
    'observatory',
    'housing',
    'infrastructure',
    'accessibility',
    'change',
    'hotspots',
    'climate',
    'community',
    'screening',
    'reports',
    'taxUdz',
  ];
  for (const key of expectedStudios) {
    const prov = body.studios[key]?.provenance;
    assert(prov, `Missing provenance for studio ${key}`);
    assert.equal(typeof prov.source, 'string');
    assert.equal(typeof prov.custodian, 'string');
    assert.equal(typeof prov.lastUpdated, 'string');
    assert.equal(typeof prov.version, 'string');
    assert.equal(typeof prov.availability, 'string');
  }

  // Commercial clearance gating respected
  assert.equal(body.studios.hotspots.provenance.availability, 'gated');
  assert.deepEqual(body.studios.hotspots.clusters, []);
  assert.equal(body.studios.climate.provenance.availability, 'gated');
  assert.equal(body.studios.climate.profile, null);

  // BigQuery guardrails verified
  assert.equal(capturedQueries.length, 1);
  assert.equal(capturedQueries[0].useLegacySql, false);
  assert.equal(capturedQueries[0].parameterMode, 'NAMED');
  assert.equal(capturedQueries[0].maximumBytesBilled, BIGQUERY_MAX_BYTES_BILLED);

  // Zero Retreat/Cafda string or coordinate drift
  const serialized = JSON.stringify(body);
  for (const forbidden of RETREAT_FORBIDDEN_STRINGS) {
    assert(
      !serialized.includes(forbidden),
      `Non-Retreat Sea Point workspace payload leaked "${forbidden}"`,
    );
  }
});

test('GET /api/planning/workspace and POST /api/planning/workspace/report have zero Retreat drift for Bellville and Claremont', async () => {
  const { baseUrl } = await startTestServer({ commercialClearanceApproved: true });

  for (const suburb of ['Bellville', 'Claremont']) {
    const wsRes = await fetch(
      `${baseUrl}/api/planning/workspace?suburb=${encodeURIComponent(suburb)}`,
    );
    assert.equal(wsRes.status, 200);
    const wsText = await wsRes.text();
    for (const forbidden of RETREAT_FORBIDDEN_STRINGS) {
      assert(!wsText.includes(forbidden), `Workspace for ${suburb} leaked "${forbidden}"`);
    }

    const repRes = await fetch(`${baseUrl}/api/planning/workspace/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ suburb, reportType: 'suburb_resilience_audit' }),
    });
    assert.equal(repRes.status, 200);
    const repText = await repRes.text();
    assert(repText.includes(suburb), `Report should reference ${suburb}`);
    for (const forbidden of RETREAT_FORBIDDEN_STRINGS) {
      assert(!repText.includes(forbidden), `Report for ${suburb} leaked "${forbidden}"`);
    }
  }
});

test('GET /api/planning/workspace rejects Null Island [0, 0] and out-of-range coordinates with HTTP 400', async () => {
  const { baseUrl } = await startTestServer();

  const nullIsland = await fetch(`${baseUrl}/api/planning/workspace?suburb=Sea+Point&lng=0&lat=0`);
  assert.equal(nullIsland.status, 400);

  const outOfRange = await fetch(
    `${baseUrl}/api/planning/workspace?suburb=Sea+Point&lng=200&lat=-34`,
  );
  assert.equal(outOfRange.status, 400);
});

test('GET /api/planning/workspace?erfId= resolves live parcel from allowlisted CoCT upstream', async () => {
  const mockParcelFeature = {
    attributes: {
      OBJECTID: 4412,
      PRTY_NMBR: '12345',
      OFC_SBRB_NAME: 'Sea Point',
      ADR_NO: '42',
      STR_NAME: 'Main Road',
      ZONING: 'GB4',
      Shape__Area: 820,
    },
    geometry: {
      rings: [
        [
          [18.388, -33.916],
          [18.389, -33.916],
          [18.389, -33.917],
          [18.388, -33.917],
          [18.388, -33.916],
        ],
      ],
    },
  };

  let fetchedUrl = '';
  const { baseUrl } = await startTestServer({
    fetchImpl: async (input) => {
      fetchedUrl = String(input);
      return new Response(JSON.stringify({ features: [mockParcelFeature] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  const res = await fetch(`${baseUrl}/api/planning/workspace?suburb=Sea+Point&erfId=12345`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, any>;

  const parsedFetchedUrl = new URL(fetchedUrl);
  assert.equal(parsedFetchedUrl.protocol, 'https:', 'Must query CoCT cadastre over HTTPS');
  assert.equal(
    parsedFetchedUrl.hostname,
    'services6.arcgis.com',
    'Must query allowlisted CoCT cadastre host',
  );
  assert(body.activeParcel, 'Expected activeParcel to be populated');
  assert.equal(body.activeParcel.erfNumber, '12345');
  assert.equal(body.activeParcel.suburb, 'Sea Point');
  assert.equal(body.studios.screening.provenance.availability, 'derived');
  assert(body.studios.screening.assessment, 'Expected screening assessment for active parcel');
});

test('POST /api/planning/community validates geometry, strips POPIA PII, ignores spoofed tenantId, and rate-limits bursts', async () => {
  const { db, collections } = createMockFirestore();
  const { baseUrl } = await startTestServer({ db });

  // Null Island rejected
  const nullIslandRes = await fetch(`${baseUrl}/api/planning/community`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      suburb: 'Sea Point',
      category: 'public_lighting_concern',
      title: 'Broken pole',
      description: 'Light out at corner.',
      geometryType: 'Point',
      coordinates: [0, 0],
    }),
  });
  assert.equal(nullIslandRes.status, 400);

  // Valid submission with PII and spoofed tenantId
  const okRes = await fetch(`${baseUrl}/api/planning/community`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tenantId: 'tenant-evil',
      suburb: 'Sea Point',
      category: 'dangerous_pedestrian_crossing',
      title: 'Unsafe crossing near Main Rd',
      description: 'Call Jane at 082 555 1234 or jane@example.com, ID 8501015009087.',
      geometryType: 'Point',
      coordinates: [18.3892, -33.9165],
      authorName: 'Jane Doe',
      email: 'jane@example.com',
    }),
  });
  assert.equal(okRes.status, 201);
  const created = (await okRes.json()) as { submission: Record<string, any> };

  assert.equal(created.submission.tenantId, 'tenant-alpha');
  assert(!created.submission.description.includes('jane@example.com'));
  assert(!created.submission.description.includes('082 555 1234'));
  assert(!created.submission.description.includes('8501015009087'));
  assert(created.submission.description.includes('[redacted-email]'));
  assert(created.submission.description.includes('[redacted-phone]'));
  assert(created.submission.description.includes('[redacted-id]'));

  const stored = collections.get(PLANNING_COMMUNITY_COLLECTION)?.get(created.submission.id);
  assert(stored, 'Submission must be persisted in Firestore');
  assert.equal(stored.tenantId, 'tenant-alpha');
  assert.equal(stored.authorName, undefined);
  assert.equal(stored.email, undefined);

  // Rate limit: 9 more succeed (total 10), 11th returns 429
  for (let i = 0; i < 9; i += 1) {
    const r = await fetch(`${baseUrl}/api/planning/community`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        suburb: 'Sea Point',
        category: 'public_lighting_concern',
        title: `Pin ${i}`,
        description: 'Lighting concern.',
        geometryType: 'Point',
        coordinates: [18.3892, -33.9165],
      }),
    });
    assert.equal(r.status, 201);
  }
  const rateLimited = await fetch(`${baseUrl}/api/planning/community`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      suburb: 'Sea Point',
      category: 'public_lighting_concern',
      title: 'Burst pin',
      description: 'Should be rate limited.',
      geometryType: 'Point',
      coordinates: [18.3892, -33.9165],
    }),
  });
  assert.equal(rateLimited.status, 429);
});

test('POST /api/planning/community/:id/upvote enforces tenant isolation and increments atomically', async () => {
  const { db } = createMockFirestore({
    [PLANNING_COMMUNITY_COLLECTION]: {
      'pin-own': { tenantId: 'tenant-alpha', upvotes: 4 },
      'pin-other': { tenantId: 'tenant-beta', upvotes: 9 },
    },
  });
  const { baseUrl } = await startTestServer({ db });

  const ownRes = await fetch(`${baseUrl}/api/planning/community/pin-own/upvote`, {
    method: 'POST',
  });
  assert.equal(ownRes.status, 200);
  const ownBody = (await ownRes.json()) as { upvotes: number };
  assert.equal(ownBody.upvotes, 5);

  const otherRes = await fetch(`${baseUrl}/api/planning/community/pin-other/upvote`, {
    method: 'POST',
  });
  assert.equal(otherRes.status, 404);
});

test('PATCH /api/planning/change-observations/:id enforces tenant isolation and persists verification', async () => {
  const { db, collections } = createMockFirestore({
    [PLANNING_CHANGE_COLLECTION]: {
      'obs-own': {
        tenantId: 'tenant-alpha',
        suburb: 'Sea Point',
        coordinates: [18.389, -33.916],
        baselineDate: '2024-01-01',
        observationDate: '2026-01-01',
        changeCategory: 'new_structure',
        confidence: 0.88,
        areaChangeM2: 140,
        verificationStatus: 'unverified',
        evidenceId: 'ev-1',
      },
      'obs-other': {
        tenantId: 'tenant-beta',
        suburb: 'Sea Point',
        verificationStatus: 'unverified',
      },
    },
  });
  const { baseUrl } = await startTestServer({ db });

  const invalidStatus = await fetch(`${baseUrl}/api/planning/change-observations/obs-own`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ verificationStatus: 'bogus_status' }),
  });
  assert.equal(invalidStatus.status, 400);

  const otherTenant = await fetch(`${baseUrl}/api/planning/change-observations/obs-other`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ verificationStatus: 'confirmed_by_planner' }),
  });
  assert.equal(otherTenant.status, 404);

  const okRes = await fetch(`${baseUrl}/api/planning/change-observations/obs-own`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      verificationStatus: 'confirmed_by_planner',
      notes: 'Confirmed during site inspection, contact admin@capewise.test',
    }),
  });
  assert.equal(okRes.status, 200);
  const body = (await okRes.json()) as { observation: Record<string, any> };
  assert.equal(body.observation.verificationStatus, 'confirmed_by_planner');
  assert.equal(body.observation.verifiedBy, 'uid-alpha');
  assert.equal(body.observation.verifiedAt, FIXED_DATE.toISOString());
  assert(!String(body.observation.notes).includes('admin@capewise.test'));

  const stored = collections.get(PLANNING_CHANGE_COLLECTION)?.get('obs-own');
  assert.equal(stored?.verificationStatus, 'confirmed_by_planner');
});

test('stripPopiaPii runs in linear time on adversarial inputs without ReDoS', () => {
  const adversarialPayloads = [
    '%'.repeat(80_000),
    `${'%'.repeat(80_000)}@`,
    `a@${'.'.repeat(80_000)}`,
    '@'.repeat(80_000),
  ];
  for (const payload of adversarialPayloads) {
    const start = performance.now();
    const result = stripPopiaPii(payload);
    const elapsedMs = performance.now() - start;
    assert.equal(result.length, payload.length);
    assert(
      elapsedMs < 250,
      `Expected linear-time stripPopiaPii (<250ms), took ${elapsedMs.toFixed(1)}ms`,
    );
  }

  assert.equal(
    stripPopiaPii('Contact user+tag@sub.capetown.gov.za. or 082 555 1234, ID 8501015009087.'),
    'Contact [redacted-email]. or [redacted-phone], ID [redacted-id].',
  );
});

const SAMPLE_PARCEL_FEATURE = {
  attributes: {
    OBJECTID: 4412,
    PRTY_NMBR: '12345',
    OFC_SBRB_NAME: 'Sea Point',
    ADR_NO: '42',
    STR_NAME: 'Main Road',
    ZONING: 'GB4',
    Shape__Area: 820,
  },
  geometry: {
    rings: [
      [
        [18.388, -33.916],
        [18.389, -33.916],
        [18.389, -33.917],
        [18.388, -33.917],
        [18.388, -33.916],
      ],
    ],
  },
};

test('GET /api/planning/workspace caches BigQuery and ArcGIS lookups within TTL and expires after TTL', async () => {
  let currentMs = FIXED_DATE.getTime();
  let arcgisCalls = 0;

  const { baseUrl, capturedQueries } = await startTestServer({
    now: () => new Date(currentMs),
    fetchImpl: async () => {
      arcgisCalls += 1;
      return new Response(JSON.stringify({ features: [SAMPLE_PARCEL_FEATURE] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  const url = `${baseUrl}/api/planning/workspace?suburb=Sea+Point&erfId=12345&lng=18.3885&lat=-33.9165`;
  const firstRes = await fetch(url);
  assert.equal(firstRes.status, 200);
  const firstBody = (await firstRes.json()) as PlanningWorkspaceResponse;

  const secondRes = await fetch(url);
  assert.equal(secondRes.status, 200);
  const secondBody = (await secondRes.json()) as PlanningWorkspaceResponse;

  assert.equal(capturedQueries.length, 1, 'Second sequential call within TTL must reuse cached BigQuery result');
  assert.equal(arcgisCalls, 1, 'Second sequential call within TTL must reuse cached ArcGIS parcel');
  assert.deepEqual(secondBody.activeParcel, firstBody.activeParcel, 'Cached ArcGIS parcel must match');
  assert.deepEqual(secondBody.suburbStats, firstBody.suburbStats, 'Suburb stats must match');
  assert.deepEqual(secondBody.center, firstBody.center, 'Resolved center must match');
  assert.deepEqual(secondBody.studios.observatory, firstBody.studios.observatory, 'Cached observatory metrics must match');
  assert.deepEqual(secondBody.studios.infrastructure, firstBody.studios.infrastructure, 'Infrastructure scenario must match');
  assert.deepEqual(secondBody.studios.accessibility, firstBody.studios.accessibility, 'Accessibility profile must match');
  assert.deepEqual(
    secondBody.studios.screening.assessment?.ruleEvaluations,
    firstBody.studios.screening.assessment?.ruleEvaluations,
    'Screening rule evaluations must match',
  );

  // Advance clock past TTL and verify both upstream services are re-queried
  currentMs += BIGQUERY_SPATIAL_CACHE_TTL_MS + 1;
  const thirdRes = await fetch(url);
  assert.equal(thirdRes.status, 200);
  assert.equal(capturedQueries.length, 2, 'Expired BigQuery cache entry must refresh');
  assert.equal(arcgisCalls, 2, 'Expired ArcGIS cache entry must refresh');
});

test('GET /api/planning/workspace coalesces 10 concurrent identical requests into 1 BigQuery scan and 1 ArcGIS fetch', async () => {
  let arcgisCalls = 0;

  const { baseUrl, capturedQueries } = await startTestServer({
    bqQueryImpl: async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return [[{ feature_count: 312, amenity_count: 41 }]];
    },
    fetchImpl: async () => {
      arcgisCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 25));
      return new Response(JSON.stringify({ features: [SAMPLE_PARCEL_FEATURE] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  const url = `${baseUrl}/api/planning/workspace?suburb=Sea+Point&erfId=12345&lng=18.3885&lat=-33.9165`;
  const responses = await Promise.all(
    Array.from({ length: 10 }, () =>
      fetch(url).then((r) => r.json() as Promise<PlanningWorkspaceResponse>),
    ),
  );

  assert.equal(capturedQueries.length, 1, '10 concurrent requests must coalesce into 1 BigQuery scan');
  assert.equal(arcgisCalls, 1, '10 concurrent requests must coalesce into 1 ArcGIS fetch');

  for (const body of responses) {
    assert.equal(body.success, true);
    assert.equal(body.activeParcel?.erfNumber, '12345');
    const osmMetric = body.studios.observatory.metrics.find(
      (m) => m.indicatorKey === 'osm_mapped_features',
    );
    assert.equal(osmMetric?.currentValue, 312);
  }
});

test('GET /api/planning/workspace passes jobTimeoutMs, handles timeout errors, and never caches transient BigQuery or ArcGIS failures', async () => {
  let bqAttempt = 0;
  let arcgisAttempt = 0;

  const { baseUrl, capturedQueries } = await startTestServer({
    bqQueryImpl: async () => {
      bqAttempt += 1;
      if (bqAttempt === 1) {
        const timeoutErr = new Error('Job execution timed out after 8000 ms');
        timeoutErr.name = 'TimeoutError';
        throw timeoutErr;
      }
      return [[{ feature_count: 222, amenity_count: 19 }]];
    },
    fetchImpl: async () => {
      arcgisAttempt += 1;
      if (arcgisAttempt === 1) {
        return new Response('Upstream error', { status: 503 });
      }
      return new Response(JSON.stringify({ features: [SAMPLE_PARCEL_FEATURE] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  const url = `${baseUrl}/api/planning/workspace?suburb=Sea+Point&erfId=12345&lng=18.3885&lat=-33.9165`;

  // First call fails on both BigQuery (timeout) and ArcGIS (503)
  const firstRes = await fetch(url);
  assert.equal(firstRes.status, 200);
  const firstBody = (await firstRes.json()) as PlanningWorkspaceResponse;
  assert.equal(capturedQueries.length, 1);
  assert.equal(capturedQueries[0].jobTimeoutMs, BIGQUERY_JOB_TIMEOUT_MS);
  assert.equal(firstBody.activeParcel, null);
  assert.equal(firstBody.studios.screening.provenance.availability, 'unavailable');
  assert.equal(
    firstBody.studios.observatory.metrics.some(
      (m) => m.indicatorKey === 'osm_mapped_features',
    ),
    false,
    'BigQuery timeout must return available: false and omit OSM metric',
  );

  // Second call retries both upstream services because transient failures were not cached
  const secondRes = await fetch(url);
  assert.equal(secondRes.status, 200);
  const secondBody = (await secondRes.json()) as PlanningWorkspaceResponse;
  assert.equal(capturedQueries.length, 2, 'Transient BigQuery failure must not be cached');
  assert.equal(arcgisAttempt, 2, 'Transient ArcGIS failure must not be cached');
  assert.equal(secondBody.activeParcel?.erfNumber, '12345');
  const osmMetric = secondBody.studios.observatory.metrics.find(
    (m) => m.indicatorKey === 'osm_mapped_features',
  );
  assert.equal(osmMetric?.currentValue, 222);
});

test('GET /api/planning/workspace enforces bounded LRU eviction on BigQuery spatial cache', async () => {
  const { baseUrl, capturedQueries } = await startTestServer();

  // Fill cache beyond BIGQUERY_SPATIAL_CACHE_MAX_ENTRIES with distinct coordinates
  const totalUnique = BIGQUERY_SPATIAL_CACHE_MAX_ENTRIES + 5;
  for (let i = 0; i < totalUnique; i += 1) {
    const lng = (18.3 + i * 0.001).toFixed(5);
    const res = await fetch(
      `${baseUrl}/api/planning/workspace?suburb=Sea+Point&lng=${lng}&lat=-33.91650`,
    );
    assert.equal(res.status, 200);
  }
  assert.equal(capturedQueries.length, totalUnique);

  // The oldest coordinate (i = 0) must have been evicted -> triggers a fresh BigQuery call
  const evictedRes = await fetch(
    `${baseUrl}/api/planning/workspace?suburb=Sea+Point&lng=18.30000&lat=-33.91650`,
  );
  assert.equal(evictedRes.status, 200);
  assert.equal(capturedQueries.length, totalUnique + 1, 'Oldest entry must be evicted when cache exceeds maxEntries');

  // The most recent coordinate (i = totalUnique - 1) must still be cached -> zero new BigQuery calls
  const newestLng = (18.3 + (totalUnique - 1) * 0.001).toFixed(5);
  const cachedRes = await fetch(
    `${baseUrl}/api/planning/workspace?suburb=Sea+Point&lng=${newestLng}&lat=-33.91650`,
  );
  assert.equal(cachedRes.status, 200);
  assert.equal(capturedQueries.length, totalUnique + 1, 'Most recent entry must remain cached');
});

test('GET /api/planning/workspace starts Stage 2 in parallel with Stage 1 when suburb and lng/lat are supplied, and falls back sequentially for erfId-only lookups', async () => {
  // Part A: explicit suburb + lng/lat -> Stage 2 starts BEFORE Stage 1 resolves
  let resolveStage1!: () => void;
  const stage1Gate = new Promise<void>((resolve) => {
    resolveStage1 = resolve;
  });
  let bqStartedBeforeStage1Finished = false;
  let firestoreStartedBeforeStage1Finished = false;
  let stage1Finished = false;

  const baseDb = createMockFirestore().db;
  const trackingDb = {
    collection(name: string) {
      if (!stage1Finished) {
        firestoreStartedBeforeStage1Finished = true;
      }
      return baseDb.collection(name);
    },
  } as unknown as Firestore;

  const parallelServer = await startTestServer({
    db: trackingDb,
    getSuburbList: async () => {
      await stage1Gate;
      stage1Finished = true;
      return MOCK_SUBURBS;
    },
    fetchImpl: async () => {
      await stage1Gate;
      return new Response(JSON.stringify({ features: [SAMPLE_PARCEL_FEATURE] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    bqQueryImpl: async () => {
      if (!stage1Finished) {
        bqStartedBeforeStage1Finished = true;
      }
      return [[{ feature_count: 99, amenity_count: 10 }]];
    },
  });

  const parallelReq = fetch(
    `${parallelServer.baseUrl}/api/planning/workspace?suburb=Sea+Point&erfId=12345&lng=18.3885&lat=-33.9165`,
  );

  // Allow microtasks to kick off Stage 1 and Stage 2 while Stage 1 is still blocked
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(bqStartedBeforeStage1Finished, true, 'BigQuery must start in parallel with Stage 1 when lng/lat are explicit');
  assert.equal(firestoreStartedBeforeStage1Finished, true, 'Firestore reads must start in parallel with Stage 1 when suburb is explicit');

  resolveStage1();
  const parallelRes = await parallelReq;
  assert.equal(parallelRes.status, 200);

  // Close first server and reset caches before Part B
  resetPlanningWorkspaceCachesForTest();
  if (server) {
    const s = server;
    server = undefined;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }

  // Part B: erfId-only (no suburb, no lng/lat) -> Stage 2 waits for Stage 1 parcel centroid/suburb
  let parcelResolved = false;
  let bqWaitedForParcel = false;
  const sequentialServer = await startTestServer({
    fetchImpl: async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      parcelResolved = true;
      return new Response(JSON.stringify({ features: [SAMPLE_PARCEL_FEATURE] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    bqQueryImpl: async () => {
      bqWaitedForParcel = parcelResolved;
      return [[{ feature_count: 77, amenity_count: 8 }]];
    },
  });

  const seqRes = await fetch(`${sequentialServer.baseUrl}/api/planning/workspace?erfId=12345`);
  assert.equal(seqRes.status, 200);
  const seqBody = (await seqRes.json()) as PlanningWorkspaceResponse;
  assert.equal(bqWaitedForParcel, true, 'erfId-only lookup must wait for Stage 1 parcel centroid before querying BigQuery');
  assert.equal(seqBody.suburb, 'Sea Point');
});

test('GET /api/planning/workspace keeps tenant-scoped Firestore reads uncached and isolated across tenants while sharing spatial caches', async () => {
  const { db } = createMockFirestore({
    [PLANNING_COMMUNITY_COLLECTION]: {
      'pin-alpha': {
        tenantId: 'tenant-alpha',
        suburb: 'Sea Point',
        category: 'public_lighting_concern',
        title: 'Alpha only pin',
        description: 'Visible only to tenant-alpha.',
        geometryType: 'Point',
        coordinates: [18.389, -33.916],
        moderationState: 'approved',
        upvotes: 1,
        anonymisedAuthorTag: 'Resident #101',
        createdAt: '2026-12-26T10:00:00.000Z',
      },
      'pin-beta': {
        tenantId: 'tenant-beta',
        suburb: 'Sea Point',
        category: 'public_lighting_concern',
        title: 'Beta only pin',
        description: 'Visible only to tenant-beta.',
        geometryType: 'Point',
        coordinates: [18.389, -33.916],
        moderationState: 'approved',
        upvotes: 2,
        anonymisedAuthorTag: 'Resident #202',
        createdAt: '2026-12-26T11:00:00.000Z',
      },
    },
  });

  let bqCalls = 0;
  let arcgisCalls = 0;

  const alphaServer = await startTestServer({
    db,
    auth: {
      decodedToken: { uid: 'uid-alpha', tenantId: 'tenant-alpha' },
      identity: {
        uid: 'uid-alpha',
        tenantId: 'tenant-alpha',
        isSuperAdmin: false,
        roles: ['planner'],
        workspaceRole: 'admin',
      },
    } as unknown as Partial<AuthedRequest['auth']>,
    bqQueryImpl: async () => {
      bqCalls += 1;
      return [[{ feature_count: 180, amenity_count: 25 }]];
    },
    fetchImpl: async () => {
      arcgisCalls += 1;
      return new Response(JSON.stringify({ features: [SAMPLE_PARCEL_FEATURE] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  const alphaRes = await fetch(
    `${alphaServer.baseUrl}/api/planning/workspace?suburb=Sea+Point&erfId=12345&lng=18.3885&lat=-33.9165`,
  );
  assert.equal(alphaRes.status, 200);
  const alphaBody = (await alphaRes.json()) as PlanningWorkspaceResponse;
  assert.deepEqual(
    alphaBody.studios.community.submissions.map((s) => s.id),
    ['pin-alpha'],
  );

  // Close alpha server without clearing caches, then query as tenant-beta
  if (server) {
    const s = server;
    server = undefined;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }

  const betaServer = await startTestServer({
    db,
    auth: {
      decodedToken: { uid: 'uid-beta', tenantId: 'tenant-beta' },
      identity: {
        uid: 'uid-beta',
        tenantId: 'tenant-beta',
        isSuperAdmin: false,
        roles: ['planner'],
        workspaceRole: 'admin',
      },
    } as unknown as Partial<AuthedRequest['auth']>,
    bqQueryImpl: async () => {
      bqCalls += 1;
      return [[{ feature_count: 180, amenity_count: 25 }]];
    },
    fetchImpl: async () => {
      arcgisCalls += 1;
      return new Response(JSON.stringify({ features: [SAMPLE_PARCEL_FEATURE] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  const betaRes = await fetch(
    `${betaServer.baseUrl}/api/planning/workspace?suburb=Sea+Point&erfId=12345&lng=18.3885&lat=-33.9165`,
  );
  assert.equal(betaRes.status, 200);
  const betaBody = (await betaRes.json()) as PlanningWorkspaceResponse;
  assert.deepEqual(
    betaBody.studios.community.submissions.map((s) => s.id),
    ['pin-beta'],
    'Tenant-scoped Firestore reads must never leak across tenants',
  );
  assert.equal(bqCalls, 1, 'Public BigQuery spatial summary should be reused from cache');
  assert.equal(arcgisCalls, 1, 'Public ArcGIS parcel should be reused from cache');
});

