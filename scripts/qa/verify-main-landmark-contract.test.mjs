/**
 * ============================================================
 * FILE: scripts/qa/verify-main-landmark-contract.test.mjs
 * PURPOSE:
 *   Guards the one-<main> landmark contract of the SPA shell.
 *
 *   The document must contain exactly one <main> landmark at a time, and that
 *   landmark must be owned by a LAYOUT — never by a Suspense fallback. A
 *   React <Suspense fallback={...}> is transient: it mounts where the real
 *   content will be, inside whatever the parent layout already rendered. If
 *   that fallback renders a landmark, the fallback's landmark is nested inside
 *   the layout's landmark and the document briefly carries two <main>s.
 *
 *   Before 2026-11-29 src/App.tsx's LoadingFallback did exactly that: it
 *   rendered <main role="main"> as the fallback of the outer <Suspense> that
 *   wraps the whole <Routes> tree, including the public <PublicLayout> route.
 *   Because PublicLayout had no inner boundary of its own, every public-route
 *   lazy swap mounted a second <main> while the layout's <main> was still in
 *   the DOM. AppLayout was unaffected because it has a correct inner
 *   <Suspense> whose fallback is a plain <div>.
 *
 * RESPONSIBILITIES:
 *   - Assert LoadingFallback renders no <main> element and no main landmark role
 *   - Assert every layout that renders a landmark keeps rendering it
 *   - Assert no fallback/skeleton/loading component in src/ renders a <main>
 *   - Enforce explicit shell allowlist (PublicLayout, AppLayout, MapShell) for
 *     <main>, role="main", and id="main-content" across src/
 *   - Assert MapShell never wraps <main> inside role="region"
 *   - Unit-test eslint-rules/no-nested-main-landmark.cjs
 *
 * ARCHITECTURE ROLE:
 *   QA contract wired into `test:quality` in package.json (executed by
 *   `npm run test:quality`, `npm run test:all`, `npm run gates`, and the
 *   CI `validate` job).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:module, node:path, node:url
 *   - eslint (Linter), @typescript-eslint/parser
 *
 * DATA FLOW: Input: the src component tree  Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Wired into package.json `test:quality`; added explicit
 *     3-shell allowlist check, MapShell top-level <main> assertion, and unit
 *     tests for eslint-rules/no-nested-main-landmark.cjs.
 *   - 2026-11-29: Created after the duplicate-<main> defect was diagnosed
 *     (src/App.tsx:176-184 fallback, outer <Suspense> at src/App.tsx:277,
 *     src/layouts/PublicLayout.tsx:172 landmark, src/layouts/AppLayout.tsx:475
 *     landmark and :479-486 correct inner boundary).
 *   - 2026-12-21: Wired into package.json `test:quality` so local gates and
 *     CI `validate` enforce the single-<main> landmark contract automatically.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Linter } from 'eslint';
import tsParser from '@typescript-eslint/parser';

const require = createRequire(import.meta.url);
const noNestedMainLandmarkRule = require('../../eslint-rules/no-nested-main-landmark.cjs');

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Explicit allowlist of top-level shells permitted to own <main>. */
const ALLOWED_MAIN_SHELLS = new Set([
  'src/layouts/PublicLayout.tsx',
  'src/layouts/AppLayout.tsx',
  'src/components/map/MapShell.tsx',
  'src/components/share/SharedSnapshotChrome.tsx',
]);

/** Read a repo-relative file as UTF-8 text. */
function read(relPath) {
  return readFileSync(resolve(ROOT, relPath), 'utf8');
}

/** Matches a JSX <main ...> element, self-closing or not. */
const MAIN_ELEMENT = /<main[\s/>]/;

/** Matches an explicit main landmark role on any element. */
const MAIN_ROLE = /role=(?:"main"|'main'|\{\s*(?:"main"|'main')\s*\})/;

/** Matches the skip-link destination id="main-content". */
const MAIN_CONTENT_ID = /id=(?:"main-content"|'main-content'|\{\s*(?:"main-content"|'main-content')\s*\})/;

