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
 * ============================================================
 */
import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { Linter } from 'eslint';

let Dialog: typeof import('../Dialog').Dialog;
let DialogContent: typeof import('../Dialog').DialogContent;
let DialogTitle: typeof import('../Dialog').DialogTitle;
let DialogDescription: typeof import('../Dialog').DialogDescription;
let AlertDialog: typeof import('../AlertDialog').AlertDialog;
let AlertDialogContent: typeof import('../AlertDialog').AlertDialogContent;
let AlertDialogTitle: typeof import('../AlertDialog').AlertDialogTitle;
let AlertDialogDescription: typeof import('../AlertDialog').AlertDialogDescription;
let Drawer: typeof import('../Drawer').Drawer;
let DrawerContent: typeof import('../Drawer').DrawerContent;
let DrawerTitle: typeof import('../Drawer').DrawerTitle;
let DrawerDescription: typeof import('../Drawer').DrawerDescription;
let Sheet: typeof import('../Sheet').Sheet;
let SheetContent: typeof import('../Sheet').SheetContent;
let SheetTitle: typeof import('../Sheet').SheetTitle;
let SheetDescription: typeof import('../Sheet').SheetDescription;
let NonModalDrawer: typeof import('../Sheet').NonModalDrawer;
let NonModalDrawerTitle: typeof import('../Sheet').NonModalDrawerTitle;

let dom: JSDOM;
let container: HTMLElement;
let root: Root;
const originalEventTarget = globalThis.EventTarget;

