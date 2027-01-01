/**
 * ============================================================
 * FILE: scripts/qa/verify-ui-ux-static-tokens.test.mjs
 * PURPOSE:
 *   Unit tests for scripts/qa/verify-ui-ux-static-tokens.mjs verifying
 *   strict zero-tolerance detection of all raw neutral and chromatic
 *   Tailwind palettes, passing behavior for semantic tokens, and
 *   preservation of token-exempt-file exemptions.
 *
 * RESPONSIBILITIES:
 *   - Verify every raw chromatic and neutral Tailwind palette triggers failure
 *   - Verify semantic design tokens (primary-*, surface-*, state-*, layer-*) pass
 *   - Verify token-exempt-file header remains respected
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for the CI UI design token gate.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:os, node:path
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCRIPT_PATH = path.resolve('scripts/qa/verify-ui-ux-static-tokens.mjs');

function runGate(srcDir, extraArgs = []) {
  return spawnSync(process.execPath, [SCRIPT_PATH, '--src-dir', srcDir, ...extraArgs], {
    encoding: 'utf8',
  });
}

function withTempWorkspace(fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capewise-token-gate-'));
  try {
    return fn(tmpDir);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

describe('verify-ui-ux-static-tokens.mjs strict token lockout gate', () => {
  test('detects all raw chromatic and neutral Tailwind palettes and fails', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      const chromaticPalettes = [
        'red',
        'orange',
        'amber',
        'yellow',
        'lime',
        'green',
        'emerald',
        'teal',
        'cyan',
        'sky',
        'blue',
        'violet',
        'purple',
        'fuchsia',
        'pink',
        'rose',
      ];
      const neutralPalettes = ['slate', 'gray', 'zinc', 'neutral', 'stone'];
      const classes = [...chromaticPalettes, ...neutralPalettes]
        .map((p) => `text-${p}-600`)
        .join(' ');
      fs.writeFileSync(
        path.join(srcDir, 'OffContractWidget.tsx'),
        `export const OffContractWidget = () => <div className="${classes}">Hi</div>;\n`
      );

      const res = runGate(srcDir);
      assert.notStrictEqual(res.status, 0, 'Expected non-zero exit for raw Tailwind palette classes');
      assert.match(res.stdout, /Forbidden neutral palette .*:\s*5/);
      assert.match(res.stdout, /Off-contract raw chromatic palette .*:\s*16/);
    });
  });

  test('passes when source files use only semantic design tokens', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      fs.writeFileSync(
        path.join(srcDir, 'SemanticCard.tsx'),
        `export const SemanticCard = () => <div className="bg-surface-50 text-surface-900 border-primary-500/25"><span className="text-state-success bg-state-warning/10">Ok</span></div>;\n`
      );

      const res = runGate(srcDir);
      assert.strictEqual(res.status, 0, `Expected pass for semantic tokens, got:\n${res.stdout}\n${res.stderr}`);
      assert.match(res.stdout, /All token, contrast and UI-hygiene checks passed/);
    });
  });

  test('preserves token-exempt-file header exemption', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      fs.writeFileSync(
        path.join(srcDir, 'PrintableDossier.tsx'),
        `// token-exempt-file: print-only A4 layout\nexport const PrintableDossier = () => <div className="bg-emerald-50 text-rose-700 text-slate-900">Print</div>;\n`
      );

      const res = runGate(srcDir);
      assert.strictEqual(res.status, 0, `Expected exempt file to pass, got:\n${res.stdout}\n${res.stderr}`);
      assert.match(res.stdout, /Exempted files: 1/);
    });
  });

  test('verifies .public-editorial and .dark status contrast pairs and blocks text-bearing solid or high-opacity bg-state-* surfaces', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      fs.writeFileSync(
        path.join(srcDir, 'BadBadge.tsx'),
        [
          'export const BadHighOpacity = () => <span className="bg-state-success/60 border border-state-success/80 text-state-success">Verified</span>;',
          'export const BadOverlay = () => <div className="bg-state-error/95 text-state-error">Alert</div>;',
          'export const BadSolid = () => <span className="bg-state-success-solid text-surface-50">Eligible</span>;',
          'export const BadSolidInherited = () => <button className="bg-state-error-solid hover:bg-state-error-solid/90">Save</button>;',
          'export const BadBare = () => <button className="bg-state-warning text-surface-900">Pause</button>;',
          'export const BadHover25 = () => <button className="hover:bg-state-warning/25 text-state-warning">Retry</button>;',
        ].join('\n')
      );

      const failRes = runGate(srcDir);
      assert.notStrictEqual(failRes.status, 0, 'Expected non-zero exit for solid/bare/high-opacity bg-state-* on text-bearing elements');
      assert.match(failRes.stdout, /PASS Public Editorial: Success text on subtle bg/);
      assert.match(failRes.stdout, /Solid or high-opacity bg-state-\* on text-bearing element .*:\s*6/);

      fs.writeFileSync(
        path.join(srcDir, 'BadBadge.tsx'),
        [
          'export const GoodBadge = () => <span className="bg-state-success-bg border border-state-success-border text-state-success">Verified</span>;',
          'export const GoodLowOpacity = () => <span className="bg-state-warning/20 text-state-warning">Pending</span>;',
          'export const GoodSelection = () => <div className="public-editorial bg-surface-950 text-surface-50 selection:bg-state-error/30">Copy</div>;',
          'export const GoodDot = () => <span className="w-2 h-2 rounded-full bg-state-success" aria-hidden="true" />;',
        ].join('\n')
      );

      const passRes = runGate(srcDir);
      assert.strictEqual(passRes.status, 0, `Expected semantic subtle status and decorative dot usages to pass, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /Solid or high-opacity bg-state-\* on text-bearing element .*:\s*0/);
    });
  });

  test('verifies on-solid contrast pairs in all 3 themes and blocks mismatched solid or high-opacity status pairings', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      fs.writeFileSync(
        path.join(srcDir, 'BadSolidPairings.tsx'),
        [
          'export const BadSolidPairings = () => (',
          '  <div>',
          '    <div className="bg-state-error/95 text-state-error">Alert</div>',
          '    <div className="bg-state-success/70 text-surface-600">Card</div>',
          '    <span className="bg-state-success-solid text-state-success">Badge</span>',
          '    <span className="bg-state-warning-solid text-surface-50">Pill</span>',
          '    <button type="button" className="bg-state-error-solid text-fg-on-primary">Save</button>',
          '    <button type="button" className="bg-state-info-solid text-white">Tab</button>',
          '  </div>',
          ');',
        ].join('\n')
      );

      const failRes = runGate(srcDir);
      assert.notStrictEqual(failRes.status, 0, 'Expected non-zero exit for mismatched solid/high-opacity status pairings');
      assert.match(failRes.stdout, /PASS Light Mode: Error text on solid bg.*6\.47:1/);
      assert.match(failRes.stdout, /PASS Dark Mode: Success text on solid bg.*5\.02:1/);
      assert.match(failRes.stdout, /PASS Public Editorial: Warning text on solid bg.*5\.25:1/);
      assert.match(failRes.stdout, /PASS Public Editorial: Info text on solid bg.*5\.93:1/);
      assert.match(failRes.stdout, /Solid or high-opacity bg-state-\* on text-bearing element .*:\s*6/);

      fs.writeFileSync(
        path.join(srcDir, 'BadSolidPairings.tsx'),
        [
          'export const GoodSolidPairings = () => (',
          '  <div>',
          '    <div className="bg-state-error-solid border border-state-error-border text-state-error-on-solid">Alert</div>',
          '    <span className="bg-state-success-solid border border-state-success-border text-state-success-on-solid">Badge</span>',
          '    <button type="button" className="bg-state-warning-solid border border-state-warning-border text-state-warning-on-solid">Pause</button>',
          '    <button type="button" className="bg-state-info-solid border border-state-info-border text-state-info-on-solid">Tab</button>',
          '  </div>',
          ');',
        ].join('\n')
      );

      const passRes = runGate(srcDir);
      assert.strictEqual(passRes.status, 0, `Expected paired on-solid tokens to pass, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /Solid or high-opacity bg-state-\* on text-bearing element .*:\s*0/);
    });
  });

  test('fails on deprecated Tailwind v3 utilities (bg-gradient-to-*, flex-shrink-*, flex-grow*) and passes on canonical v4 utilities', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      fs.writeFileSync(
        path.join(srcDir, 'DeprecatedTailwindWidget.tsx'),
        [
          'export const DeprecatedTailwindWidget = ({ vertical }: { vertical?: boolean }) => (',
          '  <div className={`bg-gradient-to-r before:bg-gradient-to-b bg-gradient-to-${vertical ? "b" : "r"} flex-shrink-0 flex-grow flex-grow-0`}>',
          '    Legacy',
          '  </div>',
          ');',
        ].join('\n')
      );

      const failRes = runGate(srcDir);
      assert.notStrictEqual(failRes.status, 0, 'Expected non-zero exit for deprecated Tailwind v3 utilities');
      assert.match(failRes.stdout, /Deprecated Tailwind v3 utility .*:\s*6/);
      assert.match(failRes.stdout, /DeprecatedTailwindWidget\.tsx: bg-gradient-to-r/);
      assert.match(failRes.stdout, /DeprecatedTailwindWidget\.tsx: bg-gradient-to-b/);
      assert.match(failRes.stdout, /DeprecatedTailwindWidget\.tsx: flex-shrink-0/);
      assert.match(failRes.stdout, /DeprecatedTailwindWidget\.tsx: flex-grow/);
      assert.match(failRes.stdout, /DeprecatedTailwindWidget\.tsx: flex-grow-0/);

      fs.writeFileSync(
        path.join(srcDir, 'DeprecatedTailwindWidget.tsx'),
        [
          '// Comments mentioning bg-gradient-to-r, flex-shrink-0, or flex-grow are ignored',
          'export const CanonicalTailwindWidget = ({ vertical }: { vertical?: boolean }) => (',
          '  <div className={`bg-linear-to-r before:bg-linear-to-b ${vertical ? "bg-linear-to-b" : "bg-linear-to-r"} shrink-0 grow grow-0`}>',
          '    Canonical',
          '  </div>',
          ');',
        ].join('\n')
      );

      const passRes = runGate(srcDir);
      assert.strictEqual(passRes.status, 0, `Expected canonical Tailwind v4 utilities to pass, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /Deprecated Tailwind v3 utility .*:\s*0/);
    });
  });

  test('verifies --border-control and --fg-placeholder contrast pairs and flags raw form controls using decorative borders or low-contrast placeholders', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      fs.writeFileSync(
        path.join(srcDir, 'RawFormControls.tsx'),
        [
          'export const BadForm = () => (',
          '  <form className="border border-border-default">',
          '    <input className="border border-surface-200 placeholder:text-surface-400" />',
          '    <select className="border border-surface-300"><option>A</option></select>',
          '    <textarea className="border border-border-default placeholder:text-surface-500" />',
          '  </form>',
          ');',
        ].join('\n')
      );

      const failRes = runGate(srcDir);
      assert.notStrictEqual(failRes.status, 0, 'Expected non-zero exit for raw form controls with decorative borders or low-contrast placeholders');
      assert.match(failRes.stdout, /PASS Light Mode: Control border on elevated/);
      assert.match(failRes.stdout, /PASS Dark Mode: Control border on muted/);
      assert.match(failRes.stdout, /PASS Public Editorial: Placeholder text on muted/);
      assert.match(failRes.stdout, /Raw form control with decorative border or low-contrast placeholder .*:\s*5/);

      fs.writeFileSync(
        path.join(srcDir, 'RawFormControls.tsx'),
        [
          'export const GoodForm = () => (',
          '  <form className="border border-border-default">',
          '    <input className="border border-border-control placeholder:text-fg-placeholder placeholder:opacity-100" />',
          '    <select className="border border-border-control"><option>A</option></select>',
          '    <textarea className="border border-border-control placeholder:text-fg-placeholder placeholder:opacity-100" />',
          '  </form>',
          ');',
        ].join('\n')
      );

      const passRes = runGate(srcDir);
      assert.strictEqual(passRes.status, 0, `Expected semantic control tokens to pass, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /Raw form control with decorative border or low-contrast placeholder .*:\s*0/);
    });
  });

  test('verifies semantic role contrast pairs and fails closed on dark double-inversions and same-polarity surface pairings', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      fs.writeFileSync(
        path.join(srcDir, 'RegressionFixture.tsx'),
        [
          'export const DoubleInvertedCard = () => (',
          '  <div className="bg-surface-50 dark:bg-surface-900 dark:hover:bg-surface-800 text-surface-900 dark:text-surface-100">',
          '    Broken dark card',
          '  </div>',
          ');',
          'export const SamePolarityDirect = () => (',
          '  <div className="bg-surface-50/95 text-surface-100">Invisible text</div>',
          ');',
          'export const SamePolarityInherited = () => (',
          '  <div className="bg-surface-50/95"><span className="text-surface-100">Inherited mismatch</span></div>',
          ');',
        ].join('\n')
      );

      const failRes = runGate(srcDir);
      assert.notStrictEqual(failRes.status, 0, 'Expected non-zero exit for double-inverted surfaces and same-polarity pairings');
      assert.match(failRes.stdout, /PASS Light Mode Semantic: Primary text \(fg-primary on bg-canvas\)/);
      assert.match(failRes.stdout, /PASS Dark Mode Semantic: Secondary text \(fg-secondary on bg-elevated\)/);
      assert.match(failRes.stdout, /PASS Dark Mode Semantic: Action link \(primary-400 on bg-muted\)/);
      assert.match(failRes.stdout, /Dark-mode double-inverted surface background .*:\s*2/);
      assert.match(failRes.stdout, /Dark-mode double-inverted surface text .*:\s*1/);
      assert.match(failRes.stdout, /Same-polarity surface bg\/text pairing .*:\s*2/);

      fs.writeFileSync(
        path.join(srcDir, 'RegressionFixture.tsx'),
        [
          'export const SemanticCard = () => (',
          '  <div className="bg-elevated hover:bg-muted text-fg-primary border border-border-default">',
          '    <span className="text-fg-secondary">Accessible copy</span>',
          '  </div>',
          ');',
          'export const LowOpacityBadgeOnPrimary = () => (',
          '  <div className="bg-primary-600"><span className="bg-surface-50/20 text-surface-50">Count</span></div>',
          ');',
        ].join('\n')
      );

      const passRes = runGate(srcDir);
      assert.strictEqual(passRes.status, 0, `Expected semantic role tokens and low-opacity overlays to pass, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /Dark-mode double-inverted surface background .*:\s*0/);
      assert.match(passRes.stdout, /Dark-mode double-inverted surface text .*:\s*0/);
      assert.match(passRes.stdout, /Same-polarity surface bg\/text pairing .*:\s*0/);
    });
  });

  test('rejects unbacked animate-in/slide-in/zoom-in classes and raw shadow-* utilities on Radix overlay primitives', () => {
    withTempWorkspace((tmpDir) => {
      const uiDir = path.join(tmpDir, 'src', 'components', 'ui');
      fs.mkdirSync(uiDir, { recursive: true });

      fs.writeFileSync(
        path.join(uiDir, 'Dialog.tsx'),
        [
          'export const BadDialog = () => (',
          '  <div className="bg-elevated text-fg-primary shadow-2xl data-[state=open]:animate-in data-[state=open]:zoom-in-95 data-[state=open]:slide-in-from-bottom">',
          '    Modal',
          '  </div>',
          ');',
        ].join('\n')
      );

      const failRes = runGate(path.join(tmpDir, 'src'));
      assert.notStrictEqual(failRes.status, 0, 'Expected non-zero exit for unbacked animations and raw overlay shadows');
      assert.match(failRes.stdout, /Unbacked animation utility class .*:\s*3/);
      assert.match(failRes.stdout, /Raw shadow-\* utility on Radix overlay primitive .*:\s*1/);

      fs.writeFileSync(
        path.join(uiDir, 'Dialog.tsx'),
        [
          'export const GoodDialog = () => (',
          '  <div className="bg-elevated text-fg-primary shadow-elevation-3 overlay-modal-motion">',
          '    Modal',
          '  </div>',
          ');',
        ].join('\n')
      );

      const passRes = runGate(path.join(tmpDir, 'src'));
      assert.strictEqual(passRes.status, 0, `Expected internal overlay motion and elevation tokens to pass, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /Unbacked animation utility class .*:\s*0/);
      assert.match(passRes.stdout, /Raw shadow-\* utility on Radix overlay primitive .*:\s*0/);
    });
  });

  test('fails default mode on authenticated bg-surface-950 and border-white while allowing .public-editorial, test files, and opacity overlays', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(path.join(srcDir, 'pages', 'app'), { recursive: true });
      fs.mkdirSync(path.join(srcDir, 'components', 'landing'), { recursive: true });
      fs.mkdirSync(path.join(srcDir, 'components', '__tests__'), { recursive: true });

      // Authenticated violations
      fs.writeFileSync(
        path.join(srcDir, 'pages', 'app', 'AuthMap.tsx'),
        'export const AuthMap = () => <div className="bg-surface-950 border border-white">Map</div>;\n'
      );
      // Public editorial & test files should be allowed
      fs.writeFileSync(
        path.join(srcDir, 'pages', 'Landing.tsx'),
        'export const Landing = () => <div className="bg-surface-950 text-surface-50">Hero</div>;\n'
      );
      fs.writeFileSync(
        path.join(srcDir, 'components', 'landing', 'HeroCard.tsx'),
        'export const HeroCard = () => <div className="bg-surface-950 text-surface-50">Card</div>;\n'
      );
      fs.writeFileSync(
        path.join(srcDir, 'pages', 'NotFoundPage.tsx'),
        'export const NotFoundPage = () => <div className="public-editorial bg-surface-950 text-surface-50">404</div>;\n'
      );
      fs.writeFileSync(
        path.join(srcDir, 'components', '__tests__', 'RegexAssertion.unit.test.ts'),
        'export const pattern = /bg-surface-950|border-white/;\n'
      );

      const failRes = runGate(srcDir);
      assert.notStrictEqual(failRes.status, 0, 'Expected default mode to fail on authenticated bg-surface-950 and border-white');
      assert.match(failRes.stdout, /✖ FAIL surface-950 outside \.public-editorial \(LPD-005\): 1/);
      assert.match(failRes.stdout, /✖ FAIL white\/black surface or border utility: 1/);
      assert.match(failRes.stdout, /AuthMap\.tsx/);
      assert.doesNotMatch(failRes.stdout, /Landing\.tsx/);
      assert.doesNotMatch(failRes.stdout, /HeroCard\.tsx/);
      assert.doesNotMatch(failRes.stdout, /NotFoundPage\.tsx/);
      assert.doesNotMatch(failRes.stdout, /RegexAssertion\.unit\.test\.ts/);

      // Fix authenticated file and verify opacity-qualified white/black overlays stay warning-only in default mode
      fs.writeFileSync(
        path.join(srcDir, 'pages', 'app', 'AuthMap.tsx'),
        'export const AuthMap = () => <div className="bg-inverse border border-border-default"><span className="bg-black/40 border border-white/10">Overlay</span></div>;\n'
      );

      const passRes = runGate(srcDir);
      assert.strictEqual(passRes.status, 0, `Expected pass for .public-editorial, test files, and authenticated opacity overlays, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /✔ surface-950 outside \.public-editorial \(LPD-005\): 0/);
      assert.match(passRes.stdout, /✔ white\/black surface or border utility: 0/);
      assert.match(passRes.stdout, /⚠ LEDGER white\/black opacity overlay utility \(authenticated app\): 2/);
    });
  });

  test('fails on undefined --z-* custom properties and raw numeric z-* utilities in map/app surfaces, and passes on semantic z-* tokens', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      const mapDir = path.join(srcDir, 'components', 'map');
      const appDir = path.join(srcDir, 'pages', 'app');
      fs.mkdirSync(mapDir, { recursive: true });
      fs.mkdirSync(appDir, { recursive: true });

      fs.writeFileSync(
        path.join(mapDir, 'BadMapHud.tsx'),
        [
          'export const BadMapHud = () => (',
          '  <div className="relative z-20">',
          '    <div className="absolute inset-0 z-[1] z-[var(--z-missing-layer,25)]">Overlay</div>',
          '  </div>',
          ');',
        ].join('\n')
      );
      fs.writeFileSync(
        path.join(appDir, 'BadAppPage.tsx'),
        [
          'export const BadAppPage = () => (',
          '  <div className="z-0">',
          '    <a href="#main" className="focus:z-[100]">Skip</a>',
          '    <div className="z-40">Bar</div>',
          '  </div>',
          ');',
        ].join('\n')
      );

      const failRes = runGate(srcDir);
      assert.notStrictEqual(failRes.status, 0, 'Expected non-zero exit for undefined --z-* and raw numeric z-* classes');
      assert.match(failRes.stdout, /Undefined --z-\* custom property .*:\s*1/);
      assert.match(failRes.stdout, /--z-missing-layer/);
      assert.match(failRes.stdout, /Raw numeric z-\* utility in map\/app surfaces .*:\s*5/);

      fs.writeFileSync(
        path.join(mapDir, 'BadMapHud.tsx'),
        [
          'export const GoodMapHud = () => (',
          '  <div className="relative z-controls">',
          '    <div className="absolute inset-0 z-status z-[var(--z-banner,20)]">Overlay</div>',
          '  </div>',
          ');',
        ].join('\n')
      );
      fs.writeFileSync(
        path.join(appDir, 'BadAppPage.tsx'),
        [
          'export const GoodAppPage = () => (',
          '  <div className="z-canvas">',
          '    <a href="#main" className="focus:z-modal">Skip</a>',
          '    <div className="z-dock">Bar</div>',
          '  </div>',
          ');',
        ].join('\n')
      );

      const passRes = runGate(srcDir);
      assert.strictEqual(passRes.status, 0, `Expected semantic z-* tokens to pass, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /Undefined --z-\* custom property .*:\s*0/);
      assert.match(passRes.stdout, /Raw numeric z-\* utility in map\/app surfaces .*:\s*0/);
    });
  });

  test('fails on sub-10px arbitrary text utilities, tracks >=10px in ledger (failing under --strict), and respects token-exempt-file', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      fs.writeFileSync(
        path.join(srcDir, 'MicroTextWidget.tsx'),
        [
          'export const MicroTextWidget = () => (',
          '  <div>',
          '    <span className="text-[8px]">Tiny</span>',
          '    <span className="text-[9px] sm:text-[9.5px]">Micro</span>',
          '  </div>',
          ');',
        ].join('\n')
      );
      fs.writeFileSync(
        path.join(srcDir, 'PrintExempt.tsx'),
        '// token-exempt-file: printable A4 dossier\nexport const PrintExempt = () => <span className="text-[9px]">Print</span>;\n'
      );

      const sub10Fail = runGate(srcDir);
      assert.notStrictEqual(sub10Fail.status, 0, 'Expected non-zero exit for sub-10px text utilities');
      assert.match(sub10Fail.stdout, /Sub-10px arbitrary text utility .*:\s*3/);

      fs.writeFileSync(
        path.join(srcDir, 'MicroTextWidget.tsx'),
        [
          'export const SemanticAndLedgerWidget = () => (',
          '  <div>',
          '    <span className="text-caption">Caption</span>',
          '    <span className="text-meta">Meta</span>',
          '    <span className="text-[10px] sm:text-[11px]">Legacy arbitrary</span>',
          '  </div>',
          ');',
        ].join('\n')
      );

      const ledgerPass = runGate(srcDir);
      assert.strictEqual(ledgerPass.status, 0, `Expected >=10px arbitrary text to pass as ledger, got:\n${ledgerPass.stdout}\n${ledgerPass.stderr}`);
      assert.match(ledgerPass.stdout, /Sub-10px arbitrary text utility .*:\s*0/);
      assert.match(ledgerPass.stdout, /⚠ LEDGER Arbitrary pixel text utility >=10px .*:\s*2/);

      const strictFail = runGate(srcDir, ['--strict']);
      assert.notStrictEqual(strictFail.status, 0, 'Expected --strict to fail on >=10px arbitrary text ledger');
      assert.match(strictFail.stdout, /✖ FAIL \(--strict\) Arbitrary pixel text utility >=10px .*:\s*2/);
    });
  });

  test('fails when @font-face variable weight ranges are clamped in CSS and passes when unlocked', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });
      fs.writeFileSync(
        path.join(srcDir, 'Clean.tsx'),
        'export const Clean = () => <span className="text-caption font-mono font-bold">ERF 1234</span>;\n'
      );

      const realCss = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
      const clampedCssPath = path.join(tmpDir, 'clamped.css');
      const clampedCss = realCss
        .replace('font-weight: 400 800;', 'font-weight: 400 500;')
        .replace('font-weight: 100 900;', 'font-weight: 300 700;');
      fs.writeFileSync(clampedCssPath, clampedCss);

      const clampedFail = runGate(srcDir, ['--css-path', clampedCssPath]);
      assert.notStrictEqual(clampedFail.status, 0, 'Expected clamped @font-face ranges to fail');
      assert.match(clampedFail.stdout, /✖ FAIL @font-face "Inter": declared 300 700 \(expected 100 900\)/);
      assert.match(clampedFail.stdout, /✖ FAIL @font-face "JetBrains Mono": declared 400 500 \(expected 400 800\)/);

      const unlockedPass = runGate(srcDir);
      assert.strictEqual(unlockedPass.status, 0, `Expected unlocked src/index.css to pass, got:\n${unlockedPass.stdout}\n${unlockedPass.stderr}`);
      assert.match(unlockedPass.stdout, /✔ PASS @font-face "Inter": declared 100 900 \(expected 100 900\)/);
      assert.match(unlockedPass.stdout, /✔ PASS @font-face "JetBrains Mono": declared 400 800 \(expected 400 800\)/);
    });
  });

  test('fails on dark:(from|via|to)-surface-(700|800|900) gradient stops, unprefixed dark surface + light text, and text-white on light surface (direct & conditional inherited)', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      const appDir = path.join(srcDir, 'pages', 'app');
      fs.mkdirSync(appDir, { recursive: true });

      fs.writeFileSync(
        path.join(appDir, 'ContrastRegressions.tsx'),
        [
          'export const DarkGrad = () => (',
          '  <div className="bg-linear-to-r from-primary-50 dark:from-surface-700 dark:via-surface-900 dark:to-surface-800">Grad</div>',
          ');',
          'export const UnprefixedDarkDirect = () => (',
          '  <button type="button" className="bg-surface-900 text-white">Save</button>',
          ');',
          'export const UnprefixedDarkInherited = () => (',
          '  <div className="bg-linear-to-br from-primary-900 to-surface-900"><span className="text-primary-200">Badge</span></div>',
          ');',
          'export const WhiteOnLightDirect = () => (',
          '  <div className="bg-surface-50 text-white">Invisible</div>',
          ');',
          'export const WhiteOnLightConditionalInherited = ({ active }: { active: boolean }) => (',
          '  <div className={active ? "bg-primary-50" : "bg-surface-100"}><h3 className="text-white">Title</h3></div>',
          ');',
        ].join('\n')
      );

      const failRes = runGate(srcDir);
      assert.notStrictEqual(failRes.status, 0, 'Expected non-zero exit for dark gradient stops, dark-surface + light-text, and text-white on light surface');
      assert.match(failRes.stdout, /PASS Light Mode: Overlay scrim foreground \(overlay-fg on overlay-scrim\)/);
      assert.match(failRes.stdout, /PASS Dark Mode: Overlay scrim foreground \(overlay-fg on overlay-scrim\)/);
      assert.match(failRes.stdout, /Dark-mode double-inverted surface background or gradient stop .*:\s*3/);
      assert.match(failRes.stdout, /Unprefixed dark surface-\(800\|900\) paired with non-inverting light text .*:\s*2/);
      assert.match(failRes.stdout, /text-white over light bg-surface-\(50\|100\|200\) .*:\s*2/);

      fs.writeFileSync(
        path.join(appDir, 'ContrastRegressions.tsx'),
        [
          'export const SemanticGrad = () => (',
          '  <div className="bg-linear-to-r from-primary-50 via-elevated to-canvas dark:from-primary-900/40 dark:via-elevated dark:to-canvas">Grad</div>',
          ');',
          'export const SemanticButton = () => (',
          '  <button type="button" className="bg-primary-fill text-fg-on-primary">Save</button>',
          ');',
          'export const OverlayBadge = () => (',
          '  <div className="bg-overlay-scrim/85 text-overlay-fg">Photo HUD</div>',
          ');',
          'export const SemanticCardTitle = ({ active }: { active: boolean }) => (',
          '  <div className={active ? "bg-primary-tint" : "bg-elevated"}><h3 className="text-fg-primary">Title</h3></div>',
          ');',
        ].join('\n')
      );

      const passRes = runGate(srcDir);
      assert.strictEqual(passRes.status, 0, `Expected semantic and overlay-scrim replacements to pass, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /Dark-mode double-inverted surface background or gradient stop .*:\s*0/);
      assert.match(passRes.stdout, /Unprefixed dark surface-\(800\|900\) paired with non-inverting light text .*:\s*0/);
      assert.match(passRes.stdout, /text-white over light bg-surface-\(50\|100\|200\) .*:\s*0/);
    });
  });

  test('enforces the ratcheted legacy surface-* reference ceiling', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });
      fs.writeFileSync(
        path.join(srcDir, 'LegacyPanel.tsx'),
        'export const LegacyPanel = () => <div className="bg-surface-50 border-surface-200 text-surface-900">Panel</div>;\n'
      );

      const failRes = runGate(srcDir, ['--max-legacy-surface-refs', '2']);
      assert.notStrictEqual(failRes.status, 0, 'Expected non-zero exit when legacy surface-* ceiling is exceeded');
      assert.match(failRes.stdout, /✖ FAIL Legacy surface-\* reference ceiling exceeded: 3 > 2/);

      const passRes = runGate(srcDir, ['--max-legacy-surface-refs', '3']);
      assert.strictEqual(passRes.status, 0, `Expected pass at exact ceiling, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /✔ Legacy surface-\* reference ceiling: 3 \/ 3/);
    });
  });

  test('verifies @theme --shadow-2xs..2xl and --shadow-elevation-1/2/3 resolve via :root/.dark tokens and flags raw box-shadow rules in CSS', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });
      fs.writeFileSync(
        path.join(srcDir, 'CleanCard.tsx'),
        'export const CleanCard = () => <div className="bg-elevated text-fg-primary shadow-md shadow-primary-600/20">Card</div>;\n'
      );

      const realCss = fs.readFileSync(path.resolve('src/index.css'), 'utf8');

      // 1. Real src/index.css must pass all shadow contract checks
      const passRes = runGate(srcDir);
      assert.strictEqual(passRes.status, 0, `Expected src/index.css to pass shadow contract, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /✔ PASS @theme --shadow-2xs: resolves via --shadow-color-2xs in :root and \.dark/);
      assert.match(passRes.stdout, /✔ PASS @theme --shadow-md: resolves via --shadow-color-md, --shadow-color-md-secondary in :root and \.dark/);
      assert.match(passRes.stdout, /✔ PASS @theme --shadow-2xl: resolves via --shadow-color-2xl in :root and \.dark/);
      assert.match(passRes.stdout, /✔ PASS @theme --shadow-elevation-2: resolves via --elevation-2 in :root and \.dark/);
      assert.match(passRes.stdout, /✔ PASS Raw hardcoded box-shadow declarations in CSS: 0/);

      // 2. Hardcoded box-shadow and unbacked @theme --shadow-md must fail
      const brokenCssPath = path.join(tmpDir, 'broken-shadows.css');
      const brokenCss = realCss
        .replace(
          '--shadow-md: 0 4px 6px -1px var(--shadow-color-md), 0 2px 4px -2px var(--shadow-color-md-secondary);',
          '--shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1);'
        )
        .replace(
          'box-shadow: var(--elevation-2);',
          'box-shadow: 0 10px 30px -5px rgba(0, 0, 0, 0.1);'
        );
      fs.writeFileSync(brokenCssPath, brokenCss);

      const failRes = runGate(srcDir, ['--css-path', brokenCssPath]);
      assert.notStrictEqual(failRes.status, 0, 'Expected hardcoded @theme shadow and raw box-shadow rule to fail');
      assert.match(failRes.stdout, /✖ FAIL @theme --shadow-md: .*does not reference any :root\/\.dark custom property/);
      assert.match(failRes.stdout, /✖ FAIL Raw hardcoded box-shadow declarations in CSS: 1/);

      // 3. Missing .dark custom property backing must fail
      const missingDarkCssPath = path.join(tmpDir, 'missing-dark-shadow.css');
      const missingDarkCss = realCss.replace('--shadow-color-2xl: rgb(0 0 0 / 0.55);', '');
      fs.writeFileSync(missingDarkCssPath, missingDarkCss);

      const missingDarkFail = runGate(srcDir, ['--css-path', missingDarkCssPath]);
      assert.notStrictEqual(missingDarkFail.status, 0, 'Expected missing .dark --shadow-color-2xl to fail');
      assert.match(missingDarkFail.stdout, /✖ FAIL @theme --shadow-2xl: missing in \.dark \(--shadow-color-2xl\)/);

      // 4. Comma-separated var() box-shadows pass and pathological malformed var() input fails in linear time
      const multiVarCssPath = path.join(tmpDir, 'multi-var-shadow.css');
      fs.writeFileSync(
        multiVarCssPath,
        `${realCss}\n.stacked-shadow { box-shadow: var(--elevation-1), var(--elevation-2, none); }\n`
      );
      const multiVarPass = runGate(srcDir, ['--css-path', multiVarCssPath]);
      assert.strictEqual(multiVarPass.status, 0, `Expected comma-separated var() box-shadow to pass, got:\n${multiVarPass.stdout}`);

      const adversarialCssPath = path.join(tmpDir, 'adversarial-shadow.css');
      const adversarialVal = `var(---,${'( )var(---,'.repeat(40)}!`;
      fs.writeFileSync(
        adversarialCssPath,
        `${realCss}\n.adversarial-shadow { box-shadow: ${adversarialVal}; }\n`
      );
      const t0 = performance.now();
      const adversarialFail = runGate(srcDir, ['--css-path', adversarialCssPath]);
      const elapsedMs = performance.now() - t0;
      assert.notStrictEqual(adversarialFail.status, 0, 'Expected malformed adversarial var() box-shadow to fail');
      assert.match(adversarialFail.stdout, /✖ FAIL Raw hardcoded box-shadow declarations in CSS: 1/);
      assert.ok(elapsedMs < 5000, `Expected linear-time parsing of adversarial box-shadow, took ${elapsedMs.toFixed(1)}ms`);
    });
  });

  test('verifies fg-inverse on bg-inverse contrast across all 3 themes and blocks conflicting unprefixed bg-* color utilities inside cn() or className strings', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      fs.writeFileSync(
        path.join(srcDir, 'BadgeConflict.tsx'),
        [
          'declare function cn(...inputs: unknown[]): string;',
          'export const ConflictingBadge = ({ active }: { active?: boolean }) => (',
          '  <span',
          '    className={cn(',
          '      "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs",',
          '      {',
          '        "border-transparent bg-surface-900 bg-muted text-surface-50 hover:bg-surface-900/80": active,',
          '      }',
          '    )}',
          '  >',
          '    Default',
          '  </span>',
          ');',
          'export const ConflictingCard = () => (',
          '  <div className="bg-surface-50 p-4 rounded-xl bg-state-warning-bg text-state-warning">Card</div>',
          ');',
        ].join('\n')
      );

      const failRes = runGate(srcDir);
      assert.notStrictEqual(failRes.status, 0, 'Expected non-zero exit for conflicting unprefixed bg-* utilities');
      assert.match(failRes.stdout, /PASS Light Mode Semantic: Inverse text \(fg-inverse on bg-inverse\)/);
      assert.match(failRes.stdout, /PASS Dark Mode Semantic: Inverse text \(fg-inverse on bg-inverse\)/);
      assert.match(failRes.stdout, /PASS Public Editorial: Inverse text \(fg-inverse on bg-inverse\)/);
      assert.match(
        failRes.stdout,
        /✖ FAIL Conflicting unprefixed bg-\* color utilities in a single class string or cn\(\) object key: 2/
      );
      assert.match(failRes.stdout, /bg-surface-900 \+ bg-muted/);
      assert.match(failRes.stdout, /bg-surface-50 \+ bg-state-warning-bg/);

      fs.writeFileSync(
        path.join(srcDir, 'BadgeConflict.tsx'),
        [
          'declare function cn(...inputs: unknown[]): string;',
          'export const AccessibleBadge = ({ active }: { active?: boolean }) => (',
          '  <span',
          '    className={cn(',
          '      "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs",',
          '      {',
          '        "border-transparent dark:border-border-default bg-inverse text-fg-inverse hover:bg-inverse/80": active,',
          '      }',
          '    )}',
          '  >',
          '    Default',
          '  </span>',
          ');',
          'export const NonColorBgUtilities = () => (',
          '  <div className="bg-elevated bg-no-repeat bg-center bg-cover text-fg-primary">Card</div>',
          ');',
        ].join('\n')
      );

      const passRes = runGate(srcDir);
      assert.strictEqual(
        passRes.status,
        0,
        `Expected bg-inverse + text-fg-inverse and non-color bg-* utilities to pass, got:\n${passRes.stdout}\n${passRes.stderr}`
      );
      assert.match(
        passRes.stdout,
        /✔ Conflicting unprefixed bg-\* color utilities in a single class string or cn\(\) object key: 0/
      );
    });
  });

  test('verifies semantic primary tint contrast across :root/.dark/.public-editorial and rejects un-dark-overridden bg-primary-50/100 in authenticated app files', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      const appDir = path.join(srcDir, 'pages', 'app');
      const compDir = path.join(srcDir, 'components', 'agent');
      fs.mkdirSync(appDir, { recursive: true });
      fs.mkdirSync(compDir, { recursive: true });

      // 1. Failing fixture: un-dark-overridden bg-primary-50/100 across JSX, modifiers, and non-JSX string maps
      fs.writeFileSync(
        path.join(appDir, 'PrimaryTintViolations.tsx'),
        [
          'const ROLE_BADGE = "bg-primary-100 text-primary-700 border-primary-200";',
          'export const Violations = ({ active }: { active: boolean }) => (',
          '  <div>',
          '    <div className="bg-primary-50 text-surface-900">Card</div>',
          '    <div className={active ? "bg-primary-50/70 border-primary-200" : "bg-elevated"}>Tab</div>',
          '    <button type="button" className="bg-elevated hover:bg-primary-50 hover:text-primary-700">Action</button>',
          '    <input type="file" aria-label="Upload" className="file:bg-primary-50 hover:file:bg-primary-100" />',
          '    <span className={ROLE_BADGE}>Role</span>',
          '  </div>',
          ');',
        ].join('\n')
      );

      const failRes = runGate(srcDir);
      assert.notStrictEqual(failRes.status, 0, 'Expected non-zero exit for un-dark-overridden bg-primary-50/100 utilities');
      assert.match(failRes.stdout, /PASS Light Mode Primary Tint: fg-primary-tint on bg-primary-tint/);
      assert.match(failRes.stdout, /PASS Dark Mode Primary Tint: fg-primary on bg-primary-tint over bg-canvas/);
      assert.match(failRes.stdout, /PASS Dark Mode Primary Tint: fg-primary-tint on bg-primary-tint-strong over bg-elevated/);
      assert.match(failRes.stdout, /PASS Public Editorial Primary Tint: fg-primary-tint on bg-primary-tint over bg-elevated/);
      assert.match(failRes.stdout, /✖ FAIL Un-dark-overridden bg-primary-50\/100 utility .*:\s*6/);

      // 2. Passing fixture: semantic primary tint tokens + explicit dark:bg-* override
      fs.writeFileSync(
        path.join(appDir, 'PrimaryTintViolations.tsx'),
        [
          'const ROLE_BADGE = "bg-primary-tint-strong text-fg-primary-tint border-primary-tint";',
          'export const SemanticTints = ({ active }: { active: boolean }) => (',
          '  <div>',
          '    <div className="bg-primary-tint border border-primary-tint text-fg-primary">Card</div>',
          '    <div className={active ? "bg-primary-tint border-primary-tint" : "bg-elevated"}>Tab</div>',
          '    <button type="button" className="bg-elevated text-fg-primary-tint border border-primary-tint hover:bg-primary-tint-strong">Action</button>',
          '    <input type="file" aria-label="Upload" className="file:bg-primary-tint file:text-fg-primary-tint hover:file:bg-primary-tint-strong" />',
          '    <div className="bg-primary-50 dark:bg-primary-950/40 text-fg-primary">Explicit dark override</div>',
          '    <span className={ROLE_BADGE}>Role</span>',
          '  </div>',
          ');',
        ].join('\n')
      );

      const passRes = runGate(srcDir);
      assert.strictEqual(passRes.status, 0, `Expected semantic primary tint tokens and dark:bg-* override to pass, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /✔ Un-dark-overridden bg-primary-50\/100 utility .*:\s*0/);

      // 3. Regressing .dark --bg-primary-tint to un-adapted light #f0f7ff must fail WCAG contrast
      const realCss = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
      const regressedCssPath = path.join(tmpDir, 'regressed-primary-tint.css');
      const regressedCss = realCss.replace(
        '--bg-primary-tint: rgba(56, 189, 248, 0.12);',
        '--bg-primary-tint: #f0f7ff;'
      );
      fs.writeFileSync(regressedCssPath, regressedCss);

      const contrastFailRes = runGate(srcDir, ['--css-path', regressedCssPath]);
      assert.notStrictEqual(contrastFailRes.status, 0, 'Expected regressed .dark --bg-primary-tint (#f0f7ff) to fail contrast gate');
      assert.match(contrastFailRes.stdout, /✖ FAIL Dark Mode Primary Tint: fg-primary on bg-primary-tint/);
    });
  });

  test('blocks dimmed semantic state text (text-state-*/* and opacity-{0..95} in state containers) while allowing disabled, decorative, hover-reveal, and non-state surfaces', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      fs.mkdirSync(srcDir, { recursive: true });

      fs.writeFileSync(
        path.join(srcDir, 'DimmedStateText.tsx'),
        [
          'export const BadSlashAlpha = () => <p className="text-state-warning/90">Warning</p>;',
          'export const BadDarkSlashAlpha = () => <p className="text-state-warning dark:text-state-warning/80">Warning</p>;',
          'export const BadInheritedOpacity = () => (',
          '  <div className="bg-state-warning-bg text-state-warning">',
          '    <p className="opacity-90">Dimmed body copy</p>',
          '  </div>',
          ');',
          'export const BadOwnOpacity = () => <span className="bg-state-error/10 text-state-error opacity-80">Error</span>;',
        ].join('\n')
      );

      const failRes = runGate(srcDir);
      assert.notStrictEqual(failRes.status, 0, 'Expected dimmed semantic state text to fail');
      assert.match(failRes.stdout, /Dimmed semantic state text .*:\s*4/);

      fs.writeFileSync(
        path.join(srcDir, 'DimmedStateText.tsx'),
        [
          'export const GoodFullOpacity = () => (',
          '  <div className="bg-state-warning-bg border border-state-warning-border text-state-warning">',
          '    <strong className="font-semibold">Title</strong>',
          '    <p className="text-current">Body copy at 100% opacity</p>',
          '    <span className="text-fg-secondary">Neutral secondary copy</span>',
          '    <button type="button" className="disabled:opacity-50" disabled>Retry</button>',
          '    <span className="opacity-60" aria-hidden="true">|</span>',
          '    <span className="animate-ping bg-state-success opacity-75" />',
          '    <button type="button" className="opacity-0 group-hover:opacity-100">Dismiss</button>',
          '  </div>',
          ');',
          'export const GoodNonStateSurface = () => (',
          '  <div className="bg-elevated text-fg-primary">',
          '    <p className="text-sm opacity-90">Toast description on neutral surface</p>',
          '  </div>',
          ');',
          'export const GoodDecorativeIcon = () => <span className="text-state-success/50" aria-hidden="true" />;',
        ].join('\n')
      );

      const passRes = runGate(srcDir);
      assert.strictEqual(passRes.status, 0, `Expected full-opacity state text and allowed exclusions to pass, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /Dimmed semantic state text .*:\s*0/);
    });
  });

  test('fails on text-surface-400 and dark:text-surface-400 in authenticated workspace text/controls while allowing .public-editorial and decorative icons', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      const appDir = path.join(srcDir, 'pages', 'app');
      const uiDir = path.join(srcDir, 'components', 'ui');
      const landingDir = path.join(srcDir, 'components', 'landing');
      fs.mkdirSync(appDir, { recursive: true });
      fs.mkdirSync(uiDir, { recursive: true });
      fs.mkdirSync(landingDir, { recursive: true });

      // Authenticated violations: direct text node, dark:text-surface-400, conditional class, IconButton, and non-JSX config map
      fs.writeFileSync(
        path.join(appDir, 'WorkspacePanel.tsx'),
        [
          'export const WorkspacePanel = ({ active }: { active: boolean }) => (',
          '  <div className="bg-elevated border border-surface-400">',
          '    <span className="text-xs text-surface-400">Disclaimer</span>',
          '    <p className={active ? "text-fg-primary" : "text-surface-600 dark:text-surface-400"}>Status</p>',
          '    <IconButton icon={Search} label="Search" className="text-surface-400" />',
          '    <Search className="w-4 h-4 text-surface-400" />',
          '    <span aria-hidden="true" className="text-surface-400"><Search className="w-4 h-4" /></span>',
          '  </div>',
          ');',
        ].join('\n')
      );
      fs.writeFileSync(
        path.join(uiDir, 'StatusMap.tsx'),
        `export const BADGE_STYLES = { UNAVAILABLE: 'bg-surface-500/15 text-surface-600 dark:text-surface-400' };\n`
      );
      // Public editorial routes must remain allowed
      fs.writeFileSync(
        path.join(srcDir, 'pages', 'LandingPage.tsx'),
        'export const LandingPage = () => <p className="text-surface-400">Editorial subtitle</p>;\n'
      );
      fs.writeFileSync(
        path.join(landingDir, 'FooterNote.tsx'),
        'export const FooterNote = () => <span className="text-surface-400 dark:text-surface-400">Footer note</span>;\n'
      );

      const failRes = runGate(srcDir);
      assert.notStrictEqual(failRes.status, 0, 'Expected non-zero exit for workspace text-surface-400 usages');
      assert.match(failRes.stdout, /✖ FAIL Low-contrast text-surface-400 on authenticated workspace text or control .*:\s*4/);
      assert.match(failRes.stdout, /WorkspacePanel\.tsx:3/);
      assert.match(failRes.stdout, /WorkspacePanel\.tsx:4/);
      assert.match(failRes.stdout, /WorkspacePanel\.tsx:5/);
      assert.match(failRes.stdout, /StatusMap\.tsx:1/);
      assert.doesNotMatch(failRes.stdout, /WorkspacePanel\.tsx:6/);
      assert.doesNotMatch(failRes.stdout, /WorkspacePanel\.tsx:7/);
      assert.doesNotMatch(failRes.stdout, /LandingPage\.tsx/);
      assert.doesNotMatch(failRes.stdout, /FooterNote\.tsx/);

      // Migrate workspace violations to text-fg-secondary while keeping decorative icons, border-surface-400, and .public-editorial
      fs.writeFileSync(
        path.join(appDir, 'WorkspacePanel.tsx'),
        [
          'export const WorkspacePanel = ({ active }: { active: boolean }) => (',
          '  <div className="bg-elevated border border-surface-400">',
          '    <span className="text-xs text-fg-secondary">Disclaimer</span>',
          '    <p className={active ? "text-fg-primary" : "text-fg-secondary"}>Status</p>',
          '    <IconButton icon={Search} label="Search" className="text-fg-secondary" />',
          '    <Search className="w-4 h-4 text-surface-400" />',
          '    <span aria-hidden="true" className="text-surface-400"><Search className="w-4 h-4" /></span>',
          '  </div>',
          ');',
        ].join('\n')
      );
      fs.writeFileSync(
        path.join(uiDir, 'StatusMap.tsx'),
        `export const BADGE_STYLES = { UNAVAILABLE: 'bg-surface-500/15 text-fg-secondary' };\n`
      );

      const passRes = runGate(srcDir);
      assert.strictEqual(passRes.status, 0, `Expected migrated workspace + .public-editorial + decorative icons to pass, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /✔ Low-contrast text-surface-400 on authenticated workspace text or control .*:\s*0/);
    });
  });

  test('traverses JSX inside self-closing and opening element attributes while resetting inherited bg across detached render props', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      const appDir = path.join(srcDir, 'pages', 'app');
      fs.mkdirSync(appDir, { recursive: true });

      fs.writeFileSync(
        path.join(appDir, 'AttributeJsxRegressions.tsx'),
        [
          'export const TooltipAndSlotViolations = ({ Tooltip, Panel }: { Tooltip: any; Panel: any }) => (',
          '  <div>',
          '    <Tooltip',
          '      content={({ active }: { active: boolean }) => active ? (',
          '        <div className="bg-surface-900 text-white">',
          '          <span className="text-primary-400">2026</span>',
          '        </div>',
          '      ) : null}',
          '    />',
          '    <Panel',
          '      leadingSlot={',
          '        <button type="button" aria-label="Drag" className="text-fg-secondary hover:bg-surface-800 hover:text-white">',
          '          Drag',
          '        </button>',
          '      }',
          '      headerSlot={<div className="bg-surface-50 text-surface-100">Header</div>}',
          '    >',
          '      <span>Body</span>',
          '    </Panel>',
          '  </div>',
          ');',
        ].join('\n')
      );

      const failRes = runGate(srcDir);
      assert.notStrictEqual(failRes.status, 0, 'Expected attribute-nested JSX violations to fail');
      assert.match(failRes.stdout, /Unprefixed dark surface-\(800\|900\) paired with non-inverting light text .*:\s*3/);
      assert.match(failRes.stdout, /Same-polarity surface bg\/text pairing .*:\s*1/);

      fs.writeFileSync(
        path.join(appDir, 'AttributeJsxRegressions.tsx'),
        [
          'export const TooltipAndSlotClean = ({ Tooltip, Panel }: { Tooltip: any; Panel: any }) => (',
          '  <div className="bg-surface-900 text-surface-100">',
          '    <Tooltip',
          '      content={({ active }: { active: boolean }) => active ? (',
          '        <div className="bg-elevated text-fg-primary border border-border-default">',
          '          <span className="text-fg-secondary">2026</span>',
          '        </div>',
          '      ) : null}',
          '    />',
          '    <Tooltip',
          '      content={() => <span className="text-fg-primary">Detached portal resets inherited bg</span>}',
          '    />',
          '    <Panel',
          '      leadingSlot={',
          '        <button type="button" aria-label="Drag" className="bg-muted text-fg-secondary hover:text-fg-primary hover:bg-canvas">',
          '          Drag',
          '        </button>',
          '      }',
          '      headerSlot={<div className="bg-elevated text-fg-primary">Header</div>}',
          '    >',
          '      <span>Body</span>',
          '    </Panel>',
          '  </div>',
          ');',
        ].join('\n')
      );

      const passRes = runGate(srcDir);
      assert.strictEqual(passRes.status, 0, `Expected semantic attribute JSX and detached render prop reset to pass, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /Unprefixed dark surface-\(800\|900\) paired with non-inverting light text .*:\s*0/);
      assert.match(passRes.stdout, /Same-polarity surface bg\/text pairing .*:\s*0/);
    });
  });

  test('inspects custom *ClassName props for inverted dark surfaces and same-polarity surface pairings', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      const appDir = path.join(srcDir, 'pages', 'app');
      fs.mkdirSync(appDir, { recursive: true });

      fs.writeFileSync(
        path.join(appDir, 'CustomClassNameRegressions.tsx'),
        [
          'export const CustomClassNameViolations = ({ SortableTableHead, Widget }: { SortableTableHead: any; Widget: any }) => (',
          '  <div>',
          '    <SortableTableHead className="bg-surface-900" buttonClassName="gap-1 hover:text-white">Col</SortableTableHead>',
          '    <Widget panelClassName="bg-surface-900 text-white" headerClassName="bg-surface-50 text-surface-100" />',
          '  </div>',
          ');',
        ].join('\n')
      );

      const failRes = runGate(srcDir);
      assert.notStrictEqual(failRes.status, 0, 'Expected custom *ClassName violations to fail');
      assert.match(failRes.stdout, /Unprefixed dark surface-\(800\|900\) paired with non-inverting light text .*:\s*2/);
      assert.match(failRes.stdout, /buttonClassName inherited bg-surface-900 \+ hover:text-white/);
      assert.match(failRes.stdout, /panelClassName bg-surface-900 \+ text-white/);
      assert.match(failRes.stdout, /Same-polarity surface bg\/text pairing .*:\s*1/);
      assert.match(failRes.stdout, /headerClassName bg-surface-50 \+ text-surface-100/);

      fs.writeFileSync(
        path.join(appDir, 'CustomClassNameRegressions.tsx'),
        [
          'export const CustomClassNameClean = ({ SortableTableHead, Widget }: { SortableTableHead: any; Widget: any }) => (',
          '  <div>',
          '    <SortableTableHead className="bg-muted text-fg-secondary" buttonClassName="gap-1 hover:text-fg-primary">Col</SortableTableHead>',
          '    <Widget panelClassName="bg-elevated text-fg-primary" headerClassName="bg-surface-50 hover:bg-primary-600 hover:text-white" />',
          '  </div>',
          ');',
        ].join('\n')
      );

      const passRes = runGate(srcDir);
      assert.strictEqual(passRes.status, 0, `Expected semantic *ClassName props to pass, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /Unprefixed dark surface-\(800\|900\) paired with non-inverting light text .*:\s*0/);
      assert.match(passRes.stdout, /Same-polarity surface bg\/text pairing .*:\s*0/);
    });
  });

  test('detects inline style var(--color-surface-800/900) backgrounds paired with non-inverting or low-contrast foreground variables', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      const appDir = path.join(srcDir, 'pages', 'app');
      fs.mkdirSync(appDir, { recursive: true });

      fs.writeFileSync(
        path.join(appDir, 'InlineStyleRegressions.tsx'),
        [
          'export const InlineStyleViolations = ({ Tooltip }: { Tooltip: any }) => (',
          '  <div>',
          '    <Tooltip',
          '      contentStyle={{ backgroundColor: "var(--color-surface-900)", color: "var(--color-fg-primary)" }}',
          '      itemStyle={{ color: "var(--color-primary-500)" }}',
          '      labelStyle={{ color: "var(--color-surface-500)" }}',
          '    />',
          '    <div style={{ background: "var(--color-surface-800)", color: "white" }}>Inverted</div>',
          '  </div>',
          ');',
        ].join('\n')
      );

      const failRes = runGate(srcDir);
      assert.notStrictEqual(failRes.status, 0, 'Expected inverted inline style objects to fail');
      assert.match(failRes.stdout, /Inline style var\(--color-surface-800\/900\) paired with non-inverting or low-contrast foreground .*:\s*2/);
      assert.match(failRes.stdout, /contentStyle:var\(--color-surface-900\)/);
      assert.match(failRes.stdout, /style:var\(--color-surface-800\)/);

      fs.writeFileSync(
        path.join(appDir, 'InlineStyleRegressions.tsx'),
        [
          'export const InlineStyleClean = ({ Tooltip }: { Tooltip: any }) => (',
          '  <div>',
          '    <Tooltip',
          '      contentStyle={{ backgroundColor: "var(--chart-tooltip-bg)", color: "var(--chart-tooltip-fg)" }}',
          '      itemStyle={{ color: "var(--chart-tooltip-fg)" }}',
          '      labelStyle={{ color: "var(--chart-tooltip-fg)" }}',
          '    />',
          '    <Tooltip contentStyle={{ background: "var(--surface-900)", color: "var(--surface-50)" }} />',
          '    <div style={{ backgroundColor: "var(--bg-elevated)", color: "var(--fg-primary)" }}>Semantic</div>',
          '  </div>',
          ');',
        ].join('\n')
      );

      const passRes = runGate(srcDir);
      assert.strictEqual(passRes.status, 0, `Expected semantic and opposite-polarity inline styles to pass, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /Inline style var\(--color-surface-800\/900\) paired with non-inverting or low-contrast foreground .*:\s*0/);
    });
  });

  test('fails closed on active border-border-default buttons while preserving verified WCAG 2.2 SC 1.4.11 exclusions', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      const uiDir = path.join(srcDir, 'components', 'ui');
      fs.mkdirSync(uiDir, { recursive: true });

      fs.writeFileSync(
        path.join(uiDir, 'IconButton.tsx'),
        [
          'const variants = {',
          '  ghost: "text-fg-secondary hover:bg-muted",',
          '  surface: "bg-muted text-fg-primary border border-border-default",',
          '} as const;',
          'export const IconButton = () => <button aria-label="Close" className={variants.surface}>X</button>;',
        ].join('\n')
      );

      fs.writeFileSync(
        path.join(srcDir, 'ButtonBorderFixture.tsx'),
        [
          'export const FailingButtons = ({ Button, IconButton, X, ready }: any) => (',
          '  <div>',
          '    <button type="button" className="border border-border-default bg-elevated text-fg-primary">Export</button>',
          '    <button type="button" className="border border-border-default/70 bg-elevated/90 text-fg-primary">Filter</button>',
          '    <Button variant="outline" className="bg-elevated border-border-default text-fg-primary">Map</Button>',
          '    <IconButton icon={X} label="Clear" className="border border-border-default" />',
          '    <div role="button" className="border border-border-default bg-muted text-fg-primary">Custom</div>',
          '    <button type="button" disabled={!ready} className={ready ? "border border-border-default bg-elevated" : "border-transparent bg-muted"}>Clear</button>',
          '  </div>',
          ');',
        ].join('\n')
      );

      const failRes = runGate(srcDir);
      assert.notStrictEqual(failRes.status, 0, 'Expected non-zero exit for active buttons with border-border-default');
      assert.match(failRes.stdout, /Active button with decorative border-border-default .*:\s*7/);
      assert.match(failRes.stdout, /IconButton\.tsx:\d+ \(button primitive variants uses border-border-default/);
      assert.match(failRes.stdout, /ButtonBorderFixture\.tsx:\d+ \(<button> uses border-border-default/);
      assert.match(failRes.stdout, /ButtonBorderFixture\.tsx:\d+ \(<button> uses border-border-default\/70/);
      assert.match(failRes.stdout, /ButtonBorderFixture\.tsx:\d+ \(<Button> uses border-border-default/);
      assert.match(failRes.stdout, /ButtonBorderFixture\.tsx:\d+ \(<IconButton> uses border-border-default/);
      assert.match(failRes.stdout, /ButtonBorderFixture\.tsx:\d+ \(<div role="button"> uses border-border-default/);

      fs.writeFileSync(
        path.join(uiDir, 'IconButton.tsx'),
        [
          'const variants = {',
          '  ghost: "text-fg-secondary hover:bg-muted",',
          '  surface: "bg-muted text-fg-primary border border-border-control",',
          '} as const;',
          'export const IconButton = () => <button aria-label="Close" className={variants.surface}>X</button>;',
        ].join('\n')
      );

      fs.writeFileSync(
        path.join(srcDir, 'ButtonBorderFixture.tsx'),
        [
          'export const PassingButtons = ({ Button, IconButton, X, ready, cn }: any) => (',
          '  <div>',
          '    <button type="button" className="border border-border-control bg-elevated text-fg-primary">Export</button>',
          '    <Button variant="outline" className="bg-elevated text-fg-primary">Map</Button>',
          '    <IconButton variant="surface" icon={X} label="Clear" />',
          '    <button type="button" className="border-b border-border-default/70 w-full text-left">Legend Header</button>',
          '    <button type="button" className="border-l border-border-default/70 px-2">Split Caret</button>',
          '    <button type="button" disabled={!ready} className={cn("border", ready ? "border-primary-500/30 bg-primary-500/10" : "border-border-default bg-muted")}>Use Selected</button>',
          '    <button type="button" disabled className="border border-border-default bg-muted">Unavailable</button>',
          '    <button type="button" className="border border-border-subtle hover:border-border-default bg-muted">Activity Row</button>',
          '    <button type="button" className="bg-primary-fill text-fg-on-primary border border-border-default">Primary</button>',
          '    <div className="bg-linear-to-r from-state-warning via-state-error to-state-warning text-state-error-on-solid">',
          '      <Button variant="outline" className="bg-surface-50 text-state-error border-border-default">End View-As</Button>',
          '    </div>',
          '  </div>',
          ');',
        ].join('\n')
      );

      const passRes = runGate(srcDir);
      assert.strictEqual(passRes.status, 0, `Expected migrated buttons and WCAG 1.4.11 exclusions to pass, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /Active button with decorative border-border-default .*:\s*0/);
    });
  });

  test('classifies AppRouteShell public tools as adaptive and blocks light-mode text-primary-300/400 outside explicit dark containers', () => {
    withTempWorkspace((tmpDir) => {
      const srcDir = path.join(tmpDir, 'src');
      const pagesDir = path.join(srcDir, 'pages');
      const appDir = path.join(srcDir, 'pages', 'app');
      const uiDir = path.join(srcDir, 'components', 'ui');
      fs.mkdirSync(pagesDir, { recursive: true });
      fs.mkdirSync(appDir, { recursive: true });
      fs.mkdirSync(uiDir, { recursive: true });

      // Adaptive public tool pages under AppRouteShell must NOT be misclassified as editorial
      // even when top-level under src/pages/ or mentioning public-editorial in comments.
      const adaptivePublicTools = [
        'HospitalityScreenerPage.tsx',
        'SecondDwellingScreenerPage.tsx',
        'MicroDeveloperScreenerPage.tsx',
        'StrScreenerPage.tsx',
        'RatesCalculatorPage.tsx',
        'VerifyReportPage.tsx',
        'SemigrationScreenerPage.tsx',
      ];
      for (const fileName of adaptivePublicTools) {
        fs.writeFileSync(
          path.join(pagesDir, fileName),
          [
            '// Comment mentioning public-editorial must not exempt an adaptive page',
            `export const ${fileName.replace('.tsx', '')} = () => (`,
            '  <div className="bg-canvas text-fg-primary">',
            '    <span className="text-primary-400">Badge</span>',
            '    <button type="button" className="border border-border-control bg-muted hover:text-primary-400">Action</button>',
            '  </div>',
            ');',
          ].join('\n')
        );
      }

      // Config object in adaptive workspace page + translucent dark container must fail
      fs.writeFileSync(
        path.join(appDir, 'DealsFixture.tsx'),
        [
          "export const STAGES = [{ color: 'text-primary-400', text: 'text-primary-300' }];",
          'export const DealsFixture = () => (',
          '  <div className="bg-primary-950/40">',
          '    <span className="text-primary-300">Low contrast on translucent bg</span>',
          '  </div>',
          ');',
        ].join('\n')
      );

      // True PublicLayout editorial page and InlineLink editorial variant must remain allowed
      fs.writeFileSync(
        path.join(pagesDir, 'Landing.tsx'),
        'export const Landing = () => <span className="text-primary-400 hover:text-primary-300">Editorial</span>;\n'
      );
      fs.writeFileSync(
        path.join(uiDir, 'InlineLink.tsx'),
        [
          'const TONE_CLASSES = {',
          "  default: 'text-primary-600 hover:text-primary-700 dark:text-primary-400 dark:hover:text-primary-300',",
          "  editorial: 'text-primary-400 hover:text-primary-300',",
          '};',
          'export const InlineLink = () => <a href="/" className={TONE_CLASSES.default}>Link</a>;',
        ].join('\n')
      );

      const failRes = runGate(srcDir);
      assert.notStrictEqual(failRes.status, 0, 'Expected non-zero exit for light-mode text-primary-300/400 on adaptive files');
      assert.match(failRes.stdout, /Low-contrast light-mode text-primary-300\/400 on adaptive surface .*:\s*17/);
      for (const fileName of adaptivePublicTools) {
        assert.match(failRes.stdout, new RegExp(`${fileName}:4 \\(text-primary-400`));
        assert.match(failRes.stdout, new RegExp(`${fileName}:5 \\(hover:text-primary-400`));
      }
      assert.match(failRes.stdout, /DealsFixture\.tsx:1 \(text-primary-400/);
      assert.match(failRes.stdout, /DealsFixture\.tsx:1 \(text-primary-300/);
      assert.match(failRes.stdout, /DealsFixture\.tsx:4 \(text-primary-300/);
      assert.doesNotMatch(failRes.stdout, /Landing\.tsx/);
      assert.doesNotMatch(failRes.stdout, /InlineLink\.tsx/);

      // Migrate adaptive files to adaptive pairs, semantic tints, and explicit opaque dark containers
      for (const fileName of adaptivePublicTools) {
        fs.writeFileSync(
          path.join(pagesDir, fileName),
          [
            `export const ${fileName.replace('.tsx', '')} = () => (`,
            '  <div className="bg-canvas text-fg-primary">',
            '    <span className="bg-primary-tint border border-primary-tint text-fg-primary-tint">Badge</span>',
            '    <span className="text-primary-600 dark:text-primary-400">KPI</span>',
            '    <button type="button" className="border border-border-control bg-muted hover:text-primary-600 dark:hover:text-primary-300">Action</button>',
            '  </div>',
            ');',
          ].join('\n')
        );
      }

      fs.writeFileSync(
        path.join(appDir, 'DealsFixture.tsx'),
        [
          "export const STAGES = [{ color: 'text-primary-600 dark:text-primary-400', bg: 'bg-primary-tint', text: 'text-fg-primary-tint' }];",
          'export const DealsFixture = () => (',
          '  <div>',
          '    <div className="bg-primary-950 text-primary-100">',
          '      <span className="text-primary-300">Outcome label on opaque dark container</span>',
          '    </div>',
          '    <div className="bg-overlay-scrim/85 text-primary-300">HUD overlay</div>',
          '  </div>',
          ');',
        ].join('\n')
      );

      const passRes = runGate(srcDir);
      assert.strictEqual(passRes.status, 0, `Expected migrated adaptive files and explicit dark containers to pass, got:\n${passRes.stdout}\n${passRes.stderr}`);
      assert.match(passRes.stdout, /Low-contrast light-mode text-primary-300\/400 on adaptive surface .*:\s*0/);
    });
  });
});
