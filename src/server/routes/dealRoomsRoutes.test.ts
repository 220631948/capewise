/**
 * ============================================================
 * FILE: src/server/routes/dealRoomsRoutes.test.ts
 * PURPOSE:
 *   Unit and HTTP-contract tests for tokenized branded client deal rooms:
 *   HMAC token signing/verification, fail-closed expiry & revocation,
 *   strict tenant isolation, branding hydration, EPSG:4326 coordinate
 *   invariants, scoped Q&A sanitization, and privacy-safe telemetry.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import http from 'node:http';
import {
  createClientCommentHandler,
  createCreateDealRoomHandler,
  createGetDealRoomHandler,
  createGetPublicDealRoomHandler,
  createListDealRoomsHandler,
  createRecordTelemetryHandler,
  createRevokeDealRoomHandler,
  createTeamCommentHandler,
  createUpdateDealRoomHandler,
} from './dealRoomsRoutes.ts';
import { InMemoryDealRoomStore } from '../dealRooms/dealRoomStore.ts';
import { signDealRoomToken, verifyDealRoomToken } from '../dealRooms/dealRoomToken.ts';

const TEST_SECRET = 'test-deal-room-secret-key-at-least-32-chars';

interface MockIdentity {
  uid: string;
  email: string;
  tenantId: string;
  role: string;
  isSuperAdmin?: boolean;
}

function createTestServer(options?: {
  initialNowMs?: number;
}) {
  const store = new InMemoryDealRoomStore();
  let currentNowMs = options?.initialNowMs ?? Date.parse('2026-12-28T10:00:00.000Z');

  const brandingByTenant: Record<string, {
    agencyName: string;
    primaryColorHex: string;
    customDisclaimer: string;
    contactEmail: string;
    whiteLabeling: boolean;
  }> = {
    'tenant-a': {
      agencyName: 'Atlantic Commercial Brokers',
      primaryColorHex: '#0284c7',
      customDisclaimer: 'Advisory notice issued by Atlantic Commercial Brokers.',
      contactEmail: 'deals@atlanticbrokers.co.za',
      whiteLabeling: true,
    },
    'tenant-b': {
      agencyName: 'Table Bay Urban Planners',
      primaryColorHex: '#059669',
      customDisclaimer: 'Advisory notice issued by Table Bay Urban Planners.',
      contactEmail: 'info@tablebayplanners.co.za',
      whiteLabeling: false,
    },
  };

  const deps = {
    getDb: () => null,
    getStore: () => store,
    getBranding: async (tenantId: string) =>
      brandingByTenant[tenantId] ?? {
        agencyName: 'CapeWise Urban Intelligence',
        primaryColorHex: '#0e98d9',
        customDisclaimer: 'Default advisory notice.',
        whiteLabeling: false,
      },
    tokenSecret: TEST_SECRET,
    now: () => new Date(currentNowMs),
  };

  const app = express();
  app.use(express.json());

  // Lightweight mock auth middleware reading JSON from x-test-auth header
  const mockAuth: express.RequestHandler = (req, res, next) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw !== 'string') {
      res.status(401).json({ error: 'missing bearer token' });
      return;
    }
    const parsed = JSON.parse(raw) as MockIdentity;
    (req as any).auth = {
      decodedToken: { uid: parsed.uid, email: parsed.email },
      identity: {
        uid: parsed.uid,
        email: parsed.email,
        tenantId: parsed.tenantId,
        role: parsed.role,
        isSuperAdmin: Boolean(parsed.isSuperAdmin),
      },
    };
    next();
  };

  const testLimiter = rateLimit({
    windowMs: 60_000,
    max: 1000,
    standardHeaders: false,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
  });

  app.post('/api/deal-rooms', testLimiter, mockAuth, createCreateDealRoomHandler(deps));
  app.get('/api/deal-rooms', testLimiter, mockAuth, createListDealRoomsHandler(deps));
  app.get('/api/deal-rooms/:roomId', testLimiter, mockAuth, createGetDealRoomHandler(deps));
  app.patch('/api/deal-rooms/:roomId', testLimiter, mockAuth, createUpdateDealRoomHandler(deps));
  app.post('/api/deal-rooms/:roomId/revoke', testLimiter, mockAuth, createRevokeDealRoomHandler(deps));
  app.post('/api/deal-rooms/:roomId/comments', testLimiter, mockAuth, createTeamCommentHandler(deps));

  app.get('/api/share/rooms/:token', testLimiter, createGetPublicDealRoomHandler(deps));
  app.post('/api/share/rooms/:token/comments', testLimiter, createClientCommentHandler(deps));
  app.post('/api/share/rooms/:token/telemetry', testLimiter, createRecordTelemetryHandler(deps));

  return {
    app,
    store,
    advanceHours: (hours: number) => {
      currentNowMs += hours * 60 * 60 * 1000;
    },
  };
}

async function withServer<T>(
  app: express.Express,
  fn: (baseUrl: string) => Promise<T>,
): Promise<T> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const TENANT_A_USER: MockIdentity = {
  uid: 'user-a1',
  email: 'broker@atlanticbrokers.co.za',
  tenantId: 'tenant-a',
  role: 'standard_user',
};

const TENANT_B_ADMIN: MockIdentity = {
  uid: 'user-b1',
  email: 'admin@tablebayplanners.co.za',
  tenantId: 'tenant-b',
  role: 'tenant_admin',
};

const SAMPLE_CREATE_BODY = {
  sourceType: 'project',
  sourceId: 'proj-waterfront-01',
  title: 'Waterfront Mixed-Use Shortlist',
  summary: 'Curated multi-parcel proposal for investment committee review.',
  expiresInHours: 48,
  allowComments: true,
  allowExpiredContactFallback: true,
  parcels: [
    {
      parcelId: 'erf-1492',
      erfNumber: '1492',
      title: '12 Dock Road, Waterfront',
      suburb: 'Green Point',
      zoning: 'MU3',
      valuationZar: 42500000,
      areaSqm: 2850,
      monthlyRatesZar: 44625,
      coordinates: [18.4192, -33.9065],
    },
  ],
  drawings: [
    {
      id: 'draw-envelope-1',
      title: 'Proposed Podium Envelope',
      geometryType: 'Polygon',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.419, -33.906],
            [18.42, -33.906],
            [18.42, -33.907],
            [18.419, -33.907],
            [18.419, -33.906],
          ],
        ],
      },
    },
  ],
  dossiers: [
    {
      id: 'dos-1',
      title: 'Rezoning Feasibility Dossier — Erf 1492',
      dossierType: 'rezoning',
      erfNumber: '1492',
      parcelId: 'erf-1492',
      status: 'sealed',
      sealId: 'SEAL-2026-1492',
      verifyUrl: '/verify/SEAL-2026-1492',
    },
  ],
};

test('HMAC token signer rejects tampered, malformed, and expired tokens', () => {
  const nowMs = Date.parse('2026-12-28T10:00:00.000Z');
  const token = signDealRoomToken(
    { rid: 'dr_1', tid: 'tenant-a', exp: nowMs + 60_000, jti: 'nonce123' },
    TEST_SECRET,
  );

  const ok = verifyDealRoomToken(token, { secret: TEST_SECRET, nowMs });
  assert.equal(ok.valid, true);

  const tampered = `${token.slice(0, -2)}AA`;
  const tamperedRes = verifyDealRoomToken(tampered, { secret: TEST_SECRET, nowMs });
  assert.equal(tamperedRes.valid, false);
  assert.equal(tamperedRes.reason, 'invalid_signature');

  const expiredRes = verifyDealRoomToken(token, { secret: TEST_SECRET, nowMs: nowMs + 120_000 });
  assert.equal(expiredRes.valid, false);
  assert.equal(expiredRes.reason, 'expired');

  const malformedRes = verifyDealRoomToken('not-a-valid-token', { secret: TEST_SECRET, nowMs });
  assert.equal(malformedRes.valid, false);
  assert.equal(malformedRes.reason, 'malformed');
});

test('End-to-end deal room lifecycle: create, public branded read, Q&A, telemetry, tenant isolation, expiry & revoke', async () => {
  const { app, advanceHours } = createTestServer();

  await withServer(app, async (baseUrl) => {
    // 1. Reject Null Island [0, 0] coordinates
    const badCoordRes = await fetch(`${baseUrl}/api/deal-rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-auth': JSON.stringify(TENANT_A_USER),
      },
      body: JSON.stringify({
        ...SAMPLE_CREATE_BODY,
        parcels: [{ ...SAMPLE_CREATE_BODY.parcels[0], coordinates: [0, 0] }],
      }),
    });
    assert.equal(badCoordRes.status, 400);

    // 2. Reject disallowed role
    const badRoleRes = await fetch(`${baseUrl}/api/deal-rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-auth': JSON.stringify({ ...TENANT_A_USER, role: 'guest' }),
      },
      body: JSON.stringify(SAMPLE_CREATE_BODY),
    });
    assert.equal(badRoleRes.status, 403);

    // 3. Tenant A creates a deal room
    const createRes = await fetch(`${baseUrl}/api/deal-rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-auth': JSON.stringify(TENANT_A_USER),
      },
      body: JSON.stringify(SAMPLE_CREATE_BODY),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as any;
    assert.ok(created.token);
    assert.ok(created.sharePath.startsWith('/share/room/'));
    const roomId = created.room.id;
    const token = created.token;

    // 4. Tenant B cannot list, read, update, or revoke Tenant A's room
    const listBRes = await fetch(`${baseUrl}/api/deal-rooms`, {
      headers: { 'x-test-auth': JSON.stringify(TENANT_B_ADMIN) },
    });
    const listB = (await listBRes.json()) as any;
    assert.equal(listB.rooms.length, 0);

    const getBRes = await fetch(`${baseUrl}/api/deal-rooms/${roomId}`, {
      headers: { 'x-test-auth': JSON.stringify(TENANT_B_ADMIN) },
    });
    assert.equal(getBRes.status, 403);

    const revokeBRes = await fetch(`${baseUrl}/api/deal-rooms/${roomId}/revoke`, {
      method: 'POST',
      headers: { 'x-test-auth': JSON.stringify(TENANT_B_ADMIN) },
    });
    assert.equal(revokeBRes.status, 403);

    // 5. Unauthenticated external client opens /api/share/rooms/:token
    const publicRes = await fetch(`${baseUrl}/api/share/rooms/${encodeURIComponent(token)}`);
    assert.equal(publicRes.status, 200);
    assert.equal(publicRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    const publicData = (await publicRes.json()) as any;
    assert.equal(publicData.room.branding.agencyName, 'Atlantic Commercial Brokers');
    assert.equal(publicData.room.branding.primaryColorHex, '#0284c7');
    assert.equal(publicData.room.parcels.length, 1);
    assert.equal(publicData.room.drawings.length, 1);
    assert.equal(publicData.room.dossiers.length, 1);
    // Strict isolation: internal tenantId is never exposed in public payload
    assert.equal('tenantId' in publicData.room, false);

    // 6. External client records privacy-safe telemetry (2 opens in same session + 1 in second session)
    await fetch(`${baseUrl}/api/share/rooms/${encodeURIComponent(token)}/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'session-investor-1', eventType: 'room_open', target: 'portal' }),
    });
    await fetch(`${baseUrl}/api/share/rooms/${encodeURIComponent(token)}/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'session-investor-1', eventType: 'tab_view', target: 'comparison' }),
    });
    await fetch(`${baseUrl}/api/share/rooms/${encodeURIComponent(token)}/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'session-investor-2', eventType: 'room_open', target: 'portal' }),
    });

    // 7. External client posts a scoped Q&A comment with HTML stripped
    const commentRes = await fetch(`${baseUrl}/api/share/rooms/${encodeURIComponent(token)}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        authorName: 'Jordan <b>Investor</b>',
        body: '<script>alert(1)</script>What is the bulk floor factor on Erf 1492?',
        anchorType: 'parcel',
        anchorId: 'erf-1492',
      }),
    });
    assert.equal(commentRes.status, 201);
    const commentData = (await commentRes.json()) as any;
    assert.equal(commentData.comment.authorName, 'Jordan Investor');
    assert.equal(commentData.comment.body, 'alert(1)What is the bulk floor factor on Erf 1492?');
    assert.equal(commentData.comment.anchorId, 'erf-1492');

    // Out-of-scope parcel anchor is rejected
    const badAnchorRes = await fetch(`${baseUrl}/api/share/rooms/${encodeURIComponent(token)}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        authorName: 'Jordan',
        body: 'Trying another parcel',
        anchorType: 'parcel',
        anchorId: 'erf-9999-unrelated',
      }),
    });
    assert.equal(badAnchorRes.status, 400);

    // 8. Tenant A sees telemetry & client comment, and posts a team reply
    const detailARes = await fetch(`${baseUrl}/api/deal-rooms/${roomId}`, {
      headers: { 'x-test-auth': JSON.stringify(TENANT_A_USER) },
    });
    assert.equal(detailARes.status, 200);
    const detailA = (await detailARes.json()) as any;
    assert.equal(detailA.room.telemetry.totalOpens, 2);
    assert.equal(detailA.room.telemetry.uniqueSessionViews, 2);
    assert.equal(detailA.room.telemetry.tabViews.comparison, 1);
    assert.equal(detailA.comments.length, 1);

    const teamReplyRes = await fetch(`${baseUrl}/api/deal-rooms/${roomId}/comments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-auth': JSON.stringify(TENANT_A_USER),
      },
      body: JSON.stringify({ body: 'MU3 permits a floor factor of 6.0 under DMS 2015.' }),
    });
    assert.equal(teamReplyRes.status, 201);

    // 9. Disabling Q&A blocks external client writes
    const pauseRes = await fetch(`${baseUrl}/api/deal-rooms/${roomId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-test-auth': JSON.stringify(TENANT_A_USER),
      },
      body: JSON.stringify({ allowComments: false }),
    });
    assert.equal(pauseRes.status, 200);

    const blockedCommentRes = await fetch(
      `${baseUrl}/api/share/rooms/${encodeURIComponent(token)}/comments`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ authorName: 'Jordan', body: 'Another question' }),
      },
    );
    assert.equal(blockedCommentRes.status, 403);

    // 10. Letting expiry pass returns 410 with opt-in contactFallback and ZERO room payload
    advanceHours(49);
    const expiredRes = await fetch(`${baseUrl}/api/share/rooms/${encodeURIComponent(token)}`);
    assert.equal(expiredRes.status, 410);
    const expiredBody = (await expiredRes.json()) as any;
    assert.equal(expiredBody.code, 'TOKEN_EXPIRED');
    assert.equal(expiredBody.room, undefined);
    assert.equal(expiredBody.contactFallback?.agencyName, 'Atlantic Commercial Brokers');

    // 11. Revoking immediately returns 410 ROOM_REVOKED with zero contactFallback or tenant metadata
    const revokeRes = await fetch(`${baseUrl}/api/deal-rooms/${roomId}/revoke`, {
      method: 'POST',
      headers: { 'x-test-auth': JSON.stringify(TENANT_A_USER) },
    });
    assert.equal(revokeRes.status, 200);

    // Create a fresh active room and immediately revoke it to test live revocation before exp
    const create2Res = await fetch(`${baseUrl}/api/deal-rooms`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-auth': JSON.stringify(TENANT_A_USER),
      },
      body: JSON.stringify({ ...SAMPLE_CREATE_BODY, allowExpiredContactFallback: false }),
    });
    const created2 = (await create2Res.json()) as any;
    await fetch(`${baseUrl}/api/deal-rooms/${created2.room.id}/revoke`, {
      method: 'POST',
      headers: { 'x-test-auth': JSON.stringify(TENANT_A_USER) },
    });

    const revokedReadRes = await fetch(
      `${baseUrl}/api/share/rooms/${encodeURIComponent(created2.token)}`,
    );
    assert.equal(revokedReadRes.status, 410);
    const revokedBody = (await revokedReadRes.json()) as any;
    assert.equal(revokedBody.code, 'ROOM_REVOKED');
    assert.equal(revokedBody.room, undefined);
    assert.equal(revokedBody.contactFallback, undefined);
  });
});