/**
 * Extract the declared body of a top-level component by name.
 *
 * A dependency-free heuristic, not a parser. It finds the declaration, skips an
 * arrow function's parameter list (which opens and closes at depth 0 and would
 * otherwise end the scan immediately), then walks brackets until they balance
 * so nested JSX and template literals stay inside the slice. Returns '' when
 * the identifier is not declared, so an assertion against a real body can never
 * silently pass on an empty string.
 */
function componentBody(source, identifier) {
  const declaration = new RegExp(
    `(?:const|function|let|var)\\s+${identifier}\\s*(?::[^=]*)?=`,
  ).exec(source);
  if (!declaration) return '';

  // Skip an arrow function's parameter list — `const X = () => (` and
  // `const X = ({ a, b }) => {` — because it opens and closes at depth 0 and
  // would otherwise end the scan before the body starts.
  let index = declaration.index + declaration[0].length;
  index = skipBalancedParens(source, index);

  // Advance to the first opening bracket of the body.
  while (index < source.length && !'({['.includes(source[index])) index += 1;
  if (index >= source.length) return '';

  const bodyStart = index;
  let depth = 0;
  for (; index < source.length; index += 1) {
    const char = source[index];
    if (char === '(' || char === '{' || char === '[') depth += 1;
    if (char === ')' || char === '}' || char === ']') {
      depth -= 1;
      if (depth === 0) {
        index += 1;
        break;
      }
    }
  }
  return source.slice(declaration.index, index || bodyStart);
}

