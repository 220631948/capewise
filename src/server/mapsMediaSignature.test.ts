/**
 * ============================================================
 * FILE: src/server/mapsMediaSignature.test.ts
 * PURPOSE:
 *   Unit and Express middleware tests for short-lived HMAC-SHA256
 *   media URL signing, verification, TTL capping, constant-time
 *   comparison, dual Bearer-or-signature route gating, and slash-free
 *   SHA-256 cache keys for POST /api/maps/placesNearby.
 *
 * RUN:
 *   npx tsx --test src/server/mapsMediaSignature.test.ts
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  buildPlacesNearbyCacheKey,
  clampMapsMediaTtlSeconds,
  createRequireAuthOrMediaSignature,
  DEFAULT_MAPS_MEDIA_TTL_SECONDS,
  MAX_MAPS_MEDIA_TTL_SECONDS,
  resolveMapsMediaSigningSecret,
  signMapsMediaToken,
  verifyMapsMediaToken,
} from './mapsMediaSignature.ts';
import {
  initStartupConfig,
  resetStartupConfigForTests,
} from './config/startupConfig.ts';
import { generateKeyPairSync } from 'node:crypto';

const TEST_SECRET = 'test-maps-media-hmac-secret-material-32bytes';

async function httpGet(
  app: express.Express,
  path: string,
  headers?: Record<string, string>,
): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', async () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close();
        reject(new Error('Failed to bind ephemeral port'));
        return;
      }
      try {
        const res = await fetch(`http://127.0.0.1:${addr.port}${path}`, { headers });
        const text = await res.text();
        let body: any = text;
        try {
          body = JSON.parse(text);
        } catch {
          // keep plain text
        }
        server.close(() => resolve({ status: res.status, body }));
      } catch (err) {
        server.close(() => reject(err));
      }
    });
  });
}

describe('mapsMediaSignature — signing and verification', () => {
  test('signs and verifies a valid token for matching scope', () => {
    const nowMs = 1_750_000_000_000;
    const signed = signMapsMediaToken({
      uid: 'user-123',
      scope: 'streetview:static',
      nowMs,
      secret: TEST_SECRET,
    });

    assert.equal(signed.scope, 'streetview:static');
    assert.equal(signed.expiresInSeconds, DEFAULT_MAPS_MEDIA_TTL_SECONDS);
    assert.ok(signed.token.includes('.'));
    assert.ok(!signed.token.includes('/'), 'base64url token must not contain slashes');

    const verified = verifyMapsMediaToken(signed.token, 'streetview:static', {
      nowMs: nowMs + 60_000,
      secret: TEST_SECRET,
    });
    assert.equal(verified.valid, true);
    if (verified.valid) {
      assert.equal(verified.uid, 'user-123');
      assert.equal(verified.scope, 'streetview:static');
    }
  });

  test('caps TTL at MAX_MAPS_MEDIA_TTL_SECONDS (15 minutes)', () => {
    assert.equal(MAX_MAPS_MEDIA_TTL_SECONDS, 900);
    assert.equal(clampMapsMediaTtlSeconds(3600), 900);
    assert.equal(clampMapsMediaTtlSeconds(10), 30);

    const nowMs = 1_750_000_000_000;
    const signed = signMapsMediaToken({
      uid: 'user-123',
      scope: 'maps:tiles',
      ttlSeconds: 86_400,
      nowMs,
      secret: TEST_SECRET,
    });
    assert.equal(signed.expiresInSeconds, MAX_MAPS_MEDIA_TTL_SECONDS);
  });

  test('rejects expired tokens', () => {
    const nowMs = 1_750_000_000_000;
    const signed = signMapsMediaToken({
      uid: 'user-123',
      scope: 'maps:tiles',
      ttlSeconds: 60,
      nowMs,
      secret: TEST_SECRET,
    });

    const verified = verifyMapsMediaToken(signed.token, 'maps:tiles', {
      nowMs: nowMs + 61_000,
      secret: TEST_SECRET,
    });
    assert.deepEqual(verified, { valid: false, reason: 'expired' });
  });

  test('rejects wrong scope', () => {
    const nowMs = 1_750_000_000_000;
    const signed = signMapsMediaToken({
      uid: 'user-123',
      scope: 'streetview:static',
      nowMs,
      secret: TEST_SECRET,
    });

    const verified = verifyMapsMediaToken(signed.token, 'maps:tiles', {
      nowMs,
      secret: TEST_SECRET,
    });
    assert.deepEqual(verified, { valid: false, reason: 'scope_mismatch' });
  });

  test('rejects tampered payload or tampered signature', () => {
    const nowMs = 1_750_000_000_000;
    const signed = signMapsMediaToken({
      uid: 'user-123',
      scope: 'maps:places:photo',
      nowMs,
      secret: TEST_SECRET,
    });

    const [payloadB64, sigB64] = signed.token.split('.');
    const tamperedSig = `${payloadB64}.${sigB64.slice(0, -2)}AA`;
    assert.deepEqual(
      verifyMapsMediaToken(tamperedSig, 'maps:places:photo', { nowMs, secret: TEST_SECRET }),
      { valid: false, reason: 'invalid_signature' },
    );

    const forgedPayload = Buffer.from(
      JSON.stringify({ v: 1, uid: 'attacker', scope: 'maps:places:photo', exp: Math.floor(nowMs / 1000) + 300 }),
      'utf8',
    ).toString('base64url');
    assert.deepEqual(
      verifyMapsMediaToken(`${forgedPayload}.${sigB64}`, 'maps:places:photo', { nowMs, secret: TEST_SECRET }),
      { valid: false, reason: 'invalid_signature' },
    );

    assert.deepEqual(
      verifyMapsMediaToken(signed.token, 'maps:places:photo', { nowMs, secret: 'wrong-secret' }),
      { valid: false, reason: 'invalid_signature' },
    );
  });
});

describe('createRequireAuthOrMediaSignature middleware', () => {
  const nowMs = 1_750_000_000_000;
  const fakeRequireAuth: express.RequestHandler = (req, res, next) => {
    if (req.headers.authorization === 'Bearer valid-firebase-token') {
      next();
      return;
    }
    res.status(401).json({ error: 'invalid or expired token' });
  };

  const app = express();
  const testMapsLimiter = rateLimit({
    windowMs: 60_000,
    max: 100,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.get(
    '/api/streetview/static',
    testMapsLimiter,
    createRequireAuthOrMediaSignature('streetview:static', fakeRequireAuth, {
      secret: TEST_SECRET,
      nowMs: () => nowMs,
    }),
    (_req, res) => {
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.status(200).json({ ok: true });
    },
  );

  test('rejects unauthenticated, unsigned requests with 401', async () => {
    const res = await httpGet(app, '/api/streetview/static?lat=-33.9249&lng=18.4241');
    assert.equal(res.status, 401);
  });

  test('allows valid HMAC mediaToken without Authorization header', async () => {
    const signed = signMapsMediaToken({
      uid: 'user-abc',
      scope: 'streetview:static',
      nowMs,
      secret: TEST_SECRET,
    });
    const res = await httpGet(
      app,
      `/api/streetview/static?lat=-33.9249&lng=18.4241&mediaToken=${encodeURIComponent(signed.token)}`,
    );
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { ok: true });
  });

  test('rejects expired or tampered mediaToken with 401', async () => {
    const expired = signMapsMediaToken({
      uid: 'user-abc',
      scope: 'streetview:static',
      ttlSeconds: 60,
      nowMs: nowMs - 120_000,
      secret: TEST_SECRET,
    });
    const expiredRes = await httpGet(
      app,
      `/api/streetview/static?mediaToken=${encodeURIComponent(expired.token)}`,
    );
    assert.equal(expiredRes.status, 401);

    const tamperedRes = await httpGet(app, '/api/streetview/static?mediaToken=invalid.token');
    assert.equal(tamperedRes.status, 401);
  });

  test('allows valid Bearer token without mediaToken', async () => {
    const res = await httpGet(app, '/api/streetview/static?lat=-33.9249&lng=18.4241', {
      Authorization: 'Bearer valid-firebase-token',
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { ok: true });
  });

  test('rejects invalid Bearer token with 401', async () => {
    const res = await httpGet(app, '/api/streetview/static?lat=-33.9249&lng=18.4241', {
      Authorization: 'Bearer bad-token',
    });
    assert.equal(res.status, 401);
  });
});

describe('buildPlacesNearbyCacheKey', () => {
  test('generates slash-free SHA-256 hex Firestore doc IDs', () => {
    const key = buildPlacesNearbyCacheKey({
      circle: {
        center: { latitude: -33.9249, longitude: 18.4241 },
        radius: 1500,
      },
    });
    assert.match(key, /^places_nearby_[a-f0-9]{64}$/);
    assert.ok(!key.includes('/'), 'cache key must never contain slashes');
  });

  test('normalizes equivalent coordinates and radius deterministically', () => {
    const keyA = buildPlacesNearbyCacheKey({
      circle: {
        center: { latitude: -33.92490001, longitude: 18.42410002 },
        radius: 1500,
      },
    });
    const keyB = buildPlacesNearbyCacheKey({
      circle: {
        center: { latitude: -33.9249, longitude: 18.4241 },
        radius: 1500.0,
      },
    });
    assert.equal(keyA, keyB);

    const keyDifferentRadius = buildPlacesNearbyCacheKey({
      circle: {
        center: { latitude: -33.9249, longitude: 18.4241 },
        radius: 2500,
      },
    });
    assert.notEqual(keyA, keyDifferentRadius);
  });
});

describe('resolveMapsMediaSigningSecret — production fail-closed and startupConfig integration', () => {
  test('throws in production when MAPS_MEDIA_SIGNING_SECRET is absent instead of generating an ephemeral secret', () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevSecret = process.env.MAPS_MEDIA_SIGNING_SECRET;
    resetStartupConfigForTests();

    try {
      process.env.NODE_ENV = 'production';
      delete process.env.MAPS_MEDIA_SIGNING_SECRET;

      assert.throws(
        () => resolveMapsMediaSigningSecret(),
        /MAPS_MEDIA_SIGNING_SECRET is required in production/,
      );
    } finally {
      resetStartupConfigForTests();
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
      if (prevSecret === undefined) {
        delete process.env.MAPS_MEDIA_SIGNING_SECRET;
      } else {
        process.env.MAPS_MEDIA_SIGNING_SECRET = prevSecret;
      }
    }
  });

  test('consumes validated startup config secret when initialized', () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevSecret = process.env.MAPS_MEDIA_SIGNING_SECRET;
    resetStartupConfigForTests();

    try {
      process.env.NODE_ENV = 'production';
      delete process.env.MAPS_MEDIA_SIGNING_SECRET;

      const { privateKey } = generateKeyPairSync('rsa', {
        modulusLength: 2048,
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
        publicKeyEncoding: { type: 'spki', format: 'pem' },
      });
      initStartupConfig({
        NODE_ENV: 'production',
        FIREBASE_SERVICE_ACCOUNT_KEY: JSON.stringify({
          project_id: 'capewise-media-test',
          client_email: 'svc@capewise-media-test.iam.gserviceaccount.com',
          private_key: privateKey,
        }),
        AUDIT_IP_SALT: 'media-test-audit-salt',
        MAPS_MEDIA_SIGNING_SECRET: 'validated-cluster-wide-media-secret',
      });

      const resolved = resolveMapsMediaSigningSecret();
      assert.equal(resolved.toString('utf8'), 'validated-cluster-wide-media-secret');
    } finally {
      resetStartupConfigForTests();
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
      if (prevSecret === undefined) {
        delete process.env.MAPS_MEDIA_SIGNING_SECRET;
      } else {
        process.env.MAPS_MEDIA_SIGNING_SECRET = prevSecret;
      }
    }
  });
});
