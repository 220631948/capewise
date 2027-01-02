#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-lazy-chunk-boundaries.mjs
 * PURPOSE:
 *   Post-build bundle-boundary gate inspecting `dist/assets/` after
 *   `vite build` to guarantee that lazy drawer tabs and
 *   `RecentActivityPanel` emit standalone non-stub chunks and that
 *   heavy dependencies (`vendor-pdf`, `CartesianChart`,
 *   `UdzTaxSimulatorStudio`) never leak back into eager static import
 *   graphs.
 *
 * RESPONSIBILITIES:
 *   - Parse static ES module import graphs across `dist/assets/*.js`
 *     (ignoring dynamic `import()` calls and Vite preload arrays)
 *   - Detect collapsed re-export stub chunks structurally (no brittle
 *     byte thresholds)
 *   - Verify standalone non-stub chunks exist for PropertyTab,
 *     PlanningTab, ValuationTab, EnvironmentTab, DealsTab, and
 *     RecentActivityPanel
 *   - Verify RightDetailDrawer does not statically import (directly or
 *     transitively) vendor-pdf, CartesianChart, or UdzTaxSimulatorStudio
 *   - Verify PlanningTab does not statically import (directly or
 *     transitively) vendor-pdf, DepartureDeltaSimulator,
 *     OpportunityScoreCard, or Planning3DMassingView
 *   - Verify RatesCalculatorPage does not statically import (directly or
 *     transitively) vendor-turf
 *   - Verify Landing, CustomerSolutionsSection, ParcelSchematicPreview, and
 *     StrScreenerPage do not statically import (directly or transitively)
 *     vendor-turf or SpatialComputationService
 *   - Verify SelectionWorkbench does not directly statically import
 *     vendor-turf or locationQueryService
 *   - Verify locationQueryWorker is emitted as an ES module with dynamic
 *     import() chunks and without eager BufferOp or SweepEvent symbols
 *   - Verify AppRouteShell does not statically import (directly or transitively)
 *     vendor-firebase, vendor-turf, vendor-motion, cctOpenDataClient,
 *     geminiService, or vendor-algolia
 *
 * ARCHITECTURE ROLE:
 *   Build-artifact regression gate. Invoked by CI (`validate` job right
 *   after `npm run build`), `npm run qa:lazy-chunks`, and conditionally
 *   by `npm run gates` via `--if-built`.
 *
 * KEY ELEMENTS:
 *   - extractStaticImports(code): parses static ESM imports from minified JS
 *   - isStubReexportChunk(code): structural stub detector (no byte threshold)
 *   - collectTransitiveStaticImports(entryFile, graph): BFS over static graph
 *   - verifyDistAssets(assetsDir): full boundary audit returning structured results
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url
 * ============================================================
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REQUIRED_STANDALONE_CHUNKS = [
  'Landing',
  'PropertyTab',
  'PlanningTab',
  'ValuationTab',
  'EnvironmentTab',
  'DealsTab',
  'RecentActivityPanel',
  'SiteMeasurementHUD',
  'ArcGisSpatialGeoprocessingHUD',
  'SpatialCommandBar',
  'RailBookmarksPanel',
  'RailProjectsPanel',
  'SectionalUnitsTab',
  'MultiParcelPortfolioSummary',
  'AddDealDialog',
  'CommercialSnapshotCheckoutModal',
  'AnnotationEditor',
  'AnnotationCard',
];