/** Return the index just past a `(...)` group starting at or after `from`. */
function skipBalancedParens(source, from) {
  let index = from;
  while (index < source.length && /\s/.test(source[index])) index += 1;
  if (source[index] !== '(') return from;
  let depth = 0;
  for (; index < source.length; index += 1) {
    if (source[index] === '(') depth += 1;
    if (source[index] === ')') {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return from;
}

/** Walk src/ recursively, returning repo-relative .tsx/.ts paths. */

test('LoadingFallback renders no landmark', () => {
  const appSource = read('src/App.tsx');
  const body = componentBody(appSource, 'LoadingFallback');

  assert.notEqual(body, '', 'LoadingFallback was not found in src/App.tsx');
  assert.match(
    body,
    /animate-spin|role="status"|aria-live/,
    'LoadingFallback should still communicate a loading state accessibly',
  );
  assert.doesNotMatch(
    body,
    MAIN_ELEMENT,
    'LoadingFallback must render a <div>, not a <main>: it is the fallback of the outer <Suspense> that wraps <Routes>, so a landmark here nests inside the layout landmark',
  );
  assert.doesNotMatch(
    body,
    MAIN_ROLE,
    'LoadingFallback must not claim role="main"',
  );
});

test('each public and authenticated layout still owns exactly one <main>', () => {
  const publicLayout = read('src/layouts/PublicLayout.tsx');
  const appLayout = read('src/layouts/AppLayout.tsx');

  // Guard the invariant from the other side: the landmark must not be removed
  // to "fix" a duplication. The layout is the owner.
  assert.match(
    publicLayout,
    MAIN_ELEMENT,
    'PublicLayout must own the landmark for every public route',
  );
  assert.match(
    appLayout,
    MAIN_ELEMENT,
    'AppLayout must own the landmark for every authenticated route',
  );

  // The layouts target the same skip-link destination id.
  assert.match(publicLayout, /id="main-content"/);
  assert.match(appLayout, /id="main-content"/);
});

test('AppLayout suspends inside its landmark with a non-landmark fallback', () => {
  const appLayout = read('src/layouts/AppLayout.tsx');
  const mainIndex = appLayout.search(MAIN_ELEMENT);
  const suspenseIndex = appLayout.search(/<Suspense\b/);

  assert.ok(mainIndex !== -1, 'AppLayout must render <main>');
  assert.ok(
    suspenseIndex !== -1 && suspenseIndex > mainIndex,
    'AppLayout should nest its <Suspense> INSIDE its <main>, so its fallback never duplicates the landmark',
  );

  const afterMain = appLayout.slice(mainIndex);
  const fallback = /fallback=\{/.exec(afterMain);
  if (fallback) {
    const fallbackSource = afterMain.slice(fallback.index, fallback.index + 600);
    assert.doesNotMatch(
      fallbackSource,
      MAIN_ELEMENT,
      'AppLayout inner Suspense fallback must be a plain <div>',
    );
  }
});

test('no loading/fallback/skeleton component in src/ renders a <main>', () => {
  const offenders = [];
  const sourceFiles = listSourceFiles(resolve(ROOT, 'src'));

  for (const file of sourceFiles) {
    const source = readFileSync(file, 'utf8');
    if (!MAIN_ELEMENT.test(source)) continue;

    const declarations = [
      ...source.matchAll(
        /(?:const|function|let|var)\s+([A-Za-z0-9_]*(?:Fallback|Skeleton|Spinner|Loader|Loading)[A-Za-z0-9_]*)\s*(?::[^=]*)?=/g,
      ),
    ].map((match) => match[1]);

    for (const identifier of declarations) {
      const body = componentBody(source, identifier);
      if (MAIN_ELEMENT.test(body)) {
        offenders.push(`${relativeTo(file, ROOT)}: ${identifier}`);
      }
    }
  }

  assert.deepEqual(
    offenders,
    [],
    'a fallback must never own a landmark — the layout does',
  );
});

test('only allowlisted top-level shells render <main>, role="main", or id="main-content"', () => {
  const offenders = [];
  const sourceFiles = listSourceFiles(resolve(ROOT, 'src'));

  for (const file of sourceFiles) {
    const rel = relativeTo(file, ROOT).replace(/\\/g, '/');
    if (ALLOWED_MAIN_SHELLS.has(rel)) continue;
    if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(rel)) continue;

    const code = stripComments(readFileSync(file, 'utf8'));
    const reasons = [];
    if (MAIN_ELEMENT.test(code)) reasons.push('<main>');
    if (MAIN_ROLE.test(code)) reasons.push('role="main"');
    if (MAIN_CONTENT_ID.test(code)) reasons.push('id="main-content"');

    if (reasons.length > 0) {
      offenders.push(`${rel}: ${reasons.join(', ')}`);
    }
  }

  assert.deepEqual(
    offenders,
    [],
    'Only PublicLayout.tsx, AppLayout.tsx, MapShell.tsx, and SharedSnapshotChrome.tsx may render <main>, role="main", or id="main-content"',
  );

  for (const allowedShell of ALLOWED_MAIN_SHELLS) {
    const code = stripComments(read(allowedShell));
    assert.match(
      code,
      MAIN_ELEMENT,
      `Allowlisted shell ${allowedShell} must render <main>`,
    );
  }
});

test('MapShell renders top-level <main> without wrapping it inside role="region"', () => {
  const mapShellCode = stripComments(read('src/components/map/MapShell.tsx'));
  const mainIndex = mapShellCode.search(MAIN_ELEMENT);
  assert.ok(mainIndex !== -1, 'MapShell.tsx must render <main>');

  const beforeMain = mapShellCode.slice(0, mainIndex);
  assert.doesNotMatch(
    beforeMain,
    /role=(?:"region"|'region')/,
    'MapShell must not wrap <main> inside an ancestor role="region" container',
  );

  const rootContainerMatch = /<div\b[^>]*id="app-root-container"[^>]*>/.exec(mapShellCode);
  assert.ok(rootContainerMatch, 'MapShell must render #app-root-container');
  assert.doesNotMatch(
    rootContainerMatch[0],
    /role=(?:"region"|'region')/,
    '#app-root-container must not expose role="region"',
  );
  assert.doesNotMatch(
    rootContainerMatch[0],
    /aria-label=/,
    '#app-root-container must not expose a region aria-label',
  );

  const afterMain = mapShellCode.slice(mainIndex);
  assert.match(
    afterMain,
    /id="map-canvas-placeholder"[\s\S]*?role="region"/,
    '#map-canvas-placeholder inside <main> should retain role="region"',
  );
});

function lintWithMainLandmarkRule(code, filename) {
  const linter = new Linter({ configType: 'flat', cwd: ROOT });
  return linter.verify(
    code,
    [
      {
        files: ['**/*.{ts,tsx}'],
        languageOptions: {
          parser: tsParser,
          parserOptions: {
            ecmaFeatures: { jsx: true },
          },
        },
        plugins: {
          'custom-rules': {
            rules: {
              'no-nested-main-landmark': noNestedMainLandmarkRule,
            },
          },
        },
        rules: {
          'custom-rules/no-nested-main-landmark': 'error',
        },
      },
    ],
    filename,
  );
}

test('no-nested-main-landmark rejects <main>, role="main", and id="main-content" outside allowlist', () => {
  const invalidCases = [
    {
      code: 'const Page = () => <main className="p-4">Content</main>;',
      expectedCount: 1,
    },
    {
      code: 'const Page = () => <motion.main>Content</motion.main>;',
      expectedCount: 1,
    },
    {
      code: 'const Page = () => <div role="main">Content</div>;',
      expectedCount: 1,
    },
    {
      code: "const Page = () => <div role={'main'}>Content</div>;",
      expectedCount: 1,
    },
    {
      code: 'const Page = () => <div id="main-content">Content</div>;',
      expectedCount: 1,
    },
    {
      code: 'const Page = () => <div id={`main-content`}>Content</div>;',
      expectedCount: 1,
    },
    {
      code: 'const Page = () => <main role="main" id="main-content">Content</main>;',
      expectedCount: 3,
    },
  ];

  for (const { code, expectedCount } of invalidCases) {
    const messages = lintWithMainLandmarkRule(code, 'src/pages/app/NewFeaturePage.tsx');
    assert.equal(
      messages.length,
      expectedCount,
      `Expected ${expectedCount} lint error(s) for: ${code}, got ${JSON.stringify(messages)}`,
    );
    for (const msg of messages) {
      assert.equal(msg.ruleId, 'custom-rules/no-nested-main-landmark');
      assert.match(msg.message, /AppLayout/);
    }
  }
});

test('no-nested-main-landmark allows <main>, role="main", and id="main-content" in allowlisted shells and plain divs elsewhere', () => {
  const shellSnippet = 'const Shell = () => <main id="main-content" role="main" tabIndex={-1}>Content</main>;';
  const allowedFilenames = [
    'src/layouts/PublicLayout.tsx',
    'src/layouts/AppLayout.tsx',
    'src/components/map/MapShell.tsx',
    'src/components/share/SharedSnapshotChrome.tsx',
    resolve(ROOT, 'src/layouts/AppLayout.tsx'),
    'src/components/layout/__tests__/ShellFixture.unit.test.tsx',
  ];

  for (const filename of allowedFilenames) {
    const messages = lintWithMainLandmarkRule(shellSnippet, filename);
    assert.equal(
      messages.length,
      0,
      `Expected 0 lint errors for ${filename}, got ${JSON.stringify(messages)}`,
    );
  }

  const validPageCases = [
    'const Page = () => <div className="min-h-screen">Content</div>;',
    'const Page = () => <section role="region" aria-label="Filters" id="filters">Content</section>;',
    'const Page = () => <header><h1>Solar Insights Layer</h1></header>;',
  ];

  for (const code of validPageCases) {
    const messages = lintWithMainLandmarkRule(code, 'src/pages/app/SolarPage.tsx');
    assert.equal(
      messages.length,
      0,
      `Expected 0 lint errors for: ${code}, got ${JSON.stringify(messages)}`,
    );
  }
});

/** Strip JS/TS line and block comments while preserving string literals. */
function stripComments(source) {
  let out = '';
  let i = 0;
  let quote = null;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

function relativeTo(path, root) {
  return path.startsWith(root) ? path.slice(root.length + 1) : path;
}

/** Recursively list .tsx/.ts files under a directory. */
function listSourceFiles(dir) {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '__tests__') continue;
      files.push(...listSourceFiles(full));
    } else if (/\.tsx?$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}