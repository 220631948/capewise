/**
 * ============================================================
 * FILE: src/server/routes/funnelAnalyticsRoutes.test.ts
 * PURPOSE:
 *   Server unit and HTTP integration tests for first-party conversion funnel
 *   ingestion (`POST /api/analytics/funnel-event`), quarterly parcel salt
 *   provisioning (`GET /api/analytics/parcel-salt`), rate limiting, PII
 *   rejection, non-blocking server-side checkout/webhook/download hooks,
 *   and aggregated funnel conversion rate reporting.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  aggregateFunnelConversionRates,
  createFunnelEventHandler,
  createFunnelSummaryHandler,
  createParcelSaltHandler,
  createServerFunnelRecorder,
  getQuarterWindow,
  hashParcelRefServer,
  validateFunnelEventRequest,
  type FunnelEventStore,
} from './funnelAnalyticsRoutes';
import { FUNNEL_STAGE_NAMES } from '../../services/analytics/ga4EventCatalog';
import type { StoredFunnelRecord } from '../../types/analytics';

async function withServer(
  app: express.Express,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function createMemoryStore(): { store: FunnelEventStore; records: StoredFunnelRecord[] } {
  const records: StoredFunnelRecord[] = [];
  return {
    records,
    store: {
      async record(entry: StoredFunnelRecord): Promise<void> {
        records.push(entry);
      },
      async listRecent(limit = 500): Promise<StoredFunnelRecord[]> {
        return records.slice(-limit).reverse();
      },
    },
  };
}

describe('GET /api/analytics/parcel-salt', () => {
  it('returns a valid quarterly salt and matches canonical client SHA-256 pre-image', async () => {
    const fixedDate = new Date('2026-11-15T10:00:00.000Z');
    const secret = 'test-quarterly-salt-key-material';
    const app = express();
    app.get(
      '/api/analytics/parcel-salt',
      createParcelSaltHandler({
        getSaltSecret: () => secret,
        now: () => fixedDate,
      }),
    );

    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/analytics/parcel-salt`);
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        salt: string;
        quarter: string;
        validFrom: string;
        validTo: string;
      };
      assert.equal(body.quarter, '2026-Q4');
      assert.match(body.salt, /^[a-f0-9]{64}$/);
      assert.equal(body.validFrom, '2026-10-01T00:00:00.000Z');
      assert.equal(body.validTo, '2026-12-31T23:59:59.999Z');

      // Verify server-side hashing matches client canonical pre-image `${ref.trim().toLowerCase()}|${salt}`
      const serverHashed = hashParcelRefServer('  ERF-1234:Sea Point  ', fixedDate, secret);
      assert.ok(serverHashed);
      const clientExpectedHash = crypto
        .createHash('sha256')
        .update(`erf-1234:sea point|${body.salt}`)
        .digest('hex');
      assert.equal(serverHashed.parcel_hash, clientExpectedHash);
      assert.equal(serverHashed.salt_quarter, body.quarter);
    });
  });

  it('rotates salt across calendar quarters', () => {
    const q3 = getQuarterWindow(new Date('2026-08-01T00:00:00.000Z'));
    const q4 = getQuarterWindow(new Date('2026-11-01T00:00:00.000Z'));
    assert.equal(q3.quarter, '2026-Q3');
    assert.equal(q4.quarter, '2026-Q4');

    const h1 = hashParcelRefServer('erf-99', new Date('2026-08-01T00:00:00.000Z'), 'secret-a');
    const h2 = hashParcelRefServer('erf-99', new Date('2026-11-01T00:00:00.000Z'), 'secret-a');
    assert.ok(h1 && h2);
    assert.notEqual(h1.parcel_hash, h2.parcel_hash);
  });
});

describe('POST /api/analytics/funnel-event', () => {
  it('accepts all 7 allowlisted funnel stages and strips/excludes all PII', async () => {
    const { store, records } = createMemoryStore();
    const app = express();
    app.use(express.json());
    app.post('/api/analytics/funnel-event', createFunnelEventHandler({ store }));

    const validHash = crypto.createHash('sha256').update('sample-parcel|salt').digest('hex');

    await withServer(app, async (baseUrl) => {
      const payloads: Array<{ event: (typeof FUNNEL_STAGE_NAMES)[number]; params: Record<string, unknown> }> = [
        { event: 'funnel_landing_entry', params: { entry_point: 'landing', surface: 'public_landing' } },
        { event: 'funnel_parcel_lookup', params: { lookup_status: 'found', surface: 'checkout_modal', parcel_hash: validHash, salt_quarter: '2026-Q4' } },
        { event: 'funnel_paywall_view', params: { dossier_tier: 'TIER_1_FACTUAL', surface: 'checkout_modal', parcel_hash: validHash, salt_quarter: '2026-Q4' } },
        { event: 'funnel_checkout_start', params: { dossier_tier: 'TIER_1_FACTUAL', surface: 'checkout_modal', parcel_hash: validHash, salt_quarter: '2026-Q4' } },
        { event: 'funnel_payment_complete', params: { dossier_tier: 'TIER_2_FEASIBILITY', surface: 'commercial_success', parcel_hash: validHash, salt_quarter: '2026-Q4' } },
        { event: 'funnel_dossier_download', params: { dossier_tier: 'TIER_2_FEASIBILITY', surface: 'commercial_success', parcel_hash: validHash, salt_quarter: '2026-Q4' } },
        { event: 'funnel_signup_handoff', params: { handoff_source: 'direct', surface: 'sign_up' } },
      ];

      for (const payload of payloads) {
        const res = await fetch(`${baseUrl}/api/analytics/funnel-event`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        assert.equal(res.status, 202, `expected 202 for ${payload.event}`);
        const json = (await res.json()) as { accepted: boolean; persisted: boolean };
        assert.equal(json.accepted, true);
        assert.equal(json.persisted, true);
      }
    });

    assert.equal(records.length, 7);
    assert.deepEqual(
      records.map((r) => r.event),
      [...FUNNEL_STAGE_NAMES],
    );
    for (const rec of records) {
      assert.equal(rec.source, 'client');
      const keys = Object.keys(rec);
      assert.ok(!keys.includes('buyerEmail'));
      assert.ok(!keys.includes('email'));
      assert.ok(!keys.includes('ip'));
      assert.ok(!keys.includes('erfNumber'));
      assert.ok(!keys.includes('coordinates'));
    }
  });

  it('rejects unknown events, unknown fields, and PII keys with HTTP 400', async () => {
    const { store, records } = createMemoryStore();
    const app = express();
    app.use(express.json());
    app.post('/api/analytics/funnel-event', createFunnelEventHandler({ store }));

    const badPayloads: Array<{ label: string; body: unknown }> = [
      { label: 'unknown event', body: { event: 'arbitrary_event', params: {} } },
      { label: 'non-funnel catalog event', body: { event: 'app_open', params: { entry_point: 'direct' } } },
      { label: 'unknown top-level field', body: { event: 'funnel_landing_entry', extraField: 'nope' } },
      { label: 'top-level PII email', body: { event: 'funnel_landing_entry', buyerEmail: 'buyer@example.com' } },
      { label: 'param PII buyerEmail', body: { event: 'funnel_checkout_start', params: { dossier_tier: 'TIER_1_FACTUAL', buyerEmail: 'buyer@example.com' } } },
      { label: 'param PII ipAddress', body: { event: 'funnel_landing_entry', params: { ipAddress: '196.25.1.1' } } },
      { label: 'param PII paymentToken', body: { event: 'funnel_payment_complete', params: { paymentToken: 'pt_example_value' } } },
      { label: 'param PII raw erfNumber', body: { event: 'funnel_parcel_lookup', params: { erfNumber: '12345' } } },
      { label: 'param PII coordinates', body: { event: 'funnel_parcel_lookup', params: { coordinates: '-33.92,18.42' } } },
      { label: 'off-catalog param', body: { event: 'funnel_landing_entry', params: { unexpected_key: 'abc' } } },
      { label: 'invalid parcel_hash format', body: { event: 'funnel_parcel_lookup', params: { parcel_hash: 'not-a-sha256' } } },
    ];

    await withServer(app, async (baseUrl) => {
      for (const testCase of badPayloads) {
        const res = await fetch(`${baseUrl}/api/analytics/funnel-event`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(testCase.body),
        });
        assert.equal(res.status, 400, `expected 400 for ${testCase.label}`);
      }
    });

    assert.equal(records.length, 0);
  });

  it('enforces rate limits on POST /api/analytics/funnel-event', async () => {
    const { store } = createMemoryStore();
    const app = express();
    app.use(express.json());
    const strictLimiter = rateLimit({
      windowMs: 60_000,
      max: 2,
      message: { error: 'Too many analytics requests' },
      validate: { trustProxy: false, forwardedHeader: false },
    });
    app.post('/api/analytics/funnel-event', strictLimiter, createFunnelEventHandler({ store }));

    await withServer(app, async (baseUrl) => {
      const payload = JSON.stringify({
        event: 'funnel_landing_entry',
        params: { entry_point: 'landing' },
      });
      const r1 = await fetch(`${baseUrl}/api/analytics/funnel-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      const r2 = await fetch(`${baseUrl}/api/analytics/funnel-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      const r3 = await fetch(`${baseUrl}/api/analytics/funnel-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });

      assert.equal(r1.status, 202);
      assert.equal(r2.status, 202);
      assert.equal(r3.status, 429);
    });
  });

  it('validates nested objects and oversized strings fail closed', () => {
    const nested = validateFunnelEventRequest({
      event: 'funnel_landing_entry',
      params: { entry_point: { nested: true } },
    });
    assert.equal(nested.ok, false);

    const oversized = validateFunnelEventRequest({
      event: 'funnel_landing_entry',
      params: { entry_point: 'x'.repeat(200) },
    });
    assert.equal(oversized.ok, false);
  });
});

describe('Server-authoritative funnel recorder & non-blocking error handling', () => {
  it('records checkout, webhook, and download milestones with salted hashes and zero PII', async () => {
    const { store, records } = createMemoryStore();
    const fixedDate = new Date('2026-11-20T12:00:00.000Z');
    const recordServerFunnelEvent = createServerFunnelRecorder({
      store,
      getSaltSecret: () => 'server-funnel-secret',
      now: () => fixedDate,
    });

    const ok1 = await recordServerFunnelEvent({
      event: 'funnel_checkout_start',
      dossierTier: 'TIER_1_FACTUAL',
      surface: 'commercial_checkout',
      parcelRef: 'C01600070001234500000',
    });
    const ok2 = await recordServerFunnelEvent({
      event: 'funnel_payment_complete',
      dossierTier: 'TIER_1_FACTUAL',
      surface: 'commercial_webhook',
      parcelRef: 'C01600070001234500000',
    });
    const ok3 = await recordServerFunnelEvent({
      event: 'funnel_dossier_download',
      dossierTier: 'TIER_1_FACTUAL',
      surface: 'commercial_download',
      parcelRef: 'C01600070001234500000',
    });

    assert.equal(ok1, true);
    assert.equal(ok2, true);
    assert.equal(ok3, true);
    assert.equal(records.length, 3);

    // All three stages share the exact same quarterly salted hash without storing the raw SG26 code
    assert.equal(records[0].parcel_hash, records[1].parcel_hash);
    assert.equal(records[1].parcel_hash, records[2].parcel_hash);
    assert.match(records[0].parcel_hash!, /^[a-f0-9]{64}$/);
    assert.equal(records[0].salt_quarter, '2026-Q4');
    assert.equal(records[0].source, 'server');
    const serialized = JSON.stringify(records);
    assert.ok(!serialized.includes('C01600070001234500000'), 'raw parcel ref must never appear in stored records');
  });

  it('never fails checkout, webhook, or download HTTP responses when analytics storage throws', async () => {
    const failingStore: FunnelEventStore = {
      async record(): Promise<void> {
        throw new Error('Simulated Firestore outage');
      },
      async listRecent(): Promise<StoredFunnelRecord[]> {
        throw new Error('Simulated Firestore outage');
      },
    };
    const recordServerFunnelEvent = createServerFunnelRecorder({
      store: failingStore,
      getSaltSecret: () => 'server-funnel-secret',
    });

    const app = express();
    app.use(express.json());
    app.post('/checkout', async (_req, res) => {
      const recorded = await recordServerFunnelEvent({
        event: 'funnel_checkout_start',
        dossierTier: 'TIER_2_FEASIBILITY',
        surface: 'commercial_checkout',
        parcelRef: '1234:Green Point',
      });
      assert.equal(recorded, false);
      res.status(200).json({ sessionId: 'sess_ok' });
    });
    app.post('/webhook', async (_req, res) => {
      const recorded = await recordServerFunnelEvent({
        event: 'funnel_payment_complete',
        dossierTier: 'TIER_2_FEASIBILITY',
        surface: 'commercial_webhook',
        parcelRef: '1234:Green Point',
      });
      assert.equal(recorded, false);
      res.status(200).json({ success: true });
    });
    app.get('/download', async (_req, res) => {
      const recorded = await recordServerFunnelEvent({
        event: 'funnel_dossier_download',
        dossierTier: 'TIER_2_FEASIBILITY',
        surface: 'commercial_download',
        parcelRef: '1234:Green Point',
      });
      assert.equal(recorded, false);
      res.status(200).send('PDF-BYTES');
    });

    await withServer(app, async (baseUrl) => {
      const checkoutRes = await fetch(`${baseUrl}/checkout`, { method: 'POST' });
      assert.equal(checkoutRes.status, 200);
      const webhookRes = await fetch(`${baseUrl}/webhook`, { method: 'POST' });
      assert.equal(webhookRes.status, 200);
      const downloadRes = await fetch(`${baseUrl}/download`);
      assert.equal(downloadRes.status, 200);
      assert.equal(await downloadRes.text(), 'PDF-BYTES');
    });
  });

  it('aggregates funnel conversion rates by stage and dossier tier', async () => {
    const { store, records } = createMemoryStore();
    records.push(
      { event: 'funnel_landing_entry', source: 'client', recordedAt: '2026-11-20T10:00:00Z', quarter: '2026-Q4' },
      { event: 'funnel_landing_entry', source: 'client', recordedAt: '2026-11-20T10:01:00Z', quarter: '2026-Q4' },
      { event: 'funnel_parcel_lookup', source: 'client', recordedAt: '2026-11-20T10:02:00Z', quarter: '2026-Q4' },
      { event: 'funnel_paywall_view', source: 'client', recordedAt: '2026-11-20T10:03:00Z', quarter: '2026-Q4', dossier_tier: 'TIER_1_FACTUAL' },
      { event: 'funnel_checkout_start', source: 'server', recordedAt: '2026-11-20T10:04:00Z', quarter: '2026-Q4', dossier_tier: 'TIER_1_FACTUAL' },
      { event: 'funnel_payment_complete', source: 'server', recordedAt: '2026-11-20T10:05:00Z', quarter: '2026-Q4', dossier_tier: 'TIER_1_FACTUAL' },
      { event: 'funnel_dossier_download', source: 'server', recordedAt: '2026-11-20T10:06:00Z', quarter: '2026-Q4', dossier_tier: 'TIER_1_FACTUAL' },
    );

    const summary = aggregateFunnelConversionRates(records);
    assert.equal(summary.totalEvents, 7);
    assert.equal(summary.stages.length, 7);
    const lookupStage = summary.stages.find((s) => s.stage === 'funnel_parcel_lookup');
    assert.equal(lookupStage?.conversionFromPreviousPct, 50);
    assert.equal(summary.tierTotals.TIER_1_FACTUAL.funnel_checkout_start, 1);
    assert.equal(summary.tierTotals.TIER_1_FACTUAL.funnel_payment_complete, 1);
    assert.equal(summary.tierTotals.TIER_1_FACTUAL.funnel_dossier_download, 1);

    const app = express();
    app.get('/api/analytics/funnel-summary', createFunnelSummaryHandler({ store }));
    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/analytics/funnel-summary`);
      assert.equal(res.status, 200);
      const body = (await res.json()) as { totalEvents: number; stages: unknown[] };
      assert.equal(body.totalEvents, 7);
      assert.equal(body.stages.length, 7);
    });
  });
});