export const FORBIDDEN_STATIC_IMPORTS = [
  {
    sourcePrefix: 'index',
    forbiddenPrefixes: ['vendor-motion'],
  },
  {
    sourcePrefix: 'MapPage',
    forbiddenPrefixes: ['geoExport', 'geminiService'],
  },
  {
    sourcePrefix: 'RightDetailDrawer',
    forbiddenPrefixes: [
      'vendor-pdf',
      'CartesianChart',
      'UdzTaxSimulatorStudio',
      'AddDealDialog',
      'CommercialSnapshotCheckoutModal',
      'AnnotationEditor',
      'AnnotationCard',
    ],
  },
  {
    sourcePrefix: 'PlanningTab',
    forbiddenPrefixes: [
      'vendor-pdf',
      'DepartureDeltaSimulator',
      'OpportunityScoreCard',
      'Planning3DMassingView',
      'InfrastructureSitingPanel',
    ],
  },
  {
    sourcePrefix: 'RatesCalculatorPage',
    forbiddenPrefixes: ['vendor-turf'],
  },
  {
    sourcePrefix: 'Landing',
    forbiddenPrefixes: ['vendor-turf', 'SpatialComputationService'],
  },
  {
    sourcePrefix: 'CustomerSolutionsSection',
    forbiddenPrefixes: ['vendor-turf', 'SpatialComputationService'],
  },
  {
    sourcePrefix: 'ParcelSchematicPreview',
    forbiddenPrefixes: ['vendor-turf', 'SpatialComputationService'],
  },
  {
    sourcePrefix: 'StrScreenerPage',
    forbiddenPrefixes: ['vendor-turf', 'SpatialComputationService'],
  },
  {
    sourcePrefix: 'WaterResilienceScreenerPage',
    forbiddenPrefixes: ['vendor-turf', 'SpatialComputationService', 'vendor-maplibre', 'vendor-gis'],
  },
  {
    sourcePrefix: 'AppRouteShell',
    forbiddenPrefixes: [
      'vendor-firebase',
      'vendor-turf',
      'vendor-motion',
      'cctOpenDataClient',
      'geminiService',
      'vendor-algolia',
    ],
  },
  {
    sourcePrefix: 'SelectionWorkbench',
    forbiddenPrefixes: ['vendor-turf', 'locationQueryService'],
    directOnly: true,
  },
];

export const WORKER_ES_LAZY_BOUNDARIES = [
  {
    workerPrefix: 'locationQueryWorker',
    forbiddenSymbolPatterns: [
      { label: 'BufferOp', pattern: /\bBufferOp\b/ },
      { label: 'SweepEvent', pattern: /\b(?:SweepEvent|getSweepEvents)\b/ },
    ],
  },
];

/**
 * Detect whether a built worker chunk is emitted as an ES module capable of
 * dynamic `import()` chunk splitting (not a monolithic IIFE).
 */
export function isEsModuleWorkerChunk(code) {
  const trimmed = code.replace(/^\s*(?:\/\*[\s\S]*?\*\/\s*)*/, '');
  const isIifeWrapped = /^(?:!|\()?\s*(?:function\s*\([^)]*\)\s*\{|\([^)]*\)\s*=>\s*\{)/.test(
    trimmed,
  );
  if (isIifeWrapped) return false;
  const hasEsSyntax =
    extractStaticImports(code).length > 0 ||
    /\bimport\s*\(\s*["']\.\/[^"']+\.js["']\s*\)/.test(code) ||
    /\bexport\s*(?:\{|default\b|const\b|let\b|var\b|function\b|class\b|\*)/.test(code);
  return hasEsSyntax;
}

/**
 * Extract all static ES module import targets (`./foo.js`) from a built JS chunk.
 * Dynamic `import("./foo.js")` expressions and Vite's `__vite__mapDeps` preload
 * string arrays are intentionally ignored.
 */
export function extractStaticImports(code) {
  const imports = new Set();

  // Named / default / namespace static imports:
  // e.g. `import{a as b}from"./chunk.js"`, `import x from"./chunk.js"`,
  //      `import*as ns from"./chunk.js"`, `import x,{a}from"./chunk.js"`
  const fromImportRe =
    /(?:^|[;\n}])\s*import\s*(?:\*\s*as\s*[\w$]+|[\w$]+(?:\s*,\s*(?:\{[^}]*\}|\*\s*as\s*[\w$]+))?|\{[^}]*\})\s*from\s*["']\.\/([^"']+\.js)["']/g;
  for (const match of code.matchAll(fromImportRe)) {
    imports.add(match[1]);
  }

  // Side-effect static imports: `import"./chunk.js"` or `import "./chunk.js"`
  const sideEffectImportRe = /(?:^|[;\n}])\s*import\s*["']\.\/([^"']+\.js)["']/g;
  for (const match of code.matchAll(sideEffectImportRe)) {
    imports.add(match[1]);
  }

  return [...imports];
}

