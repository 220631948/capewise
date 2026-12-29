/**
 * ============================================================
 * FILE: scripts/alert-dispatcher.test.ts
 * PURPOSE:
 *   Unit and integration tests for `functions/src/alertDispatcher.ts`:
 *   - SSRF-safe webhook URL validation (HTTPS required; private, loopback,
 *     link-local, CGNAT, ULA, IPv4-mapped IPv6, metadata, and DNS-resolved
 *     internal IPs blocked)
 *   - HMAC-SHA256 webhook payload signing
 *   - Batching unread `match_logs` into email digests and signed webhooks
 *   - Idempotent delivery logs (re-runs skip already delivered batches)
 *   - Exponential retry backoff on failure without duplicating `match_logs`
 *   - Disabled watchlists (`alertsEnabled: false`) emit zero notifications
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite for outbound digest & webhook dispatcher.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRetryDelayMs,
  dispatchPendingAlerts,
  signWebhookPayload,
  validateWebhookUrl,
  type AlertDeliveryRecord,
  type AlertDispatcherAdapter,
  type DispatchableMatchLog,
  type DispatchableWatchlist,
  type EmailDigestMessage,
} from '../functions/src/alertDispatcher.js';

test('validateWebhookUrl enforces HTTPS and blocks private, loopback, link-local, and metadata SSRF targets', async () => {
  const blockedUrls = [
    'http://hooks.example.com/capewise',
    'https://localhost/hook',
    'https://sub.localhost/hook',
    'https://127.0.0.1/hook',
    'https://10.0.0.1/hook',
    'https://172.16.0.5/hook',
    'https://192.168.1.10/hook',
    'https://169.254.169.254/latest/meta-data/',
    'https://100.64.0.1/hook',
    'https://[::1]/hook',
    'https://[fc00::1]/hook',
    'https://[fe80::1]/hook',
    'https://[::ffff:127.0.0.1]/hook',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://user:pass@hooks.example.com/hook',
  ];

  for (const url of blockedUrls) {
    const res = await validateWebhookUrl(url, {
      resolveHost: async () => ['93.184.216.34'],
    });
    assert.equal(res.valid, false, `Expected ${url} to be rejected`);
  }

  // DNS resolving to a private IP must also be rejected
  const dnsPrivate = await validateWebhookUrl('https://evil-rebind.example.com/hook', {
    resolveHost: async () => ['10.20.30.40'],
  });
  assert.equal(dnsPrivate.valid, false);

  // Public HTTPS URL resolving to a public IP passes
  const valid = await validateWebhookUrl('https://hooks.example.com/capewise', {
    resolveHost: async () => ['93.184.216.34'],
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.url?.hostname, 'hooks.example.com');
});

test('dispatchPendingAlerts batches unread alerts into email digests and HMAC-signed webhooks idempotently', async () => {
  const deliveries = new Map<string, AlertDeliveryRecord>();
  const dispatchedIds: string[] = [];
  const sentEmails: EmailDigestMessage[] = [];
  const webhookRequests: Array<{ url: string; headers: Record<string, string>; body: string }> = [];

  const logs: DispatchableMatchLog[] = [
    {
      id: 'ml-1',
      watchlistId: 'wl-active',
      ownerUid: 'user-1',
      erfNumber: '712',
      allotmentArea: 'CAMPS BAY',
      matchedAt: '2026-04-12T08:00:00Z',
      read: false,
      eventType: 'building_plan_approved',
      eventVersion: 'BP-1:APPROVED:2026-04-12',
      changeSummary: 'Building plan BP-1 approved on 2026-04-12.',
    },
    {
      id: 'ml-2',
      watchlistId: 'wl-active',
      ownerUid: 'user-1',
      erfNumber: '713',
      allotmentArea: 'CAMPS BAY',
      matchedAt: '2026-04-12T08:05:00Z',
      read: false,
      eventType: 'zoning_changed',
      eventVersion: 'zoning:SR1->GR2',
      changeSummary: 'Zoning changed from SR1 to GR2.',
    },
    {
      id: 'ml-disabled',
      watchlistId: 'wl-disabled',
      ownerUid: 'user-2',
      erfNumber: '999',
      allotmentArea: 'SEA POINT',
      matchedAt: '2026-04-12T08:05:00Z',
      read: false,
    },
  ];

  const watchlists = new Map<string, DispatchableWatchlist>([
    [
      'wl-active',
      {
        id: 'wl-active',
        ownerUid: 'user-1',
        name: 'Camps Bay Scout',
        alertsEnabled: true,
        delivery: {
          inApp: true,
          emailDigest: 'daily',
          webhookEnabled: true,
          webhookUrl: 'https://hooks.example.com/capewise',
          webhookSecret: 'super-secret-per-watchlist-key',
        },
      },
    ],
    [
      'wl-disabled',
      {
        id: 'wl-disabled',
        ownerUid: 'user-2',
        name: 'Paused Watchlist',
        alertsEnabled: false,
        delivery: {
          inApp: true,
          emailDigest: 'immediate',
          webhookEnabled: true,
          webhookUrl: 'https://hooks.example.com/paused',
          webhookSecret: 'unused-secret',
        },
      },
    ],
  ]);

  const adapter: AlertDispatcherAdapter = {
    getPendingMatchLogs: async () => logs.filter((l) => !dispatchedIds.includes(l.id)),
    getWatchlistsByIds: async () => watchlists,
    getUserEmail: async (uid) => (uid === 'user-1' ? 'scout@example.com' : 'paused@example.com'),
    getDeliveryRecord: async (key) => deliveries.get(key) ?? null,
    saveDeliveryRecord: async (rec) => {
      deliveries.set(rec.deliveryKey, rec);
    },
    markMatchLogsDispatched: async (ids) => {
      dispatchedIds.push(...ids);
    },
  };

  const summary1 = await dispatchPendingAlerts(adapter, {
    now: () => new Date('2026-04-12T09:00:00Z'),
    resolveHost: async () => ['93.184.216.34'],
    sendEmail: async (msg) => {
      sentEmails.push(msg);
    },
    fetchImpl: async (input, init) => {
      webhookRequests.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: String(init?.body ?? ''),
      });
      return new Response('ok', { status: 200 });
    },
  });

  assert.equal(summary1.emailDigestsSent, 1);
  assert.equal(summary1.webhooksSent, 1);
  assert.equal(summary1.skippedDisabledWatchlist, 1);
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].to, 'scout@example.com');
  assert.deepEqual(sentEmails[0].matchLogIds, ['ml-1', 'ml-2']);
  assert.equal(webhookRequests.length, 1);

  const expectedSig = `sha256=${signWebhookPayload(
    webhookRequests[0].body,
    'super-secret-per-watchlist-key'
  )}`;
  assert.equal(webhookRequests[0].headers['X-CapeWise-Signature'], expectedSig);
  assert.deepEqual(dispatchedIds.sort(), ['ml-1', 'ml-2']);

  // Second run: already dispatched -> 0 duplicate emails, 0 duplicate webhooks
  const summary2 = await dispatchPendingAlerts(adapter, {
    now: () => new Date('2026-04-12T09:05:00Z'),
    resolveHost: async () => ['93.184.216.34'],
    sendEmail: async (msg) => {
      sentEmails.push(msg);
    },
    fetchImpl: async () => new Response('ok', { status: 200 }),
  });
  assert.equal(summary2.emailDigestsSent, 0);
  assert.equal(summary2.webhooksSent, 0);
  assert.equal(sentEmails.length, 1);
  assert.equal(webhookRequests.length, 1);
});

test('failed webhook delivery schedules exponential retry backoff and succeeds on retry without duplicating match_logs', async () => {
  const deliveries = new Map<string, AlertDeliveryRecord>();
  const dispatchedIds: string[] = [];
  let attemptCount = 0;

  const logs: DispatchableMatchLog[] = [
    {
      id: 'ml-retry-1',
      watchlistId: 'wl-1',
      ownerUid: 'user-1',
      erfNumber: '300',
      allotmentArea: 'CLAREMONT',
      matchedAt: '2026-04-12T08:00:00Z',
      read: false,
      eventType: 'valuation_changed',
      eventVersion: 'valuation:4000000->4500000',
    },
  ];

  const adapter: AlertDispatcherAdapter = {
    getPendingMatchLogs: async () => logs.filter((l) => !dispatchedIds.includes(l.id)),
    getWatchlistsByIds: async () =>
      new Map([
        [
          'wl-1',
          {
            id: 'wl-1',
            ownerUid: 'user-1',
            name: 'Claremont Tracker',
            alertsEnabled: true,
            delivery: {
              inApp: true,
              emailDigest: 'none',
              webhookEnabled: true,
              webhookUrl: 'https://hooks.example.com/retry',
              webhookSecret: 'retry-secret',
            },
          },
        ],
      ]),
    getUserEmail: async () => null,
    getDeliveryRecord: async (key) => deliveries.get(key) ?? null,
    saveDeliveryRecord: async (rec) => {
      deliveries.set(rec.deliveryKey, rec);
    },
    markMatchLogsDispatched: async (ids) => {
      dispatchedIds.push(...ids);
    },
  };

  assert.equal(computeRetryDelayMs(1, 60_000), 60_000);
  assert.equal(computeRetryDelayMs(2, 60_000), 120_000);
  assert.equal(computeRetryDelayMs(3, 60_000), 240_000);

  // Attempt 1 at T=0: fails with HTTP 500
  const t0 = new Date('2026-04-12T10:00:00Z');
  const failRun = await dispatchPendingAlerts(adapter, {
    now: () => t0,
    retryBaseDelayMs: 60_000,
    resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async () => {
      attemptCount += 1;
      return new Response('Internal Server Error', { status: 500 });
    },
  });
  assert.equal(failRun.failedDeliveries, 1);
  assert.equal(dispatchedIds.length, 0);
  assert.equal(logs.length, 1, 'match_logs must not be duplicated on delivery failure');

  // Attempt 2 at T+30s (inside 60s backoff): skipped
  const backoffRun = await dispatchPendingAlerts(adapter, {
    now: () => new Date('2026-04-12T10:00:30Z'),
    retryBaseDelayMs: 60_000,
    resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async () => {
      attemptCount += 1;
      return new Response('ok', { status: 200 });
    },
  });
  assert.equal(backoffRun.skippedBackoff, 1);
  assert.equal(attemptCount, 1);

  // Attempt 3 at T+61s (after backoff): succeeds
  const retryRun = await dispatchPendingAlerts(adapter, {
    now: () => new Date('2026-04-12T10:01:01Z'),
    retryBaseDelayMs: 60_000,
    resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async () => {
      attemptCount += 1;
      return new Response('ok', { status: 200 });
    },
  });
  assert.equal(retryRun.webhooksSent, 1);
  assert.equal(attemptCount, 2);
  assert.deepEqual(dispatchedIds, ['ml-retry-1']);
  assert.equal(logs.length, 1);
});
