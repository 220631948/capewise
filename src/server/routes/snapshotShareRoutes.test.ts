/**
 * ============================================================
 * FILE: src/server/routes/snapshotShareRoutes.test.ts
 * PURPOSE:
 *   Integration and unit tests for read-only tokenized snapshot share links:
 *   HMAC signature verification, tamper rejection, expiry enforcement,
 *   on-demand revocation, cross-tenant isolation, EPSG:4326 [0,0] rejection,
 *   tenant branding snapshotting, and X-Robots-Tag: noindex, nofollow headers.
 *
 * HARNESS: node:test + node:assert/strict + ephemeral Express HTTP server.
 * ============================================================
 */

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import {
  createCreateSnapshotHandler,
  createListSnapshotsHandler,
  createResolvePublicSnapshotHandler,
  createRevokeSnapshotHandler,
} from './snapshotShareRoutes.ts';
import {
  generateSnapshotId,
  signSnapshotToken,
  verifySnapshotToken,
} from '../../services/share/snapshotShareService.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';

const TEST_SIGNING_SECRET = 'capewise-unit-test-snapshot-hmac-key';

function createInMemoryFirestore(seed?: {
  tenants?: Record<string, Record<string, unknown>>;
  subscriptions?: Record<string, Record<string, unknown>>;
  branding?: Record<string, Record<string, unknown>>;
}) {
  const tenants = new Map<string, Record<string, unknown>>(Object.entries(seed?.tenants ?? {}));
  const subscriptions = new Map<string, Record<string, unknown>>(
    Object.entries(seed?.subscriptions ?? {})
  );
  const branding = new Map<string, Record<string, unknown>>(Object.entries(seed?.branding ?? {}));
  const snapshots = new Map<string, Record<string, unknown>>();

  const db: any = {
    collection(name: string) {
      if (name === 'shared_snapshots') {
        return {
          doc(id: string) {
            return {
              async get() {
                const data = snapshots.get(id);
                return { exists: Boolean(data), data: () => data };
              },
              async set(patch: Record<string, unknown>, opts?: { merge?: boolean }) {
                const prev = opts?.merge ? snapshots.get(id) ?? {} : {};
                snapshots.set(id, { ...prev, ...patch });
              },
            };
          },
          where(field: string, _op: string, value: unknown) {
            const filters: Array<[string, unknown]> = [[field, value]];
            const queryObj = {
              where(nextField: string, _nextOp: string, nextValue: unknown) {
                filters.push([nextField, nextValue]);
                return queryObj;
              },
              async get() {
                const docs = Array.from(snapshots.values())
                  .filter((doc) => filters.every(([f, v]) => doc[f] === v))
                  .map((doc) => ({ data: () => doc }));
                return { docs };
              },
            };
            return queryObj;
          },
        };
      }
      if (name === 'subscriptions') {
        return {
          doc(id: string) {
            return {
              async get() {
                const data = subscriptions.get(id);
                return { exists: Boolean(data), data: () => data };
              },
            };
          },
        };
      }
      if (name === 'tenants') {
        return {
          doc(tenantId: string) {
            return {
              async get() {
                const data = tenants.get(tenantId);
                return { exists: Boolean(data), data: () => data };
              },
              collection(sub: string) {
                if (sub === 'settings') {
                  return {
                    doc(settingId: string) {
                      const key = `${tenantId}:${settingId}`;
                      return {
                        async get() {
                          const data = branding.get(key);
                          return { exists: Boolean(data), data: () => data };
                        },
                      };
                    },
                  };
                }
                throw new Error(`Unexpected subcollection: ${sub}`);
              },
            };
          },
        };
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
    _state: { snapshots },
  };
  return db;
}

const openServers: Server[] = [];

async function startSnapshotApp(options: {
  db: any;
  now?: () => Date;
}) {
  let activeIdentity: { uid: string; tenantId: string; isSuperAdmin?: boolean } | null = {
    uid: 'agent-1',
    tenantId: 'tenant-alpha',
    isSuperAdmin: false,
  };

  const app = express();
  app.use(express.json());

  const requireTestAuth: express.RequestHandler = (req, res, next) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ') || !activeIdentity) {
      return res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
    }
    (req as any).auth = { identity: activeIdentity };
    next();
  };

  const deps = {
    getDb: () => options.db,
    sanitizeAgentText,
    signingSecret: TEST_SIGNING_SECRET,
    now: options.now,
  };

  app.post('/api/share/snapshots', requireTestAuth, createCreateSnapshotHandler(deps));
  app.get('/api/share/snapshots', requireTestAuth, createListSnapshotsHandler(deps));
  app.post(
    '/api/share/snapshots/:snapshotId/revoke',
    requireTestAuth,
    createRevokeSnapshotHandler(deps)
  );
  app.get('/api/share/snapshots/:token', createResolvePublicSnapshotHandler(deps));

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  openServers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No ephemeral port');

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    setIdentity(next: { uid: string; tenantId: string; isSuperAdmin?: boolean } | null) {
      activeIdentity = next;
    },
  };
}