/**
 * Structurally detect whether a built JS chunk is a collapsed re-export stub
 * (e.g. `import{t as o}from"./RightDetailDrawer-abc.js";export{o as DealsTab};`).
 *
 * Strips comments, static imports, and re-export statements; if no executable
 * implementation statements remain, the chunk is a stub.
 */
export function isStubReexportChunk(code) {
  let stripped = code
    // Strip block and line comments (e.g. sourceMappingURL)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
    // Strip static `import ... from "..."` statements
    .replace(
      /\bimport\s*(?:\*\s*as\s*[\w$]+|[\w$]+(?:\s*,\s*(?:\{[^}]*\}|\*\s*as\s*[\w$]+))?|\{[^}]*\})\s*from\s*["'][^"']+["']\s*;?/g,
      '',
    )
    // Strip side-effect `import "..."` statements
    .replace(/\bimport\s*["'][^"']+["']\s*;?/g, '')
    // Strip `export * [as ns] from "..."` statements
    .replace(/\bexport\s*\*(?:\s*as\s*[\w$]+)?\s*from\s*["'][^"']+["']\s*;?/g, '')
    // Strip `export { ... } [from "..."]` statements
    .replace(/\bexport\s*\{[^}]*\}(?:\s*from\s*["'][^"']+["'])?\s*;?/g, '')
    // Strip `export default <ident>;` re-exports
    .replace(/\bexport\s+default\s+[\w$]+\s*;?/g, '')
    .replace(/[;\s]+/g, '');

  return stripped.length === 0;
}

/**
 * Find the built chunk filename matching `<prefix>-<hash>.js` (or `<prefix>.js`).
 */
export function findChunkByPrefix(files, prefix) {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const exactRe = new RegExp(`^${escaped}(?:-[^./]+)?\\.js$`);
  return files.find((file) => exactRe.test(file)) ?? null;
}

/**
 * Walk the static import graph starting at `entryFile` and return a Map of
 * reachable chunk filename -> shortest static import chain from `entryFile`.
 */
export function collectTransitiveStaticImports(entryFile, importGraph) {
  const visited = new Map();
  const queue = [];

  for (const dep of importGraph.get(entryFile) ?? []) {
    visited.set(dep, [entryFile, dep]);
    queue.push(dep);
  }

  while (queue.length > 0) {
    const current = queue.shift();
    const chain = visited.get(current);
    for (const next of importGraph.get(current) ?? []) {
      if (!visited.has(next)) {
        visited.set(next, [...chain, next]);
        queue.push(next);
      }
    }
  }

  return visited;
}

/**
 * Verify lazy chunk boundaries against a `dist/assets/` directory.
 * Returns `{ ok, violations, summary }`.
 */