async function setupDom() {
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
  const [{ createRoot }, dialogMod, alertMod, drawerMod, sheetMod] = await Promise.all([
    import('react-dom/client'),
    import('../Dialog'),
    import('../AlertDialog'),
    import('../Drawer'),
    import('../Sheet'),
  ]);
  Dialog = dialogMod.Dialog;
  DialogContent = dialogMod.DialogContent;
  DialogTitle = dialogMod.DialogTitle;
  DialogDescription = dialogMod.DialogDescription;
  AlertDialog = alertMod.AlertDialog;
  AlertDialogContent = alertMod.AlertDialogContent;
  AlertDialogTitle = alertMod.AlertDialogTitle;
  AlertDialogDescription = alertMod.AlertDialogDescription;
  Drawer = drawerMod.Drawer;
  DrawerContent = drawerMod.DrawerContent;
  DrawerTitle = drawerMod.DrawerTitle;
  DrawerDescription = drawerMod.DrawerDescription;
  Sheet = sheetMod.Sheet;
  SheetContent = sheetMod.SheetContent;
  SheetTitle = sheetMod.SheetTitle;
  SheetDescription = sheetMod.SheetDescription;
  NonModalDrawer = sheetMod.NonModalDrawer;
  NonModalDrawerTitle = sheetMod.NonModalDrawerTitle;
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

  test('all 8 Radix overlay primitives use internal motion utilities and shadow-elevation tokens backed by src/index.css', () => {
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
  });

  test('non-Radix UI primitives, map HUD shells, and global map controls use semantic elevation tokens without raw shadows', () => {
    const stripComments = (source: string) =>
      source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const rawShadowRe = /(?<![a-zA-Z0-9_-])shadow-(?:2xs|xs|sm|md|lg|xl|2xl)\b/;

    const uiPrimitiveContracts: Array<{ file: string; elevations: string[] }> = [
      { file: 'src/components/ui/Card.tsx', elevations: ['shadow-elevation-1'] },
      { file: 'src/components/ui/ViewportHudShell.tsx', elevations: ['shadow-elevation-3'] },
      { file: 'src/components/ui/DepthCard.tsx', elevations: ['shadow-elevation-3'] },
      { file: 'src/components/ui/Button.tsx', elevations: ['shadow-elevation-1', 'shadow-elevation-2'] },
      { file: 'src/components/ui/Tabs.tsx', elevations: ['shadow-elevation-1'] },
      { file: 'src/components/ui/Textarea.tsx', elevations: ['shadow-elevation-1'] },
      { file: 'src/components/ui/Switch.tsx', elevations: ['shadow-elevation-2'] },
      { file: 'src/components/ui/PermissionToggle.tsx', elevations: ['shadow-elevation-2'] },
      { file: 'src/components/ui/ConnectionDashboard.tsx', elevations: ['shadow-elevation-1'] },
      { file: 'src/components/ui/DataStatusBanner.tsx', elevations: ['shadow-elevation-1'] },
      { file: 'src/components/ui/SourceBadge.tsx', elevations: ['shadow-elevation-1'] },
      { file: 'src/components/ui/ConfidenceBadge.tsx', elevations: ['shadow-elevation-1'] },
    ];

    const mapHudContracts: Array<{ file: string; elevations: string[] }> = [
      { file: 'src/components/map/FeaturePopup.tsx', elevations: ['shadow-elevation-1', 'shadow-elevation-2', 'shadow-elevation-3'] },
      { file: 'src/components/map/DockedHUDToolbar.tsx', elevations: ['shadow-elevation-1', 'shadow-elevation-3'] },
      { file: 'src/components/map/DrawToolbar.tsx', elevations: ['shadow-elevation-1', 'shadow-elevation-3'] },
      { file: 'src/components/map/SiteMeasurementHUD.tsx', elevations: ['shadow-elevation-1', 'shadow-elevation-2', 'shadow-elevation-3'] },
      { file: 'src/components/map/controls/UnifiedMapControlStack.tsx', elevations: ['shadow-elevation-3'] },
      { file: 'src/components/map/controls/MapStatusHUD.tsx', elevations: ['shadow-elevation-3'] },
      { file: 'src/components/map/drawer/DrawerShell.tsx', elevations: ['shadow-elevation-3'] },
      { file: 'src/components/map/toolbars/SpatialActionPill.tsx', elevations: ['shadow-elevation-3'] },
    ];

    for (const { file, elevations } of [...uiPrimitiveContracts, ...mapHudContracts]) {
      const src = stripComments(fs.readFileSync(path.resolve(process.cwd(), file), 'utf8'));
      for (const token of elevations) {
        assert.ok(src.includes(token), `${file} must use ${token}`);
      }
      assert.doesNotMatch(src, rawShadowRe, `${file} must not use raw shadow-* utilities`);
    }

    // ViewportHudShell must stay free of GIS vendor imports so public bundles stay lean
    const hudShellSrc = stripComments(
      fs.readFileSync(path.resolve(process.cwd(), 'src/components/ui/ViewportHudShell.tsx'), 'utf8')
    );
    assert.doesNotMatch(hudShellSrc, /from\s+['"](?:maplibre-gl|@turf\/|react-map-gl)/, 'ViewportHudShell must not import MapLibre or Turf');

    // Global map controls in src/index.css must use elevation tokens
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
    const layersBtnRule = css.match(/#layers-toggle-btn\s*\{[^}]*\}/)?.[0] ?? '';
    const layersBtnHoverRule = css.match(/#layers-toggle-btn:hover\s*\{[^}]*\}/)?.[0] ?? '';
    const maplibreCtrlRule = css.match(/\.maplibre-ctrl-group\s*\{[^}]*\}/)?.[0] ?? '';

    assert.match(layersBtnRule, /box-shadow:\s*var\(--elevation-2\);/, '#layers-toggle-btn must use var(--elevation-2)');
    assert.match(layersBtnHoverRule, /shadow-elevation-3/, '#layers-toggle-btn:hover must use shadow-elevation-3');
    assert.doesNotMatch(layersBtnHoverRule, rawShadowRe, '#layers-toggle-btn:hover must not use raw shadow-*');
    assert.match(maplibreCtrlRule, /!shadow-elevation-2/, '.maplibre-ctrl-group must use !shadow-elevation-2');
    assert.doesNotMatch(maplibreCtrlRule, rawShadowRe, '.maplibre-ctrl-group must not use raw shadow-*');
  });

  test('NonModalDrawer renders inline with modal={false}, suppresses outside dismiss, and restores focus to trigger or fallbackFocusSelector', async () => {
    let dismissCount = 0;
    let setDrawerOpen!: React.Dispatch<React.SetStateAction<boolean>>;

    function Harness({ removeTriggerOnOpen }: { removeTriggerOnOpen?: boolean }) {
      const [open, setOpen] = React.useState(false);
      setDrawerOpen = setOpen;
      return (
        <main>
          <button type="button" data-testid="fallback-landmark">
            Map Controls
          </button>
          {(!removeTriggerOnOpen || !open) && (
            <button type="button" data-testid="drawer-trigger" onClick={() => setOpen(true)}>
              Open Drawer
            </button>
          )}
          <div data-testid="outside-canvas">MapLibre Canvas</div>
          <NonModalDrawer
            open={open}
            onOpenChange={(next) => {
              if (!next) dismissCount += 1;
              setOpen(next);
            }}
            fallbackFocusSelector='[data-testid="fallback-landmark"]'
            data-testid="non-modal-drawer"
          >
            <NonModalDrawerTitle>Workspace Drawer</NonModalDrawerTitle>
            <input type="text" data-testid="drawer-input" />
            <button type="button" data-testid="drawer-close" onClick={() => setOpen(false)}>
              Close
            </button>
          </NonModalDrawer>
        </main>
      );
    }

    await act(async () => {
      root.render(<Harness />);
    });

    const trigger = container.querySelector<HTMLButtonElement>('[data-testid="drawer-trigger"]')!;
    await act(async () => {
      trigger.focus();
      setDrawerOpen(true);
    });

    // Inline (portal=false): rendered inside #root, not portaled outside
    const dialog = container.querySelector<HTMLElement>('[data-testid="non-modal-drawer"]');
    assert.ok(dialog, 'NonModalDrawer must render inline inside container when portal={false}');
    assert.equal(dialog.getAttribute('role'), 'dialog');
    assert.equal(dialog.getAttribute('aria-modal'), null, 'modal={false} must not set aria-modal="true"');
    assert.equal(
      dom.window.document.body.querySelector('div.bg-inverse\\/60'),
      null,
      'showOverlay={false} must omit backdrop scrim'
    );

    // Outside pointerdown must NOT dismiss the non-modal drawer (MapLibre canvas stays interactive)
    const outsideCanvas = container.querySelector<HTMLElement>('[data-testid="outside-canvas"]')!;
    await act(async () => {
      outsideCanvas.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true, cancelable: true }));
    });
    assert.ok(
      container.querySelector('[data-testid="non-modal-drawer"]'),
      'Pointer interaction on MapLibre canvas must not dismiss NonModalDrawer'
    );
    assert.equal(dismissCount, 0);

    // Escape inside an editable input must NOT dismiss the drawer
    const input = container.querySelector<HTMLInputElement>('[data-testid="drawer-input"]')!;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    assert.ok(
      container.querySelector('[data-testid="non-modal-drawer"]'),
      'Escape inside an input must not dismiss NonModalDrawer'
    );
    assert.equal(dismissCount, 0);

    // Closing via close button restores focus to trigger (not document.body)
    const closeBtn = container.querySelector<HTMLButtonElement>('[data-testid="drawer-close"]')!;
    await act(async () => {
      closeBtn.focus();
      setDrawerOpen(false);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
    assert.equal(container.querySelector('[data-testid="non-modal-drawer"]'), null);
    assert.equal(
      dom.window.document.activeElement,
      trigger,
      'onCloseAutoFocus must restore focus to the trigger control'
    );

    // Fallback focus restoration when trigger is detached or opened from document.body
    await act(async () => {
      root.render(<Harness removeTriggerOnOpen />);
    });
    const detachedTrigger = container.querySelector<HTMLButtonElement>('[data-testid="drawer-trigger"]')!;
    await act(async () => {
      detachedTrigger.focus();
      setDrawerOpen(true);
    });
    await act(async () => {
      dom.window.document.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
    assert.notEqual(
      dom.window.document.activeElement,
      dom.window.document.body,
      'Focus must never be left on document.body after close'
    );
  });
});
