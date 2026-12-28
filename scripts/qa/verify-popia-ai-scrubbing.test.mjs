/**
 * ============================================================
 * FILE: scripts/qa/verify-popia-ai-scrubbing.test.mjs
 * PURPOSE:
 *   Unit tests for scripts/qa/verify-popia-ai-scrubbing.mjs. Verifies that
 *   the static POPIA CI gate fails on synthetic unscrubbed generateContent /
 *   generateContentStream fixtures across src/, server.ts, and functions/src/,
 *   blocks safeUserId interpolation in Cloud Functions, and passes on the
 *   remediated live repository.
 *
 * RESPONSIBILITIES:
 *   - Test synthetic unscrubbed generateContent fixture fails
 *   - Test synthetic unscrubbed generateContentStream fixture fails
 *   - Test synthetic unscrubbed Cloud Function fixture fails
 *   - Test synthetic safeUserId prompt interpolation in functions/src/gisAgent.ts fails
 *   - Test synthetic scrubbed fixture passes
 *   - Test the real repository passes verifyPopiaAiScrubbing()
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered test suite executed under npm run test:all.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:os, node:path
 *   - ./verify-popia-ai-scrubbing.mjs
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created regression tests for static POPIA AI scrubbing gate.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  inspectSourceForPopiaScrubbing,
  verifyPopiaAiScrubbing,
} from './verify-popia-ai-scrubbing.mjs';

function withTempRepo(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'capewise-popia-gate-'));
  try {
    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = join(dir, relPath);
      mkdirSync(join(fullPath, '..'), { recursive: true });
      writeFileSync(fullPath, content, 'utf8');
    }
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('verifyPopiaAiScrubbing fails on a synthetic unscrubbed generateContent fixture in src/', () => {
  const report = withTempRepo(
    {
      'src/server/routes/leakyRoute.ts': `
        export async function run(ai: any, prompt: string) {
          return ai.models.generateContent({ model: 'gemini-2.5-flash', contents: prompt });
        }
      `,
    },
    (dir) => verifyPopiaAiScrubbing(dir),
  );

  assert.equal(report.ok, false);
  assert.equal(report.violations.length, 1);
  assert.match(report.violations[0], /leakyRoute\.ts/);
});

test('verifyPopiaAiScrubbing fails on a synthetic unscrubbed generateContentStream fixture', () => {
  const report = withTempRepo(
    {
      'src/lib/leakyStream.ts': `
        export async function stream(model: any, prompt: string) {
          return model.generateContentStream(prompt);
        }
      `,
    },
    (dir) => verifyPopiaAiScrubbing(dir),
  );

  assert.equal(report.ok, false);
  assert.equal(report.violations.length, 1);
  assert.match(report.violations[0], /leakyStream\.ts/);
});

test('verifyPopiaAiScrubbing fails on unscrubbed Cloud Functions and server.ts call sites', () => {
  const report = withTempRepo(
    {
      'server.ts': `
        async function callAi(ai: any, query: string) {
          return ai.models.generateContent({ model: 'gemini-2.5-flash', contents: query });
        }
      `,
      'functions/src/leakyFn.ts': `
        export async function handler(ai: any, query: string) {
          return ai.models.generateContent({ model: 'gemini-3-flash-preview', contents: query });
        }
      `,
    },
    (dir) => verifyPopiaAiScrubbing(dir),
  );

  assert.equal(report.ok, false);
  assert.equal(report.violations.length, 2);
  assert.ok(report.violations.some((v) => v.includes('server.ts')));
  assert.ok(report.violations.some((v) => v.includes('functions/src/leakyFn.ts')));
});

test('verifyPopiaAiScrubbing blocks safeUserId interpolation in functions/src/gisAgent.ts', () => {
  const result = inspectSourceForPopiaScrubbing(
    'functions/src/gisAgent.ts',
    `
      const scrubbed = scrubPopiaText(safeQuery);
      await deps.generateContent(\`Analyze "\${scrubbed}" from user \${safeUserId}\`);
    `,
  );

  assert.equal(result.violations.length, 1);
  assert.match(result.violations[0], /safeUserId/);
});

test('verifyPopiaAiScrubbing passes on scrubbed fixtures and ignores comments/tests', () => {
  const report = withTempRepo(
    {
      'src/server/routes/safeRoute.ts': `
        import { scrubPopiaText, SERVER_POPIA_PROFILE } from '../../utils/popiaScrubber';
        export async function run(ai: any, prompt: string) {
          const safe = scrubPopiaText(prompt, SERVER_POPIA_PROFILE);
          return ai.models.generateContent({ model: 'gemini-2.5-flash', contents: safe });
        }
      `,
      'src/server/routes/safeRoute.test.ts': `
        // Test fixtures may call generateContent directly without scrubbing.
        ai.models.generateContent({ contents: 'test' });
      `,
      'src/docsCommentOnly.ts': `
        // Never call ai.models.generateContent(prompt) without scrubbing.
        export const ok = true;
      `,
    },
    (dir) => verifyPopiaAiScrubbing(dir),
  );

  assert.equal(report.ok, true);
  assert.equal(report.violations.length, 0);
  assert.equal(report.checkedCallSites.length, 1);
});

test('verifyPopiaAiScrubbing passes on the remediated live repository', () => {
  const report = verifyPopiaAiScrubbing();
  assert.equal(report.ok, true, `Unexpected POPIA AI gate violations:\n${report.violations.join('\n')}`);
  assert.ok(report.checkedCallSites.length >= 6, 'Expected at least 6 remediated AI call-site files');
});