after(async () => {
  await Promise.all(
    openServers.map(
      (s) =>
        new Promise<void>((resolve) => {
          s.close(() => resolve());
        })
    )
  );
});

describe('Snapshot share token signing and verification', () => {
  it('signs and verifies valid tokens and rejects tampered or malformed tokens', () => {
    const id = generateSnapshotId();
    const token = signSnapshotToken(id, TEST_SIGNING_SECRET);
    assert.strictEqual(verifySnapshotToken(token, TEST_SIGNING_SECRET), id);

    // Tampered signature
    const tamperedSig = `${token.slice(0, -4)}AAAA`;
    assert.strictEqual(verifySnapshotToken(tamperedSig, TEST_SIGNING_SECRET), null);

    // Wrong signing key
    assert.strictEqual(verifySnapshotToken(token, 'different-secret-key'), null);

    // Malformed strings
    assert.strictEqual(verifySnapshotToken('', TEST_SIGNING_SECRET), null);
    assert.strictEqual(verifySnapshotToken('not-a-valid-token', TEST_SIGNING_SECRET), null);
  });
});

describe('Snapshot share API endpoints', () => {
  it('mints a compare snapshot with tenant white-label branding and resolves publicly without auth', async () => {
    let clockMs = Date.parse('2026-12-28T10:00:00.000Z');
    const db = createInMemoryFirestore({
      tenants: { 'tenant-alpha': { planTier: 'enterprise' } },
      subscriptions: { 'tenant-alpha': { planId: 'enterprise', status: 'active' } },
      branding: {
        'tenant-alpha:branding': {
          tenantId: 'tenant-alpha',
          agencyName: 'Atlantic Seaboard Realty',
          primaryColorHex: '#0d9488',
          secondaryColorHex: '#134e4a',
          logoUrl: 'https://cdn.example.com/logo.png',
          whiteLabeling: true,
          customDisclaimer: 'Advisory: Independent valuation review required.',
          updatedAt: '2026-12-28T09:00:00.000Z',
          updatedByUserId: 'secret-admin-uid',
        },
      },
    });
    const { baseUrl } = await startSnapshotApp({ db, now: () => new Date(clockMs) });

    // Unauthenticated mint must be rejected
    const unauthCreate = await fetch(`${baseUrl}/api/share/snapshots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'compare',
        payload: { parcelIds: ['101'], areaIds: [], weights: { extent: 5, affordability: 2, evidence: 4 }, entries: [] },
      }),
    });
    assert.strictEqual(unauthCreate.status, 401);

    // Authenticated mint succeeds
    const createRes = await fetch(`${baseUrl}/api/share/snapshots`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-member-session',
      },
      body: JSON.stringify({
        kind: 'compare',
        title: 'Clifton vs Camps Bay Shortlist',
        expiresInHours: 24,
        payload: {
          parcelIds: ['101', '202'],
          areaIds: ['camps-bay'],
          weights: { extent: 5, affordability: 1, evidence: 4 },
          entries: [],
        },
      }),
    });
    assert.strictEqual(createRes.status, 201);
    const created = (await createRes.json()) as any;
    assert.ok(created.token);
    assert.strictEqual(created.sharePath, `/share/compare/${created.token}`);

    // Public unauthenticated resolution succeeds with noindex header & zero internal tenant IDs
    const resolveRes = await fetch(`${baseUrl}/api/share/snapshots/${created.token}?kind=compare`);
    assert.strictEqual(resolveRes.status, 200);
    assert.strictEqual(resolveRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.strictEqual(resolveRes.headers.get('cache-control'), 'no-store');

    const resolved = (await resolveRes.json()) as any;
    assert.strictEqual(resolved.snapshot.kind, 'compare');
    assert.strictEqual(resolved.snapshot.title, 'Clifton vs Camps Bay Shortlist');
    assert.deepStrictEqual(resolved.snapshot.payload.parcelIds, ['101', '202']);
    assert.deepStrictEqual(resolved.snapshot.payload.areaIds, ['camps-bay']);
    assert.deepStrictEqual(resolved.snapshot.payload.weights, {
      extent: 5,
      affordability: 1,
      evidence: 4,
    });
    assert.strictEqual(resolved.snapshot.branding.agencyName, 'Atlantic Seaboard Realty');
    assert.strictEqual(resolved.snapshot.branding.primaryColorHex, '#0d9488');
    assert.strictEqual(
      resolved.snapshot.branding.customDisclaimer,
      'Advisory: Independent valuation review required.'
    );
    // Ensure internal identifiers never leak
    const rawJson = JSON.stringify(resolved);
    assert.ok(!rawJson.includes('tenant-alpha'));
    assert.ok(!rawJson.includes('secret-admin-uid'));
    assert.ok(!rawJson.includes('agent-1'));

    // Kind mismatch fails closed with 401
    const wrongKindRes = await fetch(`${baseUrl}/api/share/snapshots/${created.token}?kind=map`);
    assert.strictEqual(wrongKindRes.status, 401);

    // Advance clock past 24h expiry -> fails closed with 410 and zero tenant data
    clockMs += 25 * 3600 * 1000;
    const expiredRes = await fetch(`${baseUrl}/api/share/snapshots/${created.token}?kind=compare`);
    assert.strictEqual(expiredRes.status, 410);
    const expiredBody = (await expiredRes.json()) as any;
    assert.strictEqual(expiredBody.code, 'SNAPSHOT_EXPIRED');
    assert.strictEqual(expiredBody.snapshot, undefined);
    assert.ok(!JSON.stringify(expiredBody).includes('Atlantic Seaboard Realty'));
  });

  it('enforces tenant isolation on revocation and immediately blocks revoked map tokens', async () => {
    const db = createInMemoryFirestore();
    const { baseUrl, setIdentity } = await startSnapshotApp({ db });

    // Reject [0, 0] Null Island map coordinates
    const invalidCoordRes = await fetch(`${baseUrl}/api/share/snapshots`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-member-session',
      },
      body: JSON.stringify({
        kind: 'map',
        payload: {
          savedMapId: 'map-zero',
          title: 'Invalid View',
          description: '',
          viewport: { longitude: 0, latitude: 0, zoom: 12, pitch: 0, bearing: 0 },
          activeLayers: ['erf_boundaries'],
          baseMap: 'satellite',
        },
      }),
    });
    assert.strictEqual(invalidCoordRes.status, 400);

    // Valid Cape Town map snapshot succeeds
    const createRes = await fetch(`${baseUrl}/api/share/snapshots`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-member-session',
      },
      body: JSON.stringify({
        kind: 'map',
        expiresInHours: 168,
        payload: {
          savedMapId: 'map-1',
          title: 'Cape Flats Flood Study',
          description: '1:100 year floodline overlay',
          viewport: { longitude: 18.51234, latitude: -34.01234, zoom: 13.5, pitch: 0, bearing: 0 },
          activeLayers: ['erf_boundaries', 'flood_risk'],
          baseMap: 'satellite',
        },
      }),
    });
    assert.strictEqual(createRes.status, 201);
    const created = (await createRes.json()) as any;

    // Cross-tenant revocation is denied with 403
    setIdentity({ uid: 'other-user', tenantId: 'tenant-beta', isSuperAdmin: false });
    const crossTenantRevoke = await fetch(
      `${baseUrl}/api/share/snapshots/${created.snapshotId}/revoke`,
      {
        method: 'POST',
        headers: { Authorization: 'Bearer test-other-session' },
      }
    );
    assert.strictEqual(crossTenantRevoke.status, 403);

    // Token still resolves after blocked cross-tenant revoke
    const stillActive = await fetch(`${baseUrl}/api/share/snapshots/${created.token}?kind=map`);
    assert.strictEqual(stillActive.status, 200);

    // Owning tenant revokes the link
    setIdentity({ uid: 'agent-1', tenantId: 'tenant-alpha', isSuperAdmin: false });
    const revokeRes = await fetch(
      `${baseUrl}/api/share/snapshots/${created.snapshotId}/revoke`,
      {
        method: 'POST',
        headers: { Authorization: 'Bearer test-member-session' },
      }
    );
    assert.strictEqual(revokeRes.status, 200);

    // Subsequent public resolution immediately fails closed with 410
    const afterRevoke = await fetch(`${baseUrl}/api/share/snapshots/${created.token}?kind=map`);
    assert.strictEqual(afterRevoke.status, 410);
    const afterRevokeBody = (await afterRevoke.json()) as any;
    assert.strictEqual(afterRevokeBody.code, 'SNAPSHOT_REVOKED');
    assert.strictEqual(afterRevokeBody.snapshot, undefined);
  });
});
