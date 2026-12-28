#!/usr/bin/env node
/**
 * ============================================================
 * FILE: packages/privacy-egress/scripts/build.mjs
 * PURPOSE:
 *   Build script for the standalone @capewise/privacy-egress package.
 *   Compiles pure-TypeScript sources into CommonJS (dist/cjs), ESM
 *   (dist/esm), and TypeScript declarations (dist/types) using the
 *   workspace's installed TypeScript compiler so both the root ESM app
 *   and CommonJS Cloud Functions package can import it cleanly.
 *
 * RESPONSIBILITIES:
 *   - Locate the TypeScript compiler binary (root or functions node_modules)
 *   - Emit CJS, ESM, and .d.ts outputs from src/
 *   - Write dist/cjs/package.json and dist/esm/package.json module-type markers
 *
 * ARCHITECTURE ROLE:
 *   Invoked by `npm run build:privacy`, root `prepare`, `functions` build,
 *   and `firebase.json` predeploy packaging.
 *
 * KEY ELEMENTS:
 *   - resolveTsc(): finds local tsc binary without extra dependencies
 *   - main(): runs CJS, ESM, and types compilation sequentially
 *
 * DEPENDENCIES:
 *   - node:child_process, node:fs, node:path, node:url
 *
 * DATA FLOW:
 *   Input:  packages/privacy-egress/src/*.ts and tsconfig.*.json
 *   Output: packages/privacy-egress/dist/{cjs,esm,types}/*
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial dual-format build script for shared privacy package.
 *
 * AI AGENT NOTES:
 *   - Keep zero external runtime dependencies in packages/privacy-egress.
 *   - Never commit dist/ artifacts; dist/ is gitignored and built on install/build.
 * ============================================================
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pkgRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(pkgRoot, '..', '..');

function resolveTsc() {
  const candidates = [
    path.join(repoRoot, 'node_modules', '.bin', 'tsc'),
    path.join(repoRoot, 'functions', 'node_modules', '.bin', 'tsc'),
    path.join(pkgRoot, 'node_modules', '.bin', 'tsc'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'tsc';
}

function main() {
  const tscBin = resolveTsc();
  const configs = ['tsconfig.cjs.json', 'tsconfig.esm.json', 'tsconfig.types.json'];

  for (const cfg of configs) {
    execFileSync(tscBin, ['-p', path.join(pkgRoot, cfg)], {
      cwd: pkgRoot,
      stdio: 'inherit',
    });
  }

  fs.mkdirSync(path.join(pkgRoot, 'dist', 'cjs'), { recursive: true });
  fs.mkdirSync(path.join(pkgRoot, 'dist', 'esm'), { recursive: true });
  fs.writeFileSync(
    path.join(pkgRoot, 'dist', 'cjs', 'package.json'),
    JSON.stringify({ type: 'commonjs' }, null, 2) + '\n'
  );
  fs.writeFileSync(
    path.join(pkgRoot, 'dist', 'esm', 'package.json'),
    JSON.stringify({ type: 'module' }, null, 2) + '\n'
  );
}

main();
