#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/pack-functions-privacy.mjs
 * PURPOSE:
 *   Firebase Cloud Functions predeploy/postdeploy packaging helper for the
 *   shared @capewise/privacy-egress package. Packs the built shared package
 *   into a self-contained tarball under functions/vendor/ and rewrites
 *   functions/package.json to reference it prior to Firebase upload, then
 *   restores functions/package.json after deploy completes.
 *
 * RESPONSIBILITIES:
 *   - --stage: build packages/privacy-egress, pack tarball into functions/vendor/,
 *     and stage functions/package.json to point at file:./vendor/<tarball>
 *   - --restore: restore original functions/package.json from backup and clean
 *     up temporary staging files
 *
 * ARCHITECTURE ROLE:
 *   Invoked by firebase.json functions.predeploy (--stage) and
 *   functions.postdeploy (--restore) so `firebase deploy --only functions`
 *   succeeds without manual file duplication.
 *
 * KEY ELEMENTS:
 *   - stage(): packs @capewise/privacy-egress and updates functions/package.json
 *   - restore(): restores functions/package.json and removes backup
 *
 * DEPENDENCIES:
 *   - node:child_process, node:fs, node:path, node:url
 *
 * DATA FLOW:
 *   Input:  packages/privacy-egress/ and functions/package.json
 *   Output: functions/vendor/<tarball>.tgz and staged/restored functions/package.json
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial predeploy/postdeploy packager for @capewise/privacy-egress.
 *   - 2026-12-28: Replaced existsSync check-then-use backup logic with atomic flag:'wx' and ENOENT handling (CodeQL js/file-system-race).
 *
 * AI AGENT NOTES:
 *   - Never commit functions/vendor/ or backup files; both are gitignored.
 * ============================================================
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const privacyPkgDir = path.join(repoRoot, 'packages', 'privacy-egress');
const functionsDir = path.join(repoRoot, 'functions');
const functionsPkgPath = path.join(functionsDir, 'package.json');
const vendorDir = path.join(functionsDir, 'vendor');
const backupPath = path.join(vendorDir, 'package.json.bak');

function stage() {
  // 1. Ensure @capewise/privacy-egress dist/ is built
  execFileSync(process.execPath, [path.join(privacyPkgDir, 'scripts', 'build.mjs')], {
    cwd: privacyPkgDir,
    stdio: 'inherit',
  });

  // 2. Pack tarball into functions/vendor/
  fs.mkdirSync(vendorDir, { recursive: true });
  const packOut = execFileSync(
    'npm',
    ['pack', '--pack-destination', vendorDir],
    {
      cwd: privacyPkgDir,
      encoding: 'utf8',
    }
  );
  const tarballName = packOut
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.endsWith('.tgz'))
    .pop();

  if (!tarballName) {
    throw new Error('Failed to determine packed tarball name for @capewise/privacy-egress');
  }

  // 3. Back up original functions/package.json (only if not already backed up)
  const rawPkg = fs.readFileSync(functionsPkgPath, 'utf8');
  try {
    fs.writeFileSync(backupPath, rawPkg, { encoding: 'utf8', flag: 'wx' });
  } catch (err) {
    if (!err || typeof err !== 'object' || err.code !== 'EEXIST') {
      throw err;
    }
  }

  // 4. Rewrite @capewise/privacy-egress dependency to local self-contained tarball
  const pkg = JSON.parse(rawPkg);
  pkg.dependencies = pkg.dependencies || {};
  pkg.dependencies['@capewise/privacy-egress'] = `file:./vendor/${tarballName}`;
  fs.writeFileSync(functionsPkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

  console.log(`Staged @capewise/privacy-egress tarball at functions/vendor/${tarballName}`);
}

function restore() {
  let original;
  try {
    original = fs.readFileSync(backupPath, 'utf8');
  } catch (err) {
    if (err && typeof err === 'object' && err.code === 'ENOENT') {
      return;
    }
    throw err;
  }
  fs.writeFileSync(functionsPkgPath, original, 'utf8');
  try {
    fs.unlinkSync(backupPath);
  } catch (err) {
    if (!err || typeof err !== 'object' || err.code !== 'ENOENT') {
      throw err;
    }
  }
  console.log('Restored functions/package.json from predeploy backup');
}

const mode = process.argv[2] || '--stage';
if (mode === '--restore') {
  restore();
} else if (mode === '--stage') {
  stage();
} else {
  console.error(`Unknown argument: ${mode}. Use --stage or --restore.`);
  process.exit(1);
}
