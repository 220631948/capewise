/**
 * ============================================================
 * FILE: scripts/qa/verify-no-dead-ui-modules.test.mjs
 * PURPOSE:
 *   Positive and negative control tests for the dead-UI reachability gate
 *   (`scripts/qa/verify-no-dead-ui-modules.mjs`). Proves the scanner catches
 *   unreferenced components/pages and honors imports, aliases, dynamic imports,
 *   test path references, and allowlisted shims.
 *
 * RESPONSIBILITIES:
 *   - Assert reachable UI files (static, `@/` alias, dynamic `import()`, barrel) pass
 *   - Assert unreferenced files under `src/components/` and `src/pages/` fail
 *   - Assert unreachable self-referencing islands fail
 *   - Assert allowlisted shims and test string-path references are respected
 *
 * ARCHITECTURE ROLE:
 *   Guard for `npm run qa:dead-ui`; wired into `test:quality`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:os, node:path
 *   - ./verify-no-dead-ui-modules.mjs
 *
 * DATA FLOW: Input: temporary synthetic project trees  Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created with the dead-UI reachability gate.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { findDeadUiModules } from './verify-no-dead-ui-modules.mjs';

function withTempRepo(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'capewise-dead-ui-'));
  try {
    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = join(dir, relPath);
      mkdirSync(dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, content, 'utf8');
    }
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('passes when all UI modules are reachable via static, alias, barrel, and dynamic imports', () => {
  withTempRepo(
    {
      'src/main.tsx': `import App from './App';\nexport default App;\n`,
      'src/App.tsx': `import { Button } from '@/components/ui';\nconst LazyPage = () => import('./pages/HomePage');\nexport { Button, LazyPage };\n`,
      'src/components/ui/index.ts': `export { Button } from './Button';\n`,
      'src/components/ui/Button.tsx': `export const Button = () => null;\n`,
      'src/pages/HomePage.tsx': `export default function HomePage() { return null; }\n`,
    },
    (dir) => {
      const result = findDeadUiModules(dir, { allowlist: new Set() });
      assert.deepEqual(result.deadFiles, []);
      assert.equal(result.checkedCount, 3);
    },
  );
});

test('flags an unreferenced component under src/components/ and an unrouted page under src/pages/', () => {
  withTempRepo(
    {
      'src/main.tsx': `import { LiveCard } from '@/components/LiveCard';\nconsole.log(LiveCard);\n`,
      'src/components/LiveCard.tsx': `export const LiveCard = () => null;\n`,
      'src/components/OrphanWidget.tsx': `export const OrphanWidget = () => null;\n`,
      'src/pages/UnroutedPage.tsx': `export default function UnroutedPage() { return null; }\n`,
    },
    (dir) => {
      const result = findDeadUiModules(dir, { allowlist: new Set() });
      assert.deepEqual(result.deadFiles, [
        'src/components/OrphanWidget.tsx',
        'src/pages/UnroutedPage.tsx',
      ]);
    },
  );
});

test('flags a self-referencing unreachable island', () => {
  withTempRepo(
    {
      'src/main.tsx': `console.log('boot');\n`,
      'src/components/landing/IslandA.tsx': `import { IslandB } from './IslandB';\nexport const IslandA = () => IslandB;\n`,
      'src/components/landing/IslandB.tsx': `import { IslandA } from './IslandA';\nexport const IslandB = () => IslandA;\n`,
    },
    (dir) => {
      const result = findDeadUiModules(dir, { allowlist: new Set() });
      assert.deepEqual(result.deadFiles, [
        'src/components/landing/IslandA.tsx',
        'src/components/landing/IslandB.tsx',
      ]);
    },
  );
});

test('respects allowlisted deprecated shims and test string-path references', () => {
  withTempRepo(
    {
      'src/main.tsx': `console.log('boot');\n`,
      'src/components/map/BaseMapToggle.tsx': `/** @deprecated */\nexport const BaseMapToggle = () => null;\n`,
      'src/components/property/RatesScorecard.tsx': `export const RatesScorecard = () => null;\n`,
      'scripts/static.test.ts': `const src = 'src/components/property/RatesScorecard.tsx';\nconsole.log(src);\n`,
    },
    (dir) => {
      const result = findDeadUiModules(dir);
      assert.deepEqual(result.deadFiles, []);
      assert.equal(result.allowlistedCount, 1);
    },
  );
});

test('extracts dynamic imports inside export const declarations followed by a later static import', () => {
  withTempRepo(
    {
      'src/main.tsx': `import { LazyPanel } from './pages/lazyRegistry';\nconsole.log(LazyPanel);\n`,
      'src/pages/lazyRegistry.ts': [
        `import { lazy } from 'react';`,
        `export const LazyPanel = lazy(() => import('@/components/LazyPanel').then((m) => ({ default: m.LazyPanel })));`,
        `import React from 'react';`,
        `export const Stub: React.FC = () => null;`,
      ].join('\n'),
      'src/components/LazyPanel.tsx': `export const LazyPanel = () => null;\n`,
    },
    (dir) => {
      const result = findDeadUiModules(dir, { allowlist: new Set() });
      assert.deepEqual(result.deadFiles, []);
      assert.equal(result.checkedCount, 2);
    },
  );
});