export function verifyDistAssets(assetsDir) {
  const files = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  const codeByFile = new Map();
  const importGraph = new Map();

  for (const file of files) {
    const code = readFileSync(join(assetsDir, file), 'utf8');
    codeByFile.set(file, code);
    importGraph.set(file, extractStaticImports(code));
  }

  const violations = [];
  const summary = [];

  // 1. Verify required lazy chunks exist and are NOT collapsed re-export stubs
  for (const prefix of REQUIRED_STANDALONE_CHUNKS) {
    const chunkFile = findChunkByPrefix(files, prefix);
    if (!chunkFile) {
      violations.push(
        `Missing standalone chunk for "${prefix}" in ${assetsDir} (expected ${prefix}-*.js).`,
      );
      continue;
    }

    const code = codeByFile.get(chunkFile);
    if (isStubReexportChunk(code)) {
      const staticDeps = importGraph.get(chunkFile) ?? [];
      violations.push(
        `Lazy chunk "${chunkFile}" collapsed into a re-export stub (imports: ${staticDeps.join(', ') || 'none'}). ` +
          `A static import or barrel re-export is defeating its React.lazy() boundary.`,
      );
      continue;
    }

    summary.push(`OK standalone chunk: ${chunkFile}`);
  }

  // 2. Verify forbidden static imports (direct or transitive)
  for (const rule of FORBIDDEN_STATIC_IMPORTS) {
    const sourceFile = findChunkByPrefix(files, rule.sourcePrefix);
    if (!sourceFile) {
      violations.push(
        `Missing source chunk "${rule.sourcePrefix}" in ${assetsDir}; cannot verify static import boundaries.`,
      );
      continue;
    }

    const reachable = rule.directOnly
      ? new Map((importGraph.get(sourceFile) ?? []).map((dep) => [dep, [sourceFile, dep]]))
      : collectTransitiveStaticImports(sourceFile, importGraph);

    for (const forbiddenPrefix of rule.forbiddenPrefixes) {
      const escaped = forbiddenPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const matchRe = new RegExp(`^${escaped}(?:-[^./]+)?\\.js$`);

      const leaked = [...reachable.entries()].filter(([file]) => matchRe.test(file));
      if (leaked.length > 0) {
        for (const [leakedFile, chain] of leaked) {
          violations.push(
            `Forbidden static import leak: "${sourceFile}" statically reaches "${leakedFile}" via: ${chain.join(' -> ')}.`,
          );
        }
      } else {
        summary.push(`OK boundary: ${sourceFile} excludes ${forbiddenPrefix}`);
      }
    }
  }

  // 3. Verify ES module worker boundaries (no IIFE wrapper, no eager heavy engine symbols)
  for (const rule of WORKER_ES_LAZY_BOUNDARIES) {
    const workerFile = findChunkByPrefix(files, rule.workerPrefix);
    if (!workerFile) {
      violations.push(
        `Missing worker chunk "${rule.workerPrefix}" in ${assetsDir} (expected ${rule.workerPrefix}-*.js).`,
      );
      continue;
    }

    const workerCode = codeByFile.get(workerFile) ?? '';
    if (!isEsModuleWorkerChunk(workerCode)) {
      violations.push(
        `Worker chunk "${workerFile}" is not an ES module with dynamic chunk splitting (expected worker.format: "es").`,
      );
    }

    const eagerFiles = [workerFile, ...collectTransitiveStaticImports(workerFile, importGraph).keys()];
    for (const { label, pattern } of rule.forbiddenSymbolPatterns) {
      const matchedFile = eagerFiles.find((file) => pattern.test(codeByFile.get(file) ?? ''));
      if (matchedFile) {
        violations.push(
          `Eager heavy symbol leak: worker "${workerFile}" eagerly bundles "${label}" in "${matchedFile}".`,
        );
      } else {
        summary.push(`OK worker boundary: ${workerFile} excludes eager ${label}`);
      }
    }
  }

  return {
    ok: violations.length === 0,
    violations,
    summary,
  };
}

function parseArgs(argv) {
  let ifBuilt = false;
  let dir = resolve(process.cwd(), 'dist/assets');

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--if-built') {
      ifBuilt = true;
    } else if (arg === '--dir' && argv[i + 1]) {
      dir = resolve(process.cwd(), argv[i + 1]);
      i += 1;
    }
  }

  return { ifBuilt, dir };
}

function main() {
  const { ifBuilt, dir } = parseArgs(process.argv.slice(2));

  if (!existsSync(dir)) {
    if (ifBuilt) {
      console.log(`[qa:lazy-chunks] Skipping: ${dir} does not exist (--if-built).`);
      process.exit(0);
    }
    console.error(
      `[qa:lazy-chunks] ERROR: Build output directory not found: ${dir}. Run "npm run build" first.`,
    );
    process.exit(2);
  }

  const result = verifyDistAssets(dir);
  for (const line of result.summary) {
    console.log(`[qa:lazy-chunks] ${line}`);
  }

  if (!result.ok) {
    console.error(`\n[qa:lazy-chunks] FAILED with ${result.violations.length} boundary violation(s):`);
    for (const v of result.violations) {
      console.error(`  - ${v}`);
    }
    process.exit(1);
  }

  console.log('[qa:lazy-chunks] PASS: All lazy chunk boundaries and static import graphs verified.');
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  main();
}
