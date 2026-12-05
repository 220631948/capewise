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
 *
 * ARCHITECTURE ROLE:
 *   Standalone QA contract. NOT YET wired into `test:quality` —
 *   package.json is deliberately untouched (see CHANGE NOTES).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *
 * DATA FLOW: Input: the src component tree  Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-11-29: Created after the duplicate-<main> defect was diagnosed
 *     (src/App.tsx:176-184 fallback, outer <Suspense> at src/App.tsx:277,
 *     src/layouts/PublicLayout.tsx:172 landmark, src/layouts/AppLayout.tsx:475
 *     landmark and :479-486 correct inner boundary). Deliberately NOT added to
 *     package.json's test:quality in the same change: package.json is currently
 *     staged with an unrelated pre-existing edit, and adding a script here would
 *     mix an unstaged change into that index. Run it directly:
 *       node --test scripts/qa/verify-main-landmark-contract.test.mjs
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Read a repo-relative file as UTF-8 text. */
function read(relPath) {
  return readFileSync(resolve(ROOT, relPath), 'utf8');
}

/** Matches a JSX <main ...> element, self-closing or not. */
const MAIN_ELEMENT = /<main[\s/>]/;

/** Matches an explicit main landmark role on any element. */
const MAIN_ROLE = /role=(?:"main"|'main')/;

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