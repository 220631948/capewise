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
  PLANNING_AGENT_ACTIVITY_COLLECTION,
  createPlanningWorkspaceGetHandler,
  createPlanningCommunityPostHandler,
  createPlanningCommunityUpvoteHandler,
  createPlanningChangeVerificationPatchHandler,
  createPlanningReportPostHandler,
  resetCommunityRateBucketsForTest,
  stripPopiaPii,
  type PlanningBigQueryClientLike,
  type PlanningBigQueryQueryOptions,
} from './planningWorkspaceRoutes.ts';
import type { SuburbListItem } from '../../types/suburb.ts';
import { AccessibilityScorecardService, type AccessibilityScorecardRunner } from '../../services/urban/AccessibilityScorecardService.ts';
import { CachedAccessibilityScorecardService } from '../../services/urban/CachedAccessibilityScorecardService.ts';
import { LocalAmenityCatalog } from '../../services/urban/LocalAmenityCatalog.ts';
import type {
  AccessibilityAmenity,
  AccessibilityNetworkProvider,
  NetworkContourSet,
} from '../../types/accessibilityScorecard.ts';
import {
  PlanningAgentRuntime,
  MAX_ACTIVITY_LOG_PER_TENANT,
  MAX_ACTIVITY_LOG_TENANTS,
} from '../../services/planning/PlanningAgentRuntime.ts';
import { REGISTERED_TOOL_NAMES } from '../../agent-core/tools/toolNames.ts';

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
  fetchImpl?: typeof fetch;
  bqRows?: Array<{ feature_count?: number; amenity_count?: number }>;
  accessibilityScorecardService?: AccessibilityScorecardRunner;
}

async function startTestServer(opts: StartServerOptions = {}) {
  const capturedQueries: PlanningBigQueryQueryOptions[] = [];
  let cachedBq: PlanningBigQueryClientLike | null = null;

  const mockBqClient: PlanningBigQueryClientLike = {
    async query(queryOpts: PlanningBigQueryQueryOptions) {
      capturedQueries.push(queryOpts);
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
    getSuburbList: async () => opts.suburbs ?? MOCK_SUBURBS,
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
    accessibilityScorecardService: opts.accessibilityScorecardService,
    increment: (n: number) => ({ __inc: n }),
    now: () => FIXED_DATE,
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
  PlanningAgentRuntime.clearActivityLogForTest();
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

test('GET /api/planning/workspace returns routed-network bands and real categoryCoverage when Valhalla is available', async () => {
  const makePolygon = (lng: number, lat: number, d: number, minutes: number): GeoJSON.Feature<GeoJSON.Polygon> => ({
    type: 'Feature',
    properties: { minutes },
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [lng - d, lat - d],
        [lng + d, lat - d],
        [lng + d, lat + d],
        [lng - d, lat + d],
        [lng - d, lat - d],
      ]],
    },
  });

  const provider: AccessibilityNetworkProvider = {
    async getContours({ origin }) {
      const [lng, lat] = origin;
      const contours: NetworkContourSet = {
        minutes5: makePolygon(lng, lat, 0.002, 5),
        minutes10: makePolygon(lng, lat, 0.004, 10),
        minutes15: makePolygon(lng, lat, 0.006, 15),
        networkVersion: 'valhalla-osm-wc-2026-q4',
      };
      return { status: 'available', contours };
    },
  };

  const amenities: AccessibilityAmenity[] = [
    {
      id: 'school-1',
      category: 'schools',
      geometry: { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [18.3895, -33.9165] } },
    },
    {
      id: 'grocery-1',
      category: 'groceryRetail',
      geometry: { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [18.3892, -33.9162] } },
    },
    {
      id: 'bus-1',
      category: 'mycitiBusStops',
      geometry: { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [18.3891, -33.9161] } },
    },
  ];

  const scorecardService = new AccessibilityScorecardService({
    networkProvider: provider,
    amenityCatalog: new LocalAmenityCatalog({
      snapshot: {
        version: 'test-catalog',
        refreshedAt: FIXED_DATE.toISOString(),
        sourceAttribution: 'Test',
        amenities,
      },
    }),
  });

  const { baseUrl } = await startTestServer({
    accessibilityScorecardService: scorecardService,
  });

  const res = await fetch(`${baseUrl}/api/planning/workspace?suburb=Sea+Point&lng=18.389&lat=-33.916`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, any>;

  const acc = body.studios.accessibility;
  assert.equal(acc.provenance.availability, 'live');
  assert.equal(acc.provenance.version, 'valhalla-osm-wc-2026-q4');
  assert.ok(acc.profile, 'Expected live routed accessibility profile');
  assert.equal(acc.profile.status, 'available');
  assert.equal(acc.profile.networkDatasetVersion, 'valhalla-osm-wc-2026-q4');
  assert.equal(acc.profile.isochroneBands.length, 3);
  for (const band of acc.profile.isochroneBands) {
    assert.equal(band.geometryKind, 'routed-network');
  }
  const band15 = acc.profile.isochroneBands.find((b: { timeMinutes: number }) => b.timeMinutes === 15);
  assert.equal(band15.categoryCoverage.school, 1);
  assert.equal(band15.categoryCoverage.food_grocery, 1);
  assert.equal(band15.categoryCoverage.public_transport_stop, 1);
});

test('GET /api/planning/workspace returns explicit unavailable state with no synthetic rings when routing is unavailable', async () => {
  const { baseUrl } = await startTestServer();
  const res = await fetch(`${baseUrl}/api/planning/workspace?suburb=Sea+Point&lng=18.389&lat=-33.916`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, any>;

  const acc = body.studios.accessibility;
  assert.equal(acc.profile, null);
  assert.equal(acc.provenance.availability, 'unavailable');
  assert.ok(typeof acc.provenance.note === 'string' && acc.provenance.note.length > 0);
});

test('GET /api/planning/workspace uses injected cached accessibility facade and returns routed contours without synthetic squares', async () => {
  let providerCalls = 0;
  const makeOctagon = (center: [number, number], r: number, minutes: number): GeoJSON.Feature<GeoJSON.Polygon> => {
    const ring: [number, number][] = [];
    for (let i = 0; i <= 8; i++) {
      const angle = (i * 2 * Math.PI) / 8;
      ring.push([center[0] + r * Math.cos(angle), center[1] + r * Math.sin(angle)]);
    }
    return {
      type: 'Feature',
      properties: { minutes, geometryKind: 'routed-network' },
      geometry: { type: 'Polygon', coordinates: [ring] },
    };
  };

  const provider: AccessibilityNetworkProvider = {
    async getContours(request) {
      providerCalls += 1;
      return {
        status: 'available',
        contours: {
          minutes5: makeOctagon(request.origin, 0.003, 5),
          minutes10: makeOctagon(request.origin, 0.006, 10),
          minutes15: makeOctagon(request.origin, 0.009, 15),
          networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
        },
      };
    },
  };

  const facade = new CachedAccessibilityScorecardService(
    new AccessibilityScorecardService({
      networkProvider: provider,
      networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
    }),
  );

  const { baseUrl } = await startTestServer({
    commercialClearanceApproved: false,
    accessibilityScorecardService: facade,
  });

  const res1 = await fetch(`${baseUrl}/api/planning/workspace?suburb=Sea+Point`);
  assert.equal(res1.status, 200);
  const body1 = (await res1.json()) as Record<string, any>;

  assert.equal(body1.studios.accessibility.provenance.availability, 'live');
  assert.equal(body1.studios.accessibility.provenance.version, 'OSM_WESTERN_CAPE_2026_Q4');
  assert.ok(body1.studios.accessibility.profile);
  assert.equal(body1.studios.accessibility.profile.status, 'available');
  assert.equal(body1.studios.accessibility.profile.networkDatasetVersion, 'OSM_WESTERN_CAPE_2026_Q4');
  assert.equal(body1.studios.accessibility.profile.isochroneBands.length, 3);
  for (const band of body1.studios.accessibility.profile.isochroneBands) {
    assert.equal(band.geometryKind, 'routed-network');
    assert.equal(band.polygon[0].length, 9, 'Routed contour polygon must be preserved verbatim (not a 5-point square)');
  }

  // Second request for the same suburb reuses cached scorecard without another Valhalla call
  const res2 = await fetch(`${baseUrl}/api/planning/workspace?suburb=Sea+Point`);
  assert.equal(res2.status, 200);
  assert.equal(providerCalls, 1, 'Repeated workspace request for same suburb must hit cached accessibility facade');
});

test('GET /api/planning/workspace isolates agentActivities by verified tenantId and omits raw tenantId from messages', async () => {
  const alphaCtx = {
    tenantId: 'tenant-alpha',
    userRole: 'tenant_admin' as const,
    userId: 'uid-alpha',
  };
  const betaCtx = {
    tenantId: 'tenant-beta',
    userRole: 'tenant_admin' as const,
    userId: 'uid-beta',
  };

  const alphaRes = await PlanningAgentRuntime.executeTool(
    'synthesize_planning_explanation',
    { evidenceItems: [], subject: 'Alpha Sea Point Parcel' },
    alphaCtx,
  );
  assert.equal(alphaRes.success, true);

  const betaRes = await PlanningAgentRuntime.executeTool(
    'calculate_spatial_buffer',
    { coordinates: [18.389, -33.916], radiusMeters: 300 },
    betaCtx,
  );
  assert.equal(betaRes.success, true);

  // Authenticated as tenant-alpha (even when attempting tenantId query spoofing)
  const { baseUrl: alphaUrl } = await startTestServer();
  const alphaWorkspaceRes = await fetch(
    `${alphaUrl}/api/planning/workspace?suburb=Sea+Point&tenantId=tenant-beta`,
  );
  assert.equal(alphaWorkspaceRes.status, 200);
  const alphaBody = (await alphaWorkspaceRes.json()) as {
    agentActivities: Array<{ toolInvoked: string; status: string; message: string; inputParamsSummary: string }>;
  };

  assert.equal(alphaBody.agentActivities.length, 1);
  assert.equal(alphaBody.agentActivities[0].toolInvoked, 'synthesize_planning_explanation');
  assert.equal(alphaBody.agentActivities[0].status, 'success');
  assert(!alphaBody.agentActivities[0].message.includes('tenant-alpha'));
  assert(!alphaBody.agentActivities[0].message.includes('tenant-beta'));
  assert(!JSON.stringify(alphaBody.agentActivities).includes('calculate_spatial_buffer'));

  // Close alpha server and start one authenticated as tenant-beta
  if (server) {
    const s = server;
    server = undefined;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }

  const { baseUrl: betaUrl } = await startTestServer({
    auth: {
      token: 'test-token-beta',
      decodedToken: { uid: 'uid-beta', tenantId: 'tenant-beta' },
      identity: {
        uid: 'uid-beta',
        tenantId: 'tenant-beta',
        isSuperAdmin: false,
        roles: ['planner'],
        workspaceRole: 'admin',
      },
    } as unknown as AuthedRequest['auth'],
  });
  const betaWorkspaceRes = await fetch(
    `${betaUrl}/api/planning/workspace?suburb=Sea+Point&tenantId=tenant-alpha`,
  );
  assert.equal(betaWorkspaceRes.status, 200);
  const betaBody = (await betaWorkspaceRes.json()) as {
    agentActivities: Array<{ toolInvoked: string; status: string; message: string; inputParamsSummary: string }>;
  };

  assert.equal(betaBody.agentActivities.length, 1);
  assert.equal(betaBody.agentActivities[0].toolInvoked, 'calculate_spatial_buffer');
  assert.equal(betaBody.agentActivities[0].status, 'success');
  assert(!betaBody.agentActivities[0].message.includes('tenant-alpha'));
  assert(!betaBody.agentActivities[0].message.includes('tenant-beta'));
  assert(!JSON.stringify(betaBody.agentActivities).includes('Alpha Sea Point Parcel'));
});

test('PlanningAgentRuntime isolates denied, unimplemented, and error activity logs per tenant and ignores blank tenantIds', async () => {
  const alphaCtx = {
    tenantId: 'tenant-alpha',
    userRole: 'standard_user' as const,
    userId: 'uid-alpha',
  };
  const betaCtx = {
    tenantId: 'tenant-beta',
    userRole: 'standard_user' as const,
    userId: 'uid-beta',
  };

  // Denied tool for tenant-alpha
  const denied = await PlanningAgentRuntime.executeTool('run_shell', { cmd: 'whoami' }, alphaCtx);
  assert.equal(denied.success, false);

  // Denied tool with blank tenantId must not be logged
  const deniedBlank = await PlanningAgentRuntime.executeTool(
    'run_shell',
    { cmd: 'id' },
    { tenantId: '   ', userRole: 'standard_user', userId: 'uid-anon' },
  );
  assert.equal(deniedBlank.success, false);

  // Runtime error (Null Island) and deferred unimplemented tool for tenant-beta
  const errored = await PlanningAgentRuntime.executeTool(
    'calculate_spatial_buffer',
    { coordinates: [0, 0], radiusMeters: 500 },
    betaCtx,
  );
  assert.equal(errored.success, false);

  const deferred = await PlanningAgentRuntime.executeTool('retrieve_parcel', {}, betaCtx);
  assert.equal(deferred.success, false);
  assert.equal(deferred.code, 'NOT_IMPLEMENTED');

  const alphaLog = PlanningAgentRuntime.getActivityLog('tenant-alpha');
  assert.equal(alphaLog.length, 1);
  assert.equal(alphaLog[0].toolInvoked, 'run_shell');
  assert.equal(alphaLog[0].status, 'rejected_policy');

  const betaLog = PlanningAgentRuntime.getActivityLog('tenant-beta');
  assert.equal(betaLog.length, 2);
  assert.equal(betaLog[0].toolInvoked, 'retrieve_parcel');
  assert.equal(betaLog[0].status, 'warning');
  assert.equal(betaLog[1].toolInvoked, 'calculate_spatial_buffer');
  assert.equal(betaLog[1].status, 'warning');

  // Blank or unknown tenant keys return an empty array
  assert.deepEqual(PlanningAgentRuntime.getActivityLog(''), []);
  assert.deepEqual(PlanningAgentRuntime.getActivityLog('   '), []);
  assert.deepEqual(PlanningAgentRuntime.getActivityLog('tenant-unknown'), []);

  // Returned array is a fresh shallow copy; mutating it does not mutate runtime state
  alphaLog.pop();
  assert.equal(PlanningAgentRuntime.getActivityLog('tenant-alpha').length, 1);
});

test('PlanningAgentRuntime enforces per-tenant ring buffer cap and LRU tenant eviction', async () => {
  const capTenant = 'tenant-cap';
  const totalCalls = MAX_ACTIVITY_LOG_PER_TENANT + 15;
  for (let i = 0; i < totalCalls; i += 1) {
    const res = await PlanningAgentRuntime.executeTool(
      'synthesize_planning_explanation',
      { evidenceItems: [], subject: `Parcel-${i}` },
      { tenantId: capTenant, userRole: 'standard_user', userId: 'uid-cap' },
    );
    assert.equal(res.success, true);
  }

  const cappedLog = PlanningAgentRuntime.getActivityLog(capTenant);
  assert.equal(cappedLog.length, MAX_ACTIVITY_LOG_PER_TENANT);
  assert(cappedLog[0].inputParamsSummary.includes(`Parcel-${totalCalls - 1}`));
  assert(
    cappedLog[cappedLog.length - 1].inputParamsSummary.includes(
      `Parcel-${totalCalls - MAX_ACTIVITY_LOG_PER_TENANT}`,
    ),
  );

  // Reset and verify LRU tenant eviction beyond MAX_ACTIVITY_LOG_TENANTS
  PlanningAgentRuntime.clearActivityLogForTest();
  for (let i = 0; i < MAX_ACTIVITY_LOG_TENANTS; i += 1) {
    const res = await PlanningAgentRuntime.executeTool(
      'synthesize_planning_explanation',
      { evidenceItems: [], subject: `T-${i}` },
      { tenantId: `tenant-${i}`, userRole: 'standard_user', userId: `uid-${i}` },
    );
    assert.equal(res.success, true);
  }

  // Touch tenant-0 so tenant-1 becomes the least-recently-used key
  const refreshed = await PlanningAgentRuntime.executeTool(
    'synthesize_planning_explanation',
    { evidenceItems: [], subject: 'T-0-refresh' },
    { tenantId: 'tenant-0', userRole: 'standard_user', userId: 'uid-0' },
  );
  assert.equal(refreshed.success, true);

  // Adding one more distinct tenant must evict tenant-1 (LRU), preserving tenant-0 and the new tenant
  const overflow = await PlanningAgentRuntime.executeTool(
    'synthesize_planning_explanation',
    { evidenceItems: [], subject: 'T-overflow' },
    {
      tenantId: `tenant-${MAX_ACTIVITY_LOG_TENANTS}`,
      userRole: 'standard_user',
      userId: `uid-${MAX_ACTIVITY_LOG_TENANTS}`,
    },
  );
  assert.equal(overflow.success, true);

  assert.equal(PlanningAgentRuntime.getActivityLog('tenant-1').length, 0);
  assert.equal(PlanningAgentRuntime.getActivityLog('tenant-0').length, 2);
  assert.equal(PlanningAgentRuntime.getActivityLog(`tenant-${MAX_ACTIVITY_LOG_TENANTS}`).length, 1);
});

test('GET /api/planning/workspace loads durable tenant-scoped agentActivities from Firestore across restarts and exposes all 31 REGISTERED_TOOL_NAMES', async () => {
  // Simulate a server restart where in-memory runtime logs are completely empty
  PlanningAgentRuntime.clearActivityLogForTest();

  const { db } = createMockFirestore({
    [PLANNING_AGENT_ACTIVITY_COLLECTION]: {
      'stream-run-alpha-1': {
        id: 'stream-run-alpha-1',
        tenantId: 'tenant-alpha',
        timestamp: '2027-01-01T09:00:00.000Z',
        action: 'Completed planning agent stream',
        toolInvoked: 'spatial_buffer, flood_risk',
        inputParamsSummary: '[Erf 4512 · Claremont] Due diligence',
        status: 'success',
        message: 'Completed 2 step(s) for Claremont',
      },
      'stream-run-alpha-2': {
        id: 'stream-run-alpha-2',
        tenantId: 'tenant-alpha',
        timestamp: '2027-01-01T10:30:00.000Z',
        action: 'Completed planning agent stream',
        toolInvoked: 'coct_development_charges',
        inputParamsSummary: 'Estimate CoCT development charges',
        status: 'success',
        message: 'Completed 1 step(s) for Sea Point',
      },
      'stream-run-beta-1': {
        id: 'stream-run-beta-1',
        tenantId: 'tenant-beta',
        timestamp: '2027-01-01T11:00:00.000Z',
        action: 'Completed planning agent stream',
        toolInvoked: 'heritage_lookup',
        inputParamsSummary: 'Beta secret parcel',
        status: 'success',
        message: 'Completed 1 step(s) for Bellville',
      },
    },
  });

  const { baseUrl } = await startTestServer({ db });
  const res = await fetch(`${baseUrl}/api/planning/workspace?suburb=Sea+Point&tenantId=tenant-beta`);
  assert.equal(res.status, 200);

  const body = (await res.json()) as {
    agentActivities: Array<{ id: string; toolInvoked: string; timestamp: string }>;
    agentToolCapabilities: { implemented: string[]; deferred: string[] };
  };

  // Only tenant-alpha's persisted Firestore entries returned, sorted newest-first
  assert.equal(body.agentActivities.length, 2);
  assert.equal(body.agentActivities[0].id, 'stream-run-alpha-2');
  assert.equal(body.agentActivities[1].id, 'stream-run-alpha-1');
  assert(!JSON.stringify(body.agentActivities).includes('tenant-beta'));
  assert(!JSON.stringify(body.agentActivities).includes('Beta secret parcel'));

  // All 31 REGISTERED_TOOL_NAMES exposed with zero deferred tools
  assert.equal(body.agentToolCapabilities.implemented.length, REGISTERED_TOOL_NAMES.size);
  assert.equal(body.agentToolCapabilities.deferred.length, 0);
  for (const toolName of REGISTERED_TOOL_NAMES) {
    assert.ok(
      body.agentToolCapabilities.implemented.includes(toolName),
      `Expected ${toolName} in workspace agentToolCapabilities.implemented`,
    );
  }
});
