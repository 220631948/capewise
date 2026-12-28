/**
 * ============================================================
 * FILE: src/server/__tests__/sentryGates.test.ts
 * PURPOSE:
 *   Regression tests for Sentry DSN production workflow gates,
 *   post-deploy smoke-test SPA DSN verification helpers, and the
 *   custom ESLint rule forbidding direct res.status(500) calls.
 *
 * RESPONSIBILITIES:
 *   - Verify custom-rules/no-direct-status-500 flags direct 500 calls in
 *     server routes while permitting sendSafeError.ts and test files
 *   - Verify extractSpaEntryAssetPath and bundleContainsSentryDsn helpers
 *   - Verify deploy-production.yml fails fast on empty VITE_SENTRY_DSN
 *     for both deploy_azure and deploy_firebase jobs
 *
 * ARCHITECTURE ROLE:
 *   Contract test suite guarding end-to-end Sentry telemetry readiness.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, test } from 'node:test';
import { ESLint } from 'eslint';
import {
  bundleContainsSentryDsn,
  extractSpaEntryAssetPath,
} from '../../../scripts/smoke-test-deployment.ts';

const require = createRequire(import.meta.url);
const localRules = require('../../../eslint-rules/index.cjs');

describe('custom-rules/no-direct-status-500 ESLint rule', () => {
  test('is registered in eslint-rules/index.cjs', () => {
    assert.ok(localRules.rules['no-direct-status-500']);
  });

  test('fails on direct res.status(500) in a server route file', async () => {
    const eslint = new ESLint();
    const results = await eslint.lintText(
      `import type { Request, Response } from 'express';\nexport function handler(_req: Request, res: Response) {\n  return res.status(500).json({ error: 'boom' });\n}\n`,
      { filePath: 'src/server/routes/syntheticTestRoute.ts' }
    );
    const messages = results.flatMap((r) => r.messages);
    assert.ok(
      messages.some((m) => m.ruleId === 'custom-rules/no-direct-status-500' && m.severity === 2),
      `Expected custom-rules/no-direct-status-500 error, got: ${JSON.stringify(messages)}`
    );
  });

  test('fails on direct response.status(500) in server.ts', async () => {
    const eslint = new ESLint();
    const results = await eslint.lintText(
      `export function handler(response: { status: (code: number) => { send: (body: string) => void } }) {\n  response.status(500).send('fail');\n}\n`,
      { filePath: 'server.ts' }
    );
    const messages = results.flatMap((r) => r.messages);
    assert.ok(
      messages.some((m) => m.ruleId === 'custom-rules/no-direct-status-500' && m.severity === 2),
      `Expected custom-rules/no-direct-status-500 error in server.ts, got: ${JSON.stringify(messages)}`
    );
  });

  test('passes on sendSafeError and 4xx responses in server routes', async () => {
    const eslint = new ESLint();
    const results = await eslint.lintText(
      `import type { Request, Response } from 'express';\nimport { sendSafeError } from '../http/sendSafeError.ts';\nexport function handler(_req: Request, res: Response) {\n  if (!_req) return res.status(400).json({ error: 'bad' });\n  return sendSafeError(res, new Error('boom'));\n}\n`,
      { filePath: 'src/server/routes/syntheticOkRoute.ts' }
    );
    const ruleErrors = results
      .flatMap((r) => r.messages)
      .filter((m) => m.ruleId === 'custom-rules/no-direct-status-500');
    assert.equal(ruleErrors.length, 0);
  });

  test('allows res.status(500) inside src/server/http/sendSafeError.ts and test files', async () => {
    const eslint = new ESLint();
    const helperRes = await eslint.lintText(
      `export function send(res: { status: (code: number) => { json: (v: unknown) => void } }) {\n  res.status(500).json({ error: 'ok' });\n}\n`,
      { filePath: 'src/server/http/sendSafeError.ts' }
    );
    const testRes = await eslint.lintText(
      `export function mock(res: { status: (code: number) => { json: (v: unknown) => void } }) {\n  res.status(500).json({ error: 'ok' });\n}\n`,
      { filePath: 'src/server/routes/example.test.ts' }
    );
    const helperErrors = helperRes
      .flatMap((r) => r.messages)
      .filter((m) => m.ruleId === 'custom-rules/no-direct-status-500');
    const testErrors = testRes
      .flatMap((r) => r.messages)
      .filter((m) => m.ruleId === 'custom-rules/no-direct-status-500');
    assert.equal(helperErrors.length, 0);
    assert.equal(testErrors.length, 0);
  });
});

describe('smoke-test-deployment Sentry SPA helpers', () => {
  test('extractSpaEntryAssetPath parses Vite module entry script src', () => {
    const html = `<!doctype html><html><head><script type="module" crossorigin src="/assets/index-GOjNqF0g.js"></script></head><body><div id="root"></div></body></html>`;
    assert.equal(extractSpaEntryAssetPath(html), '/assets/index-GOjNqF0g.js');
    assert.equal(extractSpaEntryAssetPath('<html><body>no module script</body></html>'), null);
  });

  test('bundleContainsSentryDsn detects valid sentry.io DSN and rejects missing DSN', () => {
    const withDsn = `const env = { VITE_SENTRY_DSN: "https://0123456789abcdef0123456789abcdef@o4512355649060864.ingest.us.sentry.io/4512355649060864" };`;
    const withoutDsn = `const env = { MODE: "production", PROD: true };`;
    assert.equal(bundleContainsSentryDsn(withDsn), true);
    assert.equal(bundleContainsSentryDsn(withoutDsn), false);
  });
});

describe('deploy-production.yml VITE_SENTRY_DSN gate', () => {
  test('enforces non-empty VITE_SENTRY_DSN before building in both deploy_azure and deploy_firebase', () => {
    const workflow = readFileSync(
      new URL('../../../.github/workflows/deploy-production.yml', import.meta.url),
      'utf8'
    );
    const azureSection = workflow.slice(
      workflow.indexOf('deploy_azure:'),
      workflow.indexOf('deploy_firebase:')
    );
    const firebaseSection = workflow.slice(
      workflow.indexOf('deploy_firebase:'),
      workflow.indexOf('smoke_test:')
    );
    assert.ok(
      azureSection.includes('Verify VITE_SENTRY_DSN is configured'),
      'deploy_azure must verify VITE_SENTRY_DSN'
    );
    assert.ok(
      azureSection.indexOf('Verify VITE_SENTRY_DSN is configured') <
        azureSection.indexOf('Build production bundles'),
      'deploy_azure DSN check must run before building'
    );
    assert.ok(
      firebaseSection.includes('Verify VITE_SENTRY_DSN is configured'),
      'deploy_firebase must verify VITE_SENTRY_DSN'
    );
    assert.ok(
      firebaseSection.indexOf('Verify VITE_SENTRY_DSN is configured') <
        firebaseSection.indexOf('Build production SPA'),
      'deploy_firebase DSN check must run before building'
    );
  });
});
