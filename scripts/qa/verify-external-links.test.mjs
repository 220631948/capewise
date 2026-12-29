/**
 * ============================================================
 * FILE: scripts/qa/verify-external-links.test.mjs
 * PURPOSE:
 *   Static accessibility regression test for the custom ESLint rule
 *   `require-external-link-a11y`, the shared `InlineLink` primitive
 *   contract, and repo-wide external/repeated link hygiene.
 *
 * RESPONSIBILITIES:
 *   - Verify `require-external-link-a11y` flags raw `target="_blank"`
 *     anchors without an accessible new-tab cue and unhidden
 *     `<ExternalLink>` icons inside links.
 *   - Verify `require-external-link-a11y` allows `InlineLink`,
 *     explicit `sr-only` / `aria-label` new-tab cues, and
 *     `<ExternalLink aria-hidden="true" />`.
 *   - Verify `src/components/ui/InlineLink.tsx` supports `external`,
 *     `showExternalIcon`, `itemContext`, and `variant` props.
 *   - Verify zero raw `target="_blank"` anchors remain in non-test
 *     `src/` files outside `InlineLink.tsx`, and all 6 repeated generic
 *     link sites pass `itemContext`.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` to prevent regressions against
 *   WCAG 2.2 SC 2.4.4, SC 2.5.3, SC 1.1.1, and Technique G201.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Linter } from 'eslint';
import tsParser from '@typescript-eslint/parser';

const require = createRequire(import.meta.url);
const rule = require('../../eslint-rules/require-external-link-a11y.cjs');

function lintTsx(code) {
  const linter = new Linter({ configType: 'flat' });
  return linter.verify(
    code,
    [
      {
        files: ['**/*.tsx'],
        languageOptions: {
          parser: tsParser,
          parserOptions: {
            ecmaFeatures: { jsx: true },
          },
        },
        plugins: {
          'custom-rules': {
            rules: {
              'require-external-link-a11y': rule,
            },
          },
        },
        rules: {
          'custom-rules/require-external-link-a11y': 'error',
        },
      },
    ],
    'TestComponent.tsx'
  );
}

function collectSourceFiles(dir, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      collectSourceFiles(fullPath, results);
    } else if (
      /\.(ts|tsx)$/.test(entry.name) &&
      !entry.name.includes('.test.') &&
      !entry.name.includes('.spec.')
    ) {
      results.push(fullPath);
    }
  }
  return results;
}

test('require-external-link-a11y flags raw target="_blank" without cue and unhidden ExternalLink icons', () => {
  const invalidCases = [
    {
      code: 'const A = () => <a href="https://example.com" target="_blank" rel="noopener noreferrer">Docs</a>;',
      expectedCount: 1,
    },
    {
      code: 'const B = () => <Link to="/docs" target="_blank">Docs</Link>;',
      expectedCount: 1,
    },
    {
      code: 'const C = () => <a href="https://example.com">Docs <ExternalLink className="w-3 h-3" /></a>;',
      expectedCount: 1,
    },
    {
      code: 'const D = () => <InlineLink href="https://example.com" external>Docs <ExternalLink className="w-3 h-3" /></InlineLink>;',
      expectedCount: 1,
    },
    {
      code: 'const E = () => <a href="https://example.com" target="_blank" rel="noopener noreferrer">Terms <ExternalLink className="w-3 h-3" /></a>;',
      expectedCount: 2,
    },
  ];

  for (const { code, expectedCount } of invalidCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      expectedCount,
      `Expected ${expectedCount} lint error(s) for: ${code}, got ${JSON.stringify(messages)}`
    );
    for (const msg of messages) {
      assert.equal(msg.ruleId, 'custom-rules/require-external-link-a11y');
    }
  }
});

test('require-external-link-a11y allows InlineLink, explicit sr-only/aria-label cues, and aria-hidden ExternalLink icons', () => {
  const validCases = [
    'const A = () => <InlineLink href="https://example.com" external showExternalIcon>Docs</InlineLink>;',
    'const B = () => <InlineLink href="https://example.com" target="_blank" variant="plain"><ExternalLink aria-hidden="true" /> Docs</InlineLink>;',
    'const C = () => <a href="https://example.com" target="_blank" rel="noopener noreferrer">Docs <span className="sr-only"> (opens in new tab)</span></a>;',
    'const D = () => <a href="https://example.com" target="_blank" rel="noopener noreferrer" aria-label="Docs (opens in new tab)">Docs</a>;',
    'const E = () => <button type="button"><ExternalLink className="w-4 h-4" /> Open</button>;',
  ];

  for (const code of validCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      0,
      `Expected 0 lint errors for: ${code}, got ${JSON.stringify(messages)}`
    );
  }
});

test('InlineLink.tsx exposes external, showExternalIcon, itemContext, and variant props', () => {
  const inlineLinkPath = path.resolve(process.cwd(), 'src/components/ui/InlineLink.tsx');
  const content = fs.readFileSync(inlineLinkPath, 'utf8');
  assert.match(content, /\bexternal\?:/);
  assert.match(content, /\bshowExternalIcon\?:/);
  assert.match(content, /\bitemContext\?:/);
  assert.match(content, /\bvariant\?:/);
  assert.match(content, /ActionItemContext/);
  assert.match(content, /\(opens in new tab\)/);
  assert.match(content, /aria-hidden="true"/);
});

test('src/ has zero raw target="_blank" JSX anchors outside InlineLink.tsx', () => {
  const srcRoot = path.resolve(process.cwd(), 'src');
  const files = collectSourceFiles(srcRoot);
  const offenders = [];

  for (const filePath of files) {
    const rel = path.relative(process.cwd(), filePath).replace(/\\/g, '/');
    if (rel === 'src/components/ui/InlineLink.tsx') continue;
    const content = fs.readFileSync(filePath, 'utf8');
    if (/<(?:a|Link|motion\.a)\b[^>]*target="_blank"/s.test(content)) {
      offenders.push(rel);
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `Found raw target="_blank" anchors outside InlineLink.tsx: ${offenders.join(', ')}`
  );
});

test('all 6 repeated generic link sites provide itemContext and ImportPage uses th scope="row"', () => {
  const checks = [
    { file: 'src/components/agent/UnifiedIntelligenceRail.tsx', pattern: /itemContext=\{item\.source \|\| item\.toolName\}/ },
    { file: 'src/components/gis/DataAttributionModal.tsx', pattern: /itemContext=\{item\.provider\}/ },
    { file: 'src/components/neighborhood/AmenityCategory.tsx', pattern: /itemContext=\{place\.name\}/ },
    { file: 'src/components/ui/ProvenanceCard.tsx', pattern: /itemContext=\{source\.name\}/ },
    { file: 'src/pages/app/ImportPage.tsx', pattern: /itemContext=\{jobResult\.resultLayerId\}/ },
    { file: 'src/pages/app/ImportPage.tsx', pattern: /itemContext=\{`ERF \$\{item\.erfNumber\}`\}/ },
    { file: 'src/pages/app/ImportPage.tsx', pattern: /<th\s+scope="row"/ },
  ];

  for (const { file, pattern } of checks) {
    const content = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
    assert.match(content, pattern, `Expected ${file} to match ${pattern}`);
  }
});
