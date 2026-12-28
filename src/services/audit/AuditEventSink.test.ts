/**
 * ============================================================
 * FILE: src/services/audit/AuditEventSink.test.ts
 * PURPOSE:
 *   Unit and integration tests for AuditEventSink, WebhookAuditSink,
 *   ResilientAuditSink (timeout, bounded retry, circuit breaker),
 *   SentryAuditSink, and AuditLogService dual-sink dispatch.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AuditLogService,
  InMemoryAuditLogStore,
  type AuditLogEntry,
} from './AuditLogService.ts';
import {
  ResilientAuditSink,
  WebhookAuditSink,
  type AuditEventSink,
} from './AuditEventSink.ts';
import { SentryAuditSink } from '../../server/auditSinks.ts';

function makeEntry(overrides: Partial<AuditLogEntry> = {}): AuditLogEntry {
  return {
    id: 'entry-1',
    tenantId: 'tenant-a',
    scope: 'tenant',
    action: 'auth.rejected',
    actor: {
      uid: 'user-1',
      role: 'standard_user',
      ipHash: '0123456789abcdef0123456789abcdef',
    },
    outcome: 'denied',
    correlationId: 'corr-abc',
    timestamp: new Date().toISOString(),
    ...overrides,
  };
}

test('WebhookAuditSink posts redacted audit entry with auth and correlation headers', async () => {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    requests.push({ url: String(input), init: init ?? {} });
    return new Response(null, { status: 202 });
  };

  const sink = new WebhookAuditSink({
    url: 'https://siem.example.invalid/v1/events',
    authToken: 'siem-token-xyz',
    timeoutMs: 1000,
    fetchImpl: fakeFetch,
  });

  const entry = makeEntry({ id: 'audit-99', correlationId: 'corr-99' });
  await sink.send(entry);

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://siem.example.invalid/v1/events');
  const headers = requests[0].init.headers as Record<string, string>;
  assert.equal(headers.authorization, 'Bearer siem-token-xyz');
  assert.equal(headers['x-correlation-id'], 'corr-99');
  assert.equal(headers['x-capewise-audit-id'], 'audit-99');
  const body = JSON.parse(String(requests[0].init.body));
  assert.equal(body.source, 'capewise');
  assert.equal(body.event.id, 'audit-99');
});

test('ResilientAuditSink retries bounded times and opens circuit breaker on sustained outage', async () => {
  let attempts = 0;
  let nowMs = 1000;
  const failingSink: AuditEventSink = {
    name: 'flaky-siem',
    async send() {
      attempts += 1;
      throw new Error('collector unreachable');
    },
  };

  const resilient = new ResilientAuditSink(failingSink, {
    timeoutMs: 500,
    maxRetries: 1, // 2 attempts per send()
    baseDelayMs: 0,
    failureThreshold: 2,
    resetTimeoutMs: 10_000,
    now: () => nowMs,
    sleep: async () => {},
  });

  // 1st send fails after 2 attempts -> circuit still closed (1 consecutive failure)
  await resilient.send(makeEntry({ id: 'e1' }));
  assert.equal(attempts, 2);
  assert.equal(resilient.getCircuitState(), 'closed');

  // 2nd send fails after 2 attempts -> circuit opens (2 consecutive failures)
  await resilient.send(makeEntry({ id: 'e2' }));
  assert.equal(attempts, 4);
  assert.equal(resilient.getCircuitState(), 'open');

  // 3rd send while open -> skipped immediately without calling inner sink
  await resilient.send(makeEntry({ id: 'e3' }));
  assert.equal(attempts, 4);
  assert.equal(resilient.getStats().droppedCount, 1);

  // Advance clock past resetTimeoutMs -> half_open
  nowMs += 10_001;
  assert.equal(resilient.getCircuitState(), 'half_open');
});

test('ResilientAuditSink enforces strict timeout on hanging SIEM collectors', async () => {
  const hangingSink: AuditEventSink = {
    name: 'slow-siem',
    async send() {
      await new Promise(() => {
        // Never resolves
      });
    },
  };

  const resilient = new ResilientAuditSink(hangingSink, {
    timeoutMs: 25,
    maxRetries: 0,
    failureThreshold: 1,
    sleep: async () => {},
  });

  const started = Date.now();
  await resilient.send(makeEntry());
  const elapsed = Date.now() - started;

  assert.ok(elapsed < 500, `expected timeout < 500ms, got ${elapsed}ms`);
  assert.equal(resilient.getCircuitState(), 'open');
});

test('AuditLogService persists to primary store even when external sink fails asynchronously', async () => {
  const store = new InMemoryAuditLogStore();
  let sinkCalls = 0;
  const brokenSink: AuditEventSink = {
    name: 'broken-sink',
    async send() {
      sinkCalls += 1;
      throw new Error('SIEM HTTP 503');
    },
  };

  const service = new AuditLogService(store, 'test-salt-strong', brokenSink);
  const entry = await service.logEvent({
    tenantId: 'tenant-z',
    action: 'role.change',
    outcome: 'success',
    correlationId: 'corr-role-1',
    actor: { uid: 'admin-1', role: 'tenant_admin', rawIp: '196.25.1.1' },
    resourceType: 'user',
    resourceId: 'user-2',
    metadata: { newRole: 'tenant_admin' },
  });

  // Wait one microtask tick for async fire-and-forget sink dispatch
  await new Promise((r) => setTimeout(r, 15));

  const saved = await store.queryEntries({ tenantId: 'tenant-z' });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].id, entry.id);
  assert.equal(saved[0].correlationId, 'corr-role-1');
  assert.equal(sinkCalls, 1);
});

test('SentryAuditSink forwards high-severity security actions and ignores routine successes', async () => {
  const captured: Array<{ message: string; level: string; tags: Record<string, string>; extra: Record<string, unknown> }> = [];
  const sink = new SentryAuditSink({
    captureMessage: (message, ctx) => {
      captured.push({ message, ...ctx });
    },
  });

  await sink.send(makeEntry({ action: 'auth.rejected', outcome: 'denied', correlationId: 'corr-401' }));
  await sink.send(makeEntry({ action: 'role.change', outcome: 'success', correlationId: 'corr-role' }));
  await sink.send(makeEntry({ action: 'dossier.export', outcome: 'success', correlationId: 'corr-exp' }));
  await sink.send(makeEntry({ action: 'auth.login', outcome: 'success', correlationId: 'corr-ok' }));

  assert.equal(captured.length, 3);
  assert.equal(captured[0].tags.audit_action, 'auth.rejected');
  assert.equal(captured[0].tags.correlation_id, 'corr-401');
  assert.equal(captured[0].level, 'warning');
  assert.equal(captured[1].tags.audit_action, 'role.change');
  assert.equal(captured[2].tags.audit_action, 'dossier.export');
});
