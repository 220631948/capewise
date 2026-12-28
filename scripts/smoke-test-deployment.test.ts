/**
 * ============================================================
 * FILE: scripts/smoke-test-deployment.test.ts
 * PURPOSE:
 *   Offline unit and static-contract tests for smoke-test-deployment.ts,
 *   provision-sentry-alerts.ts, deploy-production.yml fail-fast Sentry gates,
 *   and synthetic-monitor.yml Sentry Crons workflow.
 * ============================================================
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  bundleContainsSentryDsn,
  extractMainBundlePath,
  isExposedSourceMap,
} from './smoke-test-deployment';
import {
  SENTRY_ALERT_RULE_SPECS,
  SENTRY_ORG,
  SENTRY_PROJECT,
  SYNTHETIC_MONITOR_SPEC,
} from './provision-sentry-alerts';

describe('smoke-test-deployment telemetry & sourcemap helpers', () => {
  test('extracts main module bundle path from SPA HTML', () => {
    const html = `<!doctype html><html><head><script type="module" crossorigin src="/assets/index-ABC123.js"></script></head><body><div id="root"></div></body></html>`;
    assert.strictEqual(extractMainBundlePath(html), '/assets/index-ABC123.js');
    assert.strictEqual(extractMainBundlePath('<html><body>No bundle</body></html>'), null);
  });

  test('detects live Sentry ingest DSN inside built SPA JS bundle', () => {
    const withDsn = `const d="https://0123456789abcdef0123456789abcdef@o450000.ingest.us.sentry.io/4512355649060864";`;
    const withoutDsn = `const d="";console.warn("[Sentry] No DSN provided");`;
    assert.strictEqual(bundleContainsSentryDsn(withDsn), true);
    assert.strictEqual(bundleContainsSentryDsn(withoutDsn), false);
  });

  test('identifies exposed source maps vs safe 404 or SPA HTML fallback', () => {
    assert.strictEqual(isExposedSourceMap(404, 'text/plain', 'Not Found'), false);
    assert.strictEqual(isExposedSourceMap(200, 'text/html; charset=utf-8', '<!doctype html><div id="root"></div>'), false);
    assert.strictEqual(
      isExposedSourceMap(200, 'application/json', { version: 3, sources: ['src/main.tsx'], mappings: 'AAAA' }),
      true
    );
    assert.strictEqual(
      isExposedSourceMap(200, 'application/octet-stream', '{"version":3,"sources":["a.ts"],"mappings":"AAAA"}'),
      true
    );
  });
});

describe('observability CI/CD and Sentry alert contracts', () => {
  test('provision-sentry-alerts defines ferdi-fd/capewise Crons monitor and alert rules', () => {
    assert.strictEqual(SENTRY_ORG, 'ferdi-fd');
    assert.strictEqual(SENTRY_PROJECT, 'capewise');
    assert.strictEqual(SYNTHETIC_MONITOR_SPEC.config.schedule_type, 'crontab');
    assert.ok(SENTRY_ALERT_RULE_SPECS.length >= 2);
  });

  test('deploy-production.yml and synthetic-monitor.yml wire fail-fast DSN checks, sourcemap upload, and Crons', () => {
    const repoRoot = process.cwd();
    const deployYml = fs.readFileSync(
      path.join(repoRoot, '.github/workflows/deploy-production.yml'),
      'utf8'
    );
    const monitorYml = fs.readFileSync(
      path.join(repoRoot, '.github/workflows/synthetic-monitor.yml'),
      'utf8'
    );
    const firebaseJson = fs.readFileSync(path.join(repoRoot, 'firebase.json'), 'utf8');

    assert.ok(deployYml.includes('Validate required Sentry telemetry & release secrets (fail-fast)'));
    assert.ok(deployYml.includes('Validate required Sentry SPA & release secrets (fail-fast)'));
    assert.ok(deployYml.includes('sourcemaps upload'));
    assert.ok(deployYml.includes('Strip source maps before Firebase Hosting deploy'));
    assert.ok(deployYml.includes('az webapp config appsettings set'));
    assert.ok(monitorYml.includes('SENTRY_CRON_MONITOR_SLUG'));
    assert.ok(monitorYml.includes('scripts/smoke-test-deployment.ts'));
    assert.ok(firebaseJson.includes('**/*.map'));
  });
});
