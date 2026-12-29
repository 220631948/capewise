/**
 * ============================================================
 * FILE: src/server/http/upstreamResilience.test.ts
 * PURPOSE:
 *   Unit tests for the shared upstream resilience utility covering circuit
 *   breaker state transitions, single-flight coalescing, timeout aborts,
 *   and POPIA-scrubbed Sentry telemetry reporting.
 *
 * RESPONSIBILITIES:
 *   - Verify closed -> open -> half-open -> closed circuit breaker lifecycle
 *   - Verify circuit-open fast failures emit Sentry warnings without calling upstream
 *   - Verify single-flight coalescing deduplicates concurrent identical calls
 *   - Verify timeout enforcement aborts AbortSignal and throws UpstreamTimeoutError
 *   - Verify scrubbed Sentry exception/message tags and secret redaction
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/server/http/upstreamResilience.ts.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SingleFlightCoalescer,
  UpstreamBadResponseError,
  UpstreamCircuitOpenError,
  UpstreamResilienceClient,
  UpstreamTimeoutError,
  type TelemetryCaptureContext,
  type UpstreamTelemetrySink,
} from './upstreamResilience.ts';

interface CapturedTelemetry {
  exceptions: Array<{ err: unknown; context?: TelemetryCaptureContext }>;
  messages: Array<{ message: string; context?: TelemetryCaptureContext }>;
}

function createMockTelemetry(): { sink: UpstreamTelemetrySink; captured: CapturedTelemetry } {
  const captured: CapturedTelemetry = { exceptions: [], messages: [] };
  const sink: UpstreamTelemetrySink = {
    captureException(err, context) {
      captured.exceptions.push({ err, context });
    },
    captureMessage(message, context) {
      captured.messages.push({ message, context });
    },
  };
  return { sink, captured };
}

describe('UpstreamResilienceClient', () => {
  test('opens circuit after failureThreshold, fails fast while open, and recovers via half-open probe', async () => {
    let nowMs = 1_000;
    const { sink, captured } = createMockTelemetry();
    const client = new UpstreamResilienceClient({
      now: () => nowMs,
      defaultCircuitBreaker: { failureThreshold: 2, resetTimeoutMs: 5_000 },
      telemetry: sink,
    });

    let upstreamCalls = 0;

    // 2 consecutive failures open the circuit
    for (let i = 0; i < 2; i++) {
      await assert.rejects(
        () =>
          client.execute(
            { provider: 'test-gis', route: '/api/test', timeoutMs: 500 },
            async () => {
              upstreamCalls += 1;
              throw new Error('upstream down');
            }
          ),
        /upstream down/
      );
    }

    assert.equal(upstreamCalls, 2);
    assert.equal(client.getCircuitBreaker('test-gis').getState('/api/test'), 'open');

    // While open, calls fail fast without invoking upstream
    await assert.rejects(
      () =>
        client.execute(
          { provider: 'test-gis', route: '/api/test', timeoutMs: 500 },
          async () => {
            upstreamCalls += 1;
            return 'should-not-run';
          }
        ),
      (err: unknown) =>
        err instanceof UpstreamCircuitOpenError &&
        err.statusCode === 503 &&
        err.provider === 'test-gis' &&
        err.route === '/api/test'
    );
    assert.equal(upstreamCalls, 2);

    // Advance past cooldown -> half-open probe succeeds -> closed
    nowMs += 5_000;
    const recovered = await client.execute(
      { provider: 'test-gis', route: '/api/test', timeoutMs: 500 },
      async () => {
        upstreamCalls += 1;
        return 'ok';
      }
    );
    assert.equal(recovered, 'ok');
    assert.equal(upstreamCalls, 3);
    assert.equal(client.getCircuitBreaker('test-gis').getState('/api/test'), 'closed');

    // Verify Sentry captured exceptions and circuit transition messages with provider/route tags
    assert.equal(captured.exceptions.length, 2);
    assert.equal(captured.exceptions[0].context?.tags?.provider, 'test-gis');
    assert.equal(captured.exceptions[0].context?.tags?.route, '/api/test');

    const openMsg = captured.messages.find(
      (m) => m.context?.tags?.circuit_event === 'state_transition' && m.context?.tags?.circuit_state === 'open'
    );
    assert.ok(openMsg, 'expected Sentry message on transition to open');
    assert.equal(openMsg.context?.tags?.provider, 'test-gis');
    assert.equal(openMsg.context?.tags?.route, '/api/test');

    const rejectedMsg = captured.messages.find(
      (m) => m.context?.tags?.circuit_event === 'circuit_open_rejected'
    );
    assert.ok(rejectedMsg, 'expected Sentry message on circuit-open fast-fail');
  });

  test('enforces bounded timeouts, aborts AbortSignal, and throws UpstreamTimeoutError (504)', async () => {
    const { sink, captured } = createMockTelemetry();
    const client = new UpstreamResilienceClient({
      defaultCircuitBreaker: { failureThreshold: 3, resetTimeoutMs: 5_000 },
      telemetry: sink,
    });

    let signalAborted = false;
    await assert.rejects(
      () =>
        client.execute(
          { provider: 'slow-api', route: '/api/slow', timeoutMs: 25 },
          (signal) =>
            new Promise((_resolve, reject) => {
              signal.addEventListener('abort', () => {
                signalAborted = true;
                reject(signal.reason);
              });
            })
        ),
      (err: unknown) =>
        err instanceof UpstreamTimeoutError &&
        err.statusCode === 504 &&
        err.provider === 'slow-api'
    );

    assert.equal(signalAborted, true);
    assert.equal(captured.exceptions.length, 1);
    assert.equal(captured.exceptions[0].context?.tags?.failure_kind, 'timeout');
  });

  test('coalesces concurrent identical requests into one upstream call', async () => {
    const { sink } = createMockTelemetry();
    const client = new UpstreamResilienceClient({ telemetry: sink });

    let executions = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const p1 = client.execute(
      { provider: 'geo', route: '/api/geo', timeoutMs: 1_000, coalesceKey: 'key:1' },
      async () => {
        executions += 1;
        await gate;
        return { value: 42 };
      }
    );
    const p2 = client.execute(
      { provider: 'geo', route: '/api/geo', timeoutMs: 1_000, coalesceKey: 'key:1' },
      async () => {
        executions += 1;
        await gate;
        return { value: 99 };
      }
    );

    release();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(executions, 1);
    assert.deepEqual(r1, { value: 42 });
    assert.deepEqual(r2, { value: 42 });
  });

  test('scrubs secrets and POPIA patterns before sending exception messages to Sentry', async () => {
    const { sink, captured } = createMockTelemetry();
    const client = new UpstreamResilienceClient({ telemetry: sink });

    await assert.rejects(
      () =>
        client.execute(
          { provider: 'opencage', route: '/api/geocode/forward', timeoutMs: 500 },
          async () => {
            throw new Error(
              'Request failed with Bearer secret-token-value and email jane.doe@example.com'
            );
          }
        )
    );

    assert.equal(captured.exceptions.length, 1);
    const sentErr = captured.exceptions[0].err as Error;
    assert.doesNotMatch(sentErr.message, /secret-token-value/);
    assert.doesNotMatch(sentErr.message, /jane\.doe@example\.com/);
  });

  test('respects shouldTripCircuit=false while still reporting failure', async () => {
    const { sink, captured } = createMockTelemetry();
    const client = new UpstreamResilienceClient({
      defaultCircuitBreaker: { failureThreshold: 1, resetTimeoutMs: 5_000 },
      telemetry: sink,
    });

    await assert.rejects(
      () =>
        client.execute(
          {
            provider: 'gemini',
            route: '/api/gemini',
            timeoutMs: 500,
            shouldTripCircuit: () => false,
          },
          async () => {
            throw new UpstreamBadResponseError({
              provider: 'gemini',
              route: '/api/gemini',
              clientMessage: 'Quota exceeded',
              failureKind: 'quota',
              upstreamStatus: 429,
            });
          }
        )
    );

    assert.equal(client.getCircuitBreaker('gemini').getState('/api/gemini'), 'closed');
    assert.equal(captured.exceptions.length, 1);
  });

  test('SingleFlightCoalescer cleans up key after settlement so later calls run fresh', async () => {
    const coalescer = new SingleFlightCoalescer();
    let count = 0;

    const first = await coalescer.run('k', async () => ++count);
    const second = await coalescer.run('k', async () => ++count);
    assert.equal(first, 1);
    assert.equal(second, 2);
    assert.equal(coalescer.size, 0);
  });
});
