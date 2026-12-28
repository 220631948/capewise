/**
 * ============================================================
 * FILE: scripts/qa/verify-non-ui-reachability.test.mjs
 * PURPOSE:
 *   Unit tests for the non-UI + UI AST reachability gate
 *   (`scripts/qa/verify-non-ui-reachability.mjs`).
 *
 * RESPONSIBILITIES:
 *   - Verify the live repository passes with zero unreachable non-UI and UI files
 *   - Enforce a shrinking MAX_UI_ALLOWLIST_SIZE ratchet upper bound on UI_ALLOWLIST
 *   - Verify stale allowlist entries fail closed (missing or already-reachable)
 *   - Verify synthetic unreachable UI and non-UI modules fail closed (both
 *     programmatically and via CLI exit code)
 *   - Verify static and dynamic imports from canonical entry points (`src/main.tsx`,
 *     `src/entry-server.tsx`) mark UI modules as reachable
 *
 * ARCHITECTURE ROLE:
 *   Discovered automatically by `npm run test:discover` to guard `npm run qa:reachability`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:os, node:path, node:url
 *   - ./verify-non-ui-reachability.mjs
 *
 * DATA FLOW:
 *   Input:  live repository root + temporary synthetic fixture repositories
 *   Output: pass/fail assertions via node:test
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created alongside UI reachability gate extension and removal
 *     of 55 dead UI files.
 *   - 2026-12-25: Converted exact UI_ALLOWLIST size check (12) to a shrinking
 *     MAX_UI_ALLOWLIST_SIZE upper-bound ratchet to support staged domain pruning.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ENTRY_POINTS,
  UI_ALLOWLIST,
  checkReachability,
} from './verify-non-ui-reachability.mjs';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const SCRIPT_PATH = path.resolve(path.dirname(__filename), 'verify-non-ui-reachability.mjs');

/**
 * Shrinking upper-bound ratchet for UI_ALLOWLIST.
 * Lower this constant in each domain cleanup batch as orphaned UI modules are
 * deleted. Never raise this bound or add new paths to UI_ALLOWLIST.
 */
const MAX_UI_ALLOWLIST_SIZE = 1;

function writeFixtureFile(rootDir, relPath, content) {
  const absPath = path.join(rootDir, relPath);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, content, 'utf8');
}

