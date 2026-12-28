/**
 * ============================================================
 * FILE: src/components/ui/__tests__/overlayPrimitives.unit.test.tsx
 * PURPOSE:
 *   Unit and regression test suite for shared Radix UI overlay primitives
 *   (Dialog, AlertDialog, Drawer, Sheet) and the custom ESLint guardrail
 *   (eslint-rules/no-raw-fixed-overlay.cjs).
 *
 * RESPONSIBILITIES:
 *   - Verify Dialog and AlertDialog render with z-dialog (100) and canonical bg-inverse/60 scrim
 *   - Verify Drawer and Sheet render with z-drawer (50) so dialogs always stack above drawers
 *   - Verify DialogContent supports size presets, top alignment, and hideCloseButton
 *   - Verify custom-rules/no-raw-fixed-overlay rejects hand-rolled fixed inset-0 overlays
 *     outside src/components/ui/ while allowing src/components/ui/ primitives
 *   - Verify tw-animate-css is installed/imported and all 8 Radix overlay primitives use
 *     semantic shadow-elevation-{1,2,3} tokens without raw shadow-md/lg/2xl regressions
 * ============================================================
 */
import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { Linter } from 'eslint';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '../Dialog';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
} from '../AlertDialog';
import { Drawer, DrawerContent, DrawerTitle, DrawerDescription } from '../Drawer';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '../Sheet';

let dom: JSDOM;
let container: HTMLElement;
let root: Root;
const originalEventTarget = globalThis.EventTarget;

function setupDom() {
  dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'https://capewise.test/app/map',
  });
  (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as unknown as Record<string, unknown>).window = dom.window;
  (globalThis as unknown as Record<string, unknown>).document = dom.window.document;
  (globalThis as unknown as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as unknown as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as unknown as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as unknown as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as unknown as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as unknown as Record<string, unknown>).EventTarget = dom.window.EventTarget;
  (globalThis as unknown as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
  (globalThis as unknown as Record<string, unknown>).KeyboardEvent = dom.window.KeyboardEvent;
  (globalThis as unknown as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as unknown as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as unknown as Record<string, unknown>).NodeFilter = dom.window.NodeFilter;
  (globalThis as unknown as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle;
  container = dom.window.document.getElementById('root')!;
  root = createRoot(container);
}

function teardownDom() {
  act(() => {
    root.unmount();
  });
  dom.window.close();
  globalThis.EventTarget = originalEventTarget;
}

describe('Shared Radix overlay primitives and z-index hierarchy', () => {
  beforeEach(setupDom);
  afterEach(teardownDom);

  test('Dialog renders in portal with z-dialog, bg-inverse/60 scrim, size presets, top align, and hideCloseButton', () => {
    act(() => {
      root.render(
        <Dialog open={true}>
          <DialogContent size="2xl" align="top" hideCloseButton data-testid="test-dialog">
            <DialogTitle>Command Palette</DialogTitle>
            <DialogDescription>Search workspace entities</DialogDescription>
          </DialogContent>
        </Dialog>
      );
    });

    const dialogEl = dom.window.document.body.querySelector('[role="dialog"]');
    assert.ok(dialogEl, 'Dialog must render role="dialog" in document.body portal');
    assert.ok(dialogEl.className.includes('z-dialog'), 'DialogContent must use z-dialog');
    assert.ok(dialogEl.className.includes('shadow-elevation-3'), 'DialogContent must use shadow-elevation-3');
    assert.ok(dialogEl.className.includes('max-w-2xl'), 'DialogContent size="2xl" must apply max-w-2xl');
    assert.ok(dialogEl.className.includes('top-16'), 'DialogContent align="top" must anchor near top');
    assert.strictEqual(
      dialogEl.querySelector('button[aria-label="Close dialog"]'),
      null,
      'hideCloseButton must omit built-in close button'
    );

    const overlayEl = Array.from<HTMLDivElement>(dom.window.document.body.querySelectorAll('div')).find((el) =>
      el.className.includes('bg-inverse/60')
    );
    assert.ok(overlayEl, 'DialogOverlay must render canonical bg-inverse/60 scrim');
    assert.ok(overlayEl.className.includes('z-dialog'), 'DialogOverlay must use z-dialog');
  });

  test('AlertDialog renders with role="alertdialog" and z-dialog', () => {
    act(() => {
      root.render(
        <AlertDialog open={true}>
          <AlertDialogContent>
            <AlertDialogTitle>Delete item</AlertDialogTitle>
            <AlertDialogDescription>This action cannot be undone.</AlertDialogDescription>
          </AlertDialogContent>
        </AlertDialog>
      );
    });

    const alertEl = dom.window.document.body.querySelector('[role="alertdialog"]');
    assert.ok(alertEl, 'AlertDialog must render role="alertdialog"');
    assert.ok(alertEl.className.includes('z-dialog'), 'AlertDialogContent must use z-dialog');
    assert.ok(alertEl.className.includes('shadow-elevation-3'), 'AlertDialogContent must use shadow-elevation-3');
  });

  test('Drawer and Sheet render with z-drawer so dialogs stack above drawers', () => {
    act(() => {
      root.render(
        <>
          <Drawer open={true}>
            <DrawerContent>
              <DrawerTitle>Bottom Drawer</DrawerTitle>
              <DrawerDescription>Drawer description</DrawerDescription>
            </DrawerContent>
          </Drawer>
          <Sheet open={true}>
            <SheetContent side="right" hideCloseButton>
              <SheetTitle>Side Sheet</SheetTitle>
              <SheetDescription>Sheet description</SheetDescription>
            </SheetContent>
          </Sheet>
        </>
      );
    });

    const dialogs = Array.from<HTMLElement>(dom.window.document.body.querySelectorAll('[role="dialog"]'));
    assert.strictEqual(dialogs.length, 2, 'Both Drawer and Sheet must render portaled dialogs');
    for (const el of dialogs) {
      assert.ok(el.className.includes('z-drawer'), 'Drawer and Sheet must use z-drawer (50)');
      assert.ok(!el.className.includes('z-dialog'), 'Drawer and Sheet must not use z-dialog');
      assert.ok(el.className.includes('shadow-elevation-3'), 'Drawer and Sheet must use shadow-elevation-3');
    }
  });

  test('custom-rules/no-raw-fixed-overlay flags raw fixed inset-0 overlays outside src/components/ui/', async () => {
    const rulePath = path.resolve(process.cwd(), 'eslint-rules/no-raw-fixed-overlay.cjs');
    const rule = (await import(rulePath)).default ?? (await import(rulePath));

    const linter = new Linter({ configType: 'flat' });
    const config: Linter.Config[] = [
      {
        files: ['**/*.tsx'],
        languageOptions: {
          ecmaVersion: 2022,
          parserOptions: { ecmaFeatures: { jsx: true } },
        },
        plugins: {
          'custom-rules': { rules: { 'no-raw-fixed-overlay': rule } },
        },
        rules: {
          'custom-rules/no-raw-fixed-overlay': 'error',
        },
      },
    ];

    const badFeatureModal = `
      export function BadModal() {
        return <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center"><div /></div>;
      }
    `;
    const badResults = linter.verify(badFeatureModal, config, {
      filename: 'src/components/map/BadModal.tsx',
    });
    assert.strictEqual(badResults.length, 1, 'Raw fixed inset-0 modal in feature dir must be flagged');
    assert.strictEqual(badResults[0].ruleId, 'custom-rules/no-raw-fixed-overlay');

    const uiPrimitiveAllowed = linter.verify(badFeatureModal, config, {
      filename: 'src/components/ui/Dialog.tsx',
    });
    assert.strictEqual(uiPrimitiveAllowed.length, 0, 'src/components/ui/ primitives must be exempt');

    const decorativeBg = `
      export function Hero() {
        return <div className="pointer-events-none fixed inset-0 z-[1]" aria-hidden="true" />;
      }
    `;
    const decorativeResults = linter.verify(decorativeBg, config, {
      filename: 'src/pages/Landing.tsx',
    });
    assert.strictEqual(decorativeResults.length, 0, 'Decorative low-z pointer-events-none backdrop must be allowed');

    // Verify all 4 unmounted legacy overlay files are removed
    const legacyPaths = [
      'src/components/evidence/EvidenceWorkbench.tsx',
      'src/components/report/ReportPreflightModal.tsx',
      'src/components/suburb/SuburbAcknowledgementGate.tsx',
      'src/components/suburb/SuburbAcknowledgementBanner.tsx',
    ];
    for (const rel of legacyPaths) {
      assert.strictEqual(fs.existsSync(path.resolve(process.cwd(), rel)), false, `${rel} should be removed`);
    }
  });

  test('tw-animate-css is installed, imported in src/index.css, and covered by reduced-motion rules', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const hasTwAnimate = Boolean(
      pkg.dependencies?.['tw-animate-css'] || pkg.devDependencies?.['tw-animate-css']
    );
    assert.ok(hasTwAnimate, 'package.json must include tw-animate-css');

    const indexCss = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
    assert.match(
      indexCss,
      /@import\s+"tailwindcss";\r?\n@import\s+"tw-animate-css";/,
      'src/index.css must import tw-animate-css directly after tailwindcss'
    );
    assert.match(
      indexCss,
      /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?animation-duration:\s*0\.01ms\s*!important;[\s\S]*?\.animate-spin\s*\{\s*animation-duration:\s*1s\s*!important;/,
      'prefers-reduced-motion: reduce must collapse animation-duration to 0.01ms while exempting .animate-spin'
    );
    assert.match(
      indexCss,
      /:root\[data-reduce-motion="true"\]\s*\*[\s\S]*?animation-duration:\s*0\.01ms\s*!important;[\s\S]*?:root\[data-reduce-motion="true"\]\s*\.animate-spin\s*\{\s*animation-duration:\s*1s\s*!important;/,
      ':root[data-reduce-motion="true"] must collapse animation-duration to 0.01ms while exempting .animate-spin'
    );
  });

  test('all 8 Radix overlay primitives use internal motion utilities, semantic shadow-elevation tokens, and no conflicting center slide transforms', () => {
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');

    const requiredKeyframes = [
      'cw-fade-in',
      'cw-fade-out',
      'cw-modal-in',
      'cw-modal-out',
      'cw-popover-in',
      'cw-popover-out',
      'cw-slide-in-top',
      'cw-slide-out-top',
      'cw-slide-in-bottom',
      'cw-slide-out-bottom',
      'cw-slide-in-left',
      'cw-slide-out-left',
      'cw-slide-in-right',
      'cw-slide-out-right',
      'cw-toast-in-top',
      'cw-toast-in-bottom',
      'cw-toast-out-right',
    ];
    for (const kf of requiredKeyframes) {
      assert.match(css, new RegExp(`@keyframes\\s+${kf}\\b`), `src/index.css must define @keyframes ${kf}`);
    }

    const requiredUtilities = [
      'overlay-backdrop-motion',
      'overlay-modal-motion',
      'overlay-drawer-motion',
      'overlay-sheet-top-motion',
      'overlay-sheet-bottom-motion',
      'overlay-sheet-left-motion',
      'overlay-sheet-right-motion',
      'overlay-popover-motion',
      'overlay-toast-motion',
      'motion-enter-fade',
      'motion-enter-up',
      'motion-enter-down',
      'motion-enter-pop',
    ];
    for (const util of requiredUtilities) {
      assert.match(css, new RegExp(`@utility\\s+${util}\\b`), `src/index.css must define @utility ${util}`);
    }

    // Reduced motion overrides must collapse all custom animations to 0.01ms
    assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?animation-duration:\s*0\.01ms !important;/);
    assert.match(css, /:root\[data-reduce-motion="true"\] \*[\s\S]*?animation-duration:\s*0\.01ms !important;/);

    const primitiveContracts: Array<{ file: string; motion: string[]; elevation: string }> = [
      { file: 'src/components/ui/Dialog.tsx', motion: ['overlay-backdrop-motion', 'overlay-modal-motion'], elevation: 'shadow-elevation-3' },
      { file: 'src/components/ui/AlertDialog.tsx', motion: ['overlay-backdrop-motion', 'overlay-modal-motion'], elevation: 'shadow-elevation-3' },
      { file: 'src/components/ui/Drawer.tsx', motion: ['overlay-backdrop-motion', 'overlay-drawer-motion'], elevation: 'shadow-elevation-3' },
      { file: 'src/components/ui/Sheet.tsx', motion: ['overlay-backdrop-motion', 'overlay-sheet-top-motion', 'overlay-sheet-bottom-motion', 'overlay-sheet-left-motion', 'overlay-sheet-right-motion'], elevation: 'shadow-elevation-3' },
      { file: 'src/components/ui/DropdownMenu.tsx', motion: ['overlay-popover-motion'], elevation: 'shadow-elevation-2' },
      { file: 'src/components/ui/Tooltip.tsx', motion: ['overlay-popover-motion'], elevation: 'shadow-elevation-1' },
      { file: 'src/components/ui/select.tsx', motion: ['overlay-popover-motion'], elevation: 'shadow-elevation-2' },
      { file: 'src/components/ui/Toast.tsx', motion: ['overlay-toast-motion'], elevation: 'shadow-elevation-2' },
    ];

    for (const { file, motion, elevation } of primitiveContracts) {
      const src = fs
        .readFileSync(path.resolve(process.cwd(), file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      for (const m of motion) {
        assert.ok(src.includes(m), `${file} must use ${m}`);
      }
      assert.ok(src.includes(elevation), `${file} must use ${elevation}`);
      assert.doesNotMatch(src, /(?<![a-zA-Z0-9_-])shadow-(?:2xs|xs|sm|md|lg|xl|2xl)\b/, `${file} must not use raw shadow-* utilities`);
    }

    // Centered Dialog and AlertDialog must not combine Tailwind v4 translate-x-[-50%] with
    // legacy center slide transforms (causes double-translation jump).
    for (const centeredFile of ['Dialog.tsx', 'AlertDialog.tsx']) {
      const raw = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ui', centeredFile), 'utf8');
      const codeOnly = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      assert.doesNotMatch(
        codeOnly,
        /\bslide-(?:in-from|out-to)-(?:left-1\/2|top-\[48%\])/,
        `${centeredFile} must not combine centered translate with legacy center slide transforms`
      );
    }
  });
});
