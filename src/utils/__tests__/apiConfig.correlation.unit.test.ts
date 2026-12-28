/**
 * ============================================================
 * FILE: src/utils/__tests__/apiConfig.correlation.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying distributed correlation headers (`x-request-id`,
 *   W3C `traceparent`, Sentry `sentry-trace`, and `baggage`) attached by
 *   `attachCorrelationHeaders` and `traceparentFromSentryTrace` in
 *   src/utils/apiConfig.ts while preserving existing Authorization headers.
 * ============================================================
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  attachCorrelationHeaders,
  traceparentFromSentryTrace,
} from '../apiConfig';

describe('apiConfig correlation header propagation', () => {
  test('derives W3C traceparent from sentry-trace header', () => {
    assert.strictEqual(
      traceparentFromSentryTrace('4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-1'),
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
    );
    assert.strictEqual(
      traceparentFromSentryTrace('4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-0'),
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00'
    );
    assert.strictEqual(traceparentFromSentryTrace('malformed'), null);
  });

  test('attaches x-request-id, sentry-trace, baggage, and traceparent while preserving Authorization', () => {
    const headers = new Headers({
      Authorization: 'Bearer test-firebase-id-token',
    });

    attachCorrelationHeaders(headers, () => ({
      'sentry-trace': '4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-1',
      baggage: 'sentry-environment=production,sentry-release=capewise@abc1234',
    }));

    assert.strictEqual(headers.get('Authorization'), 'Bearer test-firebase-id-token');
    assert.ok(headers.get('x-request-id'), 'x-request-id must be generated');
    assert.strictEqual(
      headers.get('sentry-trace'),
      '4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-1'
    );
    assert.strictEqual(
      headers.get('baggage'),
      'sentry-environment=production,sentry-release=capewise@abc1234'
    );
    assert.strictEqual(
      headers.get('traceparent'),
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
    );
  });

  test('preserves caller-supplied x-request-id and falls back to generated W3C traceparent when Sentry trace is unavailable', () => {
    const headers = new Headers({
      'x-request-id': 'caller-req-999',
    });

    attachCorrelationHeaders(headers, () => ({}));

    assert.strictEqual(headers.get('x-request-id'), 'caller-req-999');
    assert.match(
      headers.get('traceparent') ?? '',
      /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/
    );
  });
});