function withTempRepo(fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capewise-reachability-'));
  try {
    return fn(tmpDir);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

describe('verify-non-ui-reachability (non-UI + UI gate)', () => {
  test('includes all six canonical production entry points', () => {
    for (const entry of [
      'src/main.tsx',
      'src/entry-server.tsx',
      'server.ts',
      'vite.config.ts',
      'functions/src/index.ts',
      'bin/capewise-mcp.ts',
    ]) {
      assert.ok(ENTRY_POINTS.includes(entry), `Expected ENTRY_POINTS to include ${entry}`);
    }
  });

  test('passes on the live repository with zero unreachable non-UI and UI modules', () => {
    const result = checkReachability(REPO_ROOT);
    assert.deepEqual(
      result.unreachable,
      [],
      `Unexpected unreachable non-UI modules: ${result.unreachable.join(', ')}`,
    );
    assert.deepEqual(
      result.uiUnreachable,
      [],
      `Unexpected unreachable UI modules: ${result.uiUnreachable.join(', ')}`,
    );
    assert.ok(result.uiCandidateCount > 0, 'Expected UI modules to be scanned');
    assert.deepEqual(
      result.staleAllowlisted,
      [],
      `Unexpected stale allowlist entries: ${result.staleAllowlisted.map((e) => `${e.file} (${e.reason})`).join(', ')}`,
    );
    assert.ok(
      result.uiAllowlisted.length <= MAX_UI_ALLOWLIST_SIZE,
      `Expected at most ${MAX_UI_ALLOWLIST_SIZE} allowlisted UI files, got ${result.uiAllowlisted.length}`,
    );
    assert.equal(
      result.uiAllowlisted.length,
      UI_ALLOWLIST.size,
      'Every UI_ALLOWLIST entry must correspond to a live unreachable UI module',
    );
  });

  test('UI_ALLOWLIST is strictly bounded by MAX_UI_ALLOWLIST_SIZE with existing files and documented reasons', () => {
    assert.ok(
      UI_ALLOWLIST.size <= MAX_UI_ALLOWLIST_SIZE,
      `UI_ALLOWLIST.size (${UI_ALLOWLIST.size}) must not exceed MAX_UI_ALLOWLIST_SIZE (${MAX_UI_ALLOWLIST_SIZE})`,
    );
    for (const [relPath, reason] of UI_ALLOWLIST.entries()) {
      assert.ok(
        typeof reason === 'string' && reason.trim().length > 0,
        `Missing allowlist reason for ${relPath}`,
      );
      assert.ok(
        fs.existsSync(path.join(REPO_ROOT, relPath)),
        `Allowlisted UI file does not exist on disk: ${relPath}`,
      );
    }
  });

  test('fails closed when an allowlisted entry is stale (missing on disk or already reachable)', () => {
    withTempRepo((tmpDir) => {
      writeFixtureFile(
        tmpDir,
        'src/main.tsx',
        "import { helper } from './utils/liveHelper';\nconsole.log(helper);\n",
      );
      writeFixtureFile(tmpDir, 'src/utils/liveHelper.ts', 'export const helper = 1;\n');

      const staleMap = new Map([
        ['src/utils/missing.ts', 'Removed module still listed'],
        ['src/utils/liveHelper.ts', 'Module is already reachable from entry point'],
      ]);
      const result = checkReachability(tmpDir, staleMap);
      assert.ok(
        result.staleAllowlisted.some(
          (entry) => entry.file === 'src/utils/missing.ts' && entry.reason === 'missing',
        ),
        'Expected missing allowlist entry to be flagged as stale',
      );
      assert.ok(
        result.staleAllowlisted.some(
          (entry) =>
            entry.file === 'src/utils/liveHelper.ts' && entry.reason === 'already-reachable',
        ),
        'Expected already-reachable allowlist entry to be flagged as stale',
      );
    });
  });

  test('fails closed when a synthetic unreachable UI component is added under src/components/', () => {
    withTempRepo((tmpDir) => {
      writeFixtureFile(
        tmpDir,
        'src/main.tsx',
        "import { LiveWidget } from '@/components/LiveWidget';\nconsole.log(LiveWidget);\n",
      );
      writeFixtureFile(tmpDir, 'src/components/LiveWidget.tsx', 'export const LiveWidget = () => null;\n');
      writeFixtureFile(
        tmpDir,
        'src/components/OrphanedWidget.tsx',
        'export const OrphanedWidget = () => null;\n',
      );

      const result = checkReachability(tmpDir);
      assert.deepEqual(result.unreachable, []);
      assert.deepEqual(result.uiUnreachable, ['src/components/OrphanedWidget.tsx']);

      const cli = spawnSync(process.execPath, [SCRIPT_PATH], {
        cwd: tmpDir,
        encoding: 'utf8',
      });
      assert.equal(cli.status, 1, 'CLI must exit 1 on unreachable UI component');
      assert.match(cli.stderr, /unreachable UI module\(s\)/);
      assert.match(cli.stderr, /src\/components\/OrphanedWidget\.tsx/);
    });
  });

  test('marks UI modules in components, pages, and layouts reachable via static and dynamic imports', () => {
    withTempRepo((tmpDir) => {
      writeFixtureFile(
        tmpDir,
        'src/main.tsx',
        [
          "import { AppShell } from './layouts/AppShell';",
          "const loadPage = () => import('./pages/HomePage');",
          'console.log(AppShell, loadPage);',
        ].join('\n'),
      );
      writeFixtureFile(
        tmpDir,
        'src/entry-server.tsx',
        "import { ServerBadge } from '@/components/ServerBadge';\nexport const ssr = ServerBadge;\n",
      );
      writeFixtureFile(tmpDir, 'src/layouts/AppShell.tsx', 'export const AppShell = () => null;\n');
      writeFixtureFile(tmpDir, 'src/pages/HomePage.tsx', 'export const HomePage = () => null;\n');
      writeFixtureFile(tmpDir, 'src/components/ServerBadge.tsx', 'export const ServerBadge = () => null;\n');
      // Test files and shared src/test/ helpers must be ignored as candidates
      writeFixtureFile(
        tmpDir,
        'src/test/jsdomHarness.ts',
        'export const withJsdom = () => {};\n',
      );
      writeFixtureFile(
        tmpDir,
        'src/components/__tests__/ServerBadge.unit.test.tsx',
        "import { ServerBadge } from '../ServerBadge';\nconsole.log(ServerBadge);\n",
      );

      const result = checkReachability(tmpDir);
      assert.deepEqual(result.unreachable, []);
      assert.deepEqual(result.uiUnreachable, []);
      assert.equal(result.uiCandidateCount, 3);
    });
  });

  test('still flags unreachable non-UI modules alongside UI checks', () => {
    withTempRepo((tmpDir) => {
      writeFixtureFile(tmpDir, 'src/main.tsx', 'export const boot = true;\n');
      writeFixtureFile(tmpDir, 'src/utils/deadHelper.ts', 'export const dead = 1;\n');
      writeFixtureFile(tmpDir, 'src/pages/DeadPage.tsx', 'export const DeadPage = () => null;\n');

      const result = checkReachability(tmpDir);
      assert.deepEqual(result.unreachable, ['src/utils/deadHelper.ts']);
      assert.deepEqual(result.uiUnreachable, ['src/pages/DeadPage.tsx']);
    });
  });
});
