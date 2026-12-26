/**
 * ============================================================
 * FILE: scripts/qa/jsdom-radix-preload.mjs
 * PURPOSE:
 *   Node `--import` preload hook for `scripts/qa/run-discovered-tests.mjs`
 *   that bootstraps minimal JSDOM globals before static ESM imports for
 *   DOM-oriented test files.
 *
 * RESPONSIBILITIES:
 *   - Detect whether the current test entry file requires a DOM environment
 *     (`.tsx` test files or `.ts`/`.mjs` test files referencing `jsdom`/`JSDOM`)
 *   - Lazily initialize `globalThis.window`, `globalThis.document`, and
 *     missing DOM constructors (`MutationObserver`, `DocumentFragment`,
 *     `NodeFilter`, `HTMLElement`, `SVGElement`, `Element`, `Node`) before
 *     `@radix-ui/utils` evaluates its top-level `canUseDOM` constant
 *   - Leave pure Node/server test processes completely untouched
 *
 * ARCHITECTURE ROLE:
 *   Preloaded by `scripts/qa/run-discovered-tests.mjs` via `tsx --import`.
 *   Prevents `@radix-ui/utils` (`canUseDOM` evaluated at module load time)
 *   and `@radix-ui/react-select` / `@radix-ui/utils` (`DocumentFragment`,
 *   `MutationObserver`) from failing when tests set up JSDOM inside
 *   `beforeEach()` / `withDom()` helpers after static imports execute.
 *
 * DEPENDENCIES:
 *   - node:fs (entry file inspection)
 *   - jsdom (lazily imported only for DOM test files)
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to resolve @radix-ui/utils@0.0.6 top-level
 *     `canUseDOM` and missing `MutationObserver`/`DocumentFragment` failures
 *     across CI test shards.
 * ============================================================
 */

import { readFileSync } from 'node:fs';

const entry = process.argv[1];
let needsDom = false;

if (typeof entry === 'string' && /\.(test|spec)\.[mc]?[jt]sx?$/.test(entry)) {
  if (entry.endsWith('.tsx')) {
    needsDom = true;
  } else {
    try {
      const source = readFileSync(entry, 'utf8');
      if (source.includes('jsdom') || source.includes('JSDOM')) {
        needsDom = true;
      }
    } catch {
      // Entry path may not be readable on disk; skip DOM preload.
    }
  }
}

if (needsDom && typeof globalThis.window === 'undefined') {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/',
  });

  globalThis.window = dom.window;
  globalThis.document = dom.window.document;

  for (const key of [
    'MutationObserver',
    'DocumentFragment',
    'NodeFilter',
    'HTMLElement',
    'SVGElement',
    'Element',
    'Node',
  ]) {
    if (typeof globalThis[key] === 'undefined' && dom.window[key] !== undefined) {
      globalThis[key] = dom.window[key];
    }
  }
}
