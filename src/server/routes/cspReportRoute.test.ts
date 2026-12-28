/**
 * ============================================================
 * FILE: src/server/routes/cspReportRoute.test.ts
 * PURPOSE:
 *   HTTP integration and unit tests for POST /api/csp-report.
 *   Verifies MIME parsing (`application/csp-report`, `application/reports+json`,
 *   `application/json`), scrubbing, structured logging, Sentry forwarding,
 *   malformed payload rejection (400), size-cap enforcement (413), and
 *   rate limiting (429).
 *
 * RESPONSIBILITIES:
 *   - Assert HTTP 204 empty responses for all three supported content types
 *   - Assert query strings, fragments, browser extensions, and secrets/PII are
 *     scrubbed before logging and Sentry capture
 *   - Assert Sentry disabled or throwing never blocks HTTP 204
 *   - Assert HTTP 400 on malformed JSON, primitives, empty objects, and empty arrays
 *   - Assert HTTP 413 on payloads exceeding the 16kb route body cap
 *   - Assert HTTP 429 when express-rate-limit triggers
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered server route test suite run by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - createTestServer(): mounts registerCspReportRoute on an isolated Express app
 *   - End-to-end HTTP assertions over node:http + fetch
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http
 *   - express, express-rate-limit
 *   - ./cspReportRoute.ts
 *
 * DATA FLOW:
 *   Input: synthetic HTTP POST /api/csp-report requests
 *   Output: HTTP status, response body, captured warn logs, and mock Sentry calls
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite for POST /api/csp-report.
 * ============================================================
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import express, { type ErrorRequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  registerCspReportRoute,
  sanitizeCspUri,
  type CspReportRouteDependencies,
  type CspSentryScopeLike,
} from './cspReportRoute.ts';

interface CapturedSentryEvent {
  message: string;
  level?: string;
  tags: Record<string, string>;
  extras: Record<string, unknown>;
}

const bodyParserErrorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  const type = (err as { type?: string })?.type;
  if (type === 'entity.too.large') {
    res.status(413).json({ error: 'payload_too_large' });
    return;
  }
  if (type === 'entity.parse.failed' || type === 'entity.verify.failed') {
    res.status(400).json({ error: 'invalid_json' });
    return;
  }
  res.status(500).json({ error: 'internal_error' });
};

async function withTestServer(
  deps: CspReportRouteDependencies,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  registerCspReportRoute(app, deps);
  app.use(bodyParserErrorHandler);

  const srv = http.createServer(app);
  srv.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const { port } = srv.address() as { port: number };
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

test('accepts application/csp-report, scrubs fields, logs once, and forwards to Sentry', async () => {
  const warnCalls: unknown[][] = [];
  const sentryEvents: CapturedSentryEvent[] = [];

  const deps: CspReportRouteDependencies = {
    logger: {
      warn: (...args: unknown[]) => {
        warnCalls.push(args);
      },
    },
    sentry: {
      isEnabled: () => true,
      withScope: (callback) => {
        const tags: Record<string, string> = {};
        const extras: Record<string, unknown> = {};
        const scope: CspSentryScopeLike = {
          setTag: (k, v) => { tags[k] = v; },
          setExtra: (k, v) => { extras[k] = v; },
        };
        callback(scope);
        if (sentryEvents.length > 0) {
          sentryEvents[sentryEvents.length - 1].tags = tags;
          sentryEvents[sentryEvents.length - 1].extras = extras;
        }
      },
      captureMessage: (message, level) => {
        sentryEvents.push({ message, level, tags: {}, extras: {} });
      },
    },
  };

  await withTestServer(deps, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/csp-report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/csp-report; charset=utf-8' },
      body: JSON.stringify({
        'csp-report': {
          'document-uri': 'https://capewise-fd-dev.web.app/app/map?token=secret123&email=user@example.com#section',
          'violated-directive': 'script-src Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
          'effective-directive': 'script-src',
          'blocked-uri': 'chrome-extension://abcdefghijklmnop/inject.js?apiKey=123',
          'source-file': 'https://capewise-fd-dev.web.app/assets/index.js?v=1',
          'line-number': 42,
          'column-number': 7,
          disposition: 'enforce',
        },
      }),
    });

    assert.equal(res.status, 204);
    assert.equal(await res.text(), '');
  });

  assert.equal(warnCalls.length, 1, 'should emit a single structured console.warn line');
  assert.equal(warnCalls[0][0], '[CSP_REPORT]');
  const logged = JSON.parse(String(warnCalls[0][1])) as {
    reportCount: number;
    primary: Record<string, unknown>;
  };
  assert.equal(logged.reportCount, 1);
  assert.equal(logged.primary.documentUri, 'https://capewise-fd-dev.web.app/app/map');
  assert.equal(logged.primary.blockedUri, 'chrome-extension://[redacted]');
  assert.equal(logged.primary.sourceFile, 'https://capewise-fd-dev.web.app/assets/index.js');
  assert.equal(logged.primary.effectiveDirective, 'script-src');
  assert.equal(logged.primary.lineNumber, 42);
  assert.equal(logged.primary.columnNumber, 7);
  assert.equal(logged.primary.disposition, 'enforce');
  assert.ok(
    !String(logged.primary.violatedDirective).includes('eyJhbGciOiJIUzI1NiJ9'),
    'bearer tokens must be scrubbed from directive text',
  );
  assert.ok(!String(warnCalls[0][1]).includes('secret123'), 'query strings must not appear in logs');
  assert.ok(!String(warnCalls[0][1]).includes('abcdefghijklmnop'), 'extension IDs must not appear in logs');

  assert.equal(sentryEvents.length, 1);
  assert.equal(sentryEvents[0].level, 'warning');
  assert.equal(sentryEvents[0].message, 'CSP violation: script-src');
  assert.equal(sentryEvents[0].tags['csp.directive'], 'script-src');
  assert.equal(sentryEvents[0].tags['csp.disposition'], 'enforce');
  assert.equal(sentryEvents[0].extras['csp.reportCount'], 1);
});

test('accepts application/reports+json Reporting API arrays and application/json payloads', async () => {
  const warnCalls: unknown[][] = [];
  const deps: CspReportRouteDependencies = {
    logger: { warn: (...args: unknown[]) => { warnCalls.push(args); } },
    sentry: {
      isEnabled: () => false,
      withScope: () => { throw new Error('should not be called when disabled'); },
      captureMessage: () => { throw new Error('should not be called when disabled'); },
    },
  };

  await withTestServer(deps, async (baseUrl) => {
    const reportingRes = await fetch(`${baseUrl}/api/csp-report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/reports+json' },
      body: JSON.stringify([
        {
          type: 'csp-violation',
          url: 'https://capewise-fd-dev.web.app/dashboard?session=abc',
          body: {
            documentURL: 'https://capewise-fd-dev.web.app/dashboard?session=abc',
            effectiveDirective: 'img-src',
            blockedURL: 'https://untrusted.example/pixel.png?id=99',
            sourceFile: 'https://capewise-fd-dev.web.app/app.js?hash=xyz',
            lineNumber: 12,
            columnNumber: 3,
            disposition: 'report',
          },
        },
      ]),
    });
    assert.equal(reportingRes.status, 204);
    assert.equal(await reportingRes.text(), '');

    const jsonRes = await fetch(`${baseUrl}/api/csp-report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        'csp-report': {
          'document-uri': 'https://capewise-fd-dev.web.app/',
          'violated-directive': 'style-src',
          'blocked-uri': 'inline',
        },
      }),
    });
    assert.equal(jsonRes.status, 204);
    assert.equal(await jsonRes.text(), '');
  });

  assert.equal(warnCalls.length, 2);
  const firstPayload = JSON.parse(String(warnCalls[0][1])) as { primary: Record<string, unknown> };
  assert.equal(firstPayload.primary.documentUri, 'https://capewise-fd-dev.web.app/dashboard');
  assert.equal(firstPayload.primary.blockedUri, 'https://untrusted.example/pixel.png');
  assert.equal(firstPayload.primary.effectiveDirective, 'img-src');
});

test('Sentry errors never block HTTP 204 response', async () => {
  const deps: CspReportRouteDependencies = {
    logger: { warn: () => {} },
    sentry: {
      isEnabled: () => true,
      withScope: () => { throw new Error('Sentry transport failure'); },
      captureMessage: () => { throw new Error('Sentry capture failure'); },
    },
  };

  await withTestServer(deps, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/csp-report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/csp-report' },
      body: JSON.stringify({
        'csp-report': {
          'document-uri': 'https://capewise-fd-dev.web.app/',
          'violated-directive': 'script-src',
          'blocked-uri': 'https://evil.example/x.js',
        },
      }),
    });
    assert.equal(res.status, 204);
  });
});

test('rejects malformed JSON and non-object/empty payloads with HTTP 400', async () => {
  const deps: CspReportRouteDependencies = {
    logger: { warn: () => {} },
    sentry: {
      isEnabled: () => false,
      withScope: () => {},
      captureMessage: () => {},
    },
  };

  await withTestServer(deps, async (baseUrl) => {
    const invalidBodies = [
      '{not-valid-json',
      'null',
      '"just a string"',
      '12345',
      '{}',
      '[]',
      JSON.stringify({ 'csp-report': 'not-an-object' }),
      JSON.stringify({ unrelated: 'field' }),
    ];

    for (const body of invalidBodies) {
      const res = await fetch(`${baseUrl}/api/csp-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/csp-report' },
        body,
      });
      assert.equal(res.status, 400, `expected HTTP 400 for body: ${body}`);
    }
  });
});

test('rejects oversized payloads above 16kb with HTTP 413', async () => {
  const deps: CspReportRouteDependencies = {
    logger: { warn: () => {} },
    sentry: {
      isEnabled: () => false,
      withScope: () => {},
      captureMessage: () => {},
    },
  };

  await withTestServer(deps, async (baseUrl) => {
    const oversizedPayload = JSON.stringify({
      'csp-report': {
        'document-uri': 'https://capewise-fd-dev.web.app/',
        'violated-directive': 'script-src',
        'blocked-uri': `https://evil.example/${'a'.repeat(20 * 1024)}`,
      },
    });

    const res = await fetch(`${baseUrl}/api/csp-report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/csp-report' },
      body: oversizedPayload,
    });
    assert.equal(res.status, 413);
  });
});

test('enforces rate limit with HTTP 429 when limiter threshold is exceeded', async () => {
  const limiter = rateLimit({
    windowMs: 60 * 1000,
    max: 2,
    message: { error: 'rate_limited', detail: 'Too many CSP reports, try again later.' },
    validate: { trustProxy: false, forwardedHeader: false },
  });

  const deps: CspReportRouteDependencies = {
    limiter,
    logger: { warn: () => {} },
    sentry: {
      isEnabled: () => false,
      withScope: () => {},
      captureMessage: () => {},
    },
  };

  await withTestServer(deps, async (baseUrl) => {
    const validBody = JSON.stringify({
      'csp-report': {
        'document-uri': 'https://capewise-fd-dev.web.app/',
        'violated-directive': 'script-src',
        'blocked-uri': 'https://evil.example/a.js',
      },
    });

    const r1 = await fetch(`${baseUrl}/api/csp-report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/csp-report' },
      body: validBody,
    });
    const r2 = await fetch(`${baseUrl}/api/csp-report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/csp-report' },
      body: validBody,
    });
    const r3 = await fetch(`${baseUrl}/api/csp-report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/csp-report' },
      body: validBody,
    });

    assert.equal(r1.status, 204);
    assert.equal(r2.status, 204);
    assert.equal(r3.status, 429);
  });
});

test('sanitizeCspUri strips browser extensions, data payloads, credentials, and query strings', () => {
  assert.equal(
    sanitizeCspUri('https://user:pass@capewise-fd-dev.web.app/app/map?token=xyz#hash'),
    'https://capewise-fd-dev.web.app/app/map',
  );
  assert.equal(
    sanitizeCspUri('moz-extension://1234-5678/content.js?foo=bar'),
    'moz-extension://[redacted]',
  );
  assert.equal(
    sanitizeCspUri('data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=='),
    'data:[redacted]',
  );
  assert.equal(sanitizeCspUri('inline'), 'inline');
});
