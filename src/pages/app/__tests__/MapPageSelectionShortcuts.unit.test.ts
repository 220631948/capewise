/**
 * ============================================================
 * FILE: src/pages/app/__tests__/MapPageSelectionShortcuts.unit.test.ts
 * PURPOSE:
 *   Unit tests for WCAG 2.2 SC 2.1.4 compliant map selection keyboard
 *   shortcuts and editable target guards exported from MapPage.tsx.
 *
 * RESPONSIBILITIES:
 *   - Verify bare digits 1-4 and Cmd/Ctrl/Alt/Shift-only combinations do not
 *     trigger map selection modes
 *   - Verify Alt+Shift with Digit1 through Digit4 resolves single, multi,
 *     lasso, and box modes regardless of shifted/Option e.key symbols
 *   - Verify INPUT, TEXTAREA, SELECT, contenteditable elements/ancestors, and
 *     ARIA textbox/combobox/listbox roles are treated as editable targets
 *   - Verify static wiring in MapPage.tsx preserves Escape dismissal and
 *     preventDefault() on matched selection shortcuts
 *
 * ARCHITECTURE ROLE:
 *   Focused regression suite for /app/map keyboard shortcut accessibility.
 *   Runs via: npx tsx --test src/pages/app/__tests__/MapPageSelectionShortcuts.unit.test.ts
 *
 * KEY ELEMENTS:
 *   - isEditableKeyboardTarget assertions
 *   - resolveMapSelectionShortcut assertions
 *   - Static source contract assertions for MapPage.tsx
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/pages/app/MapPage (isEditableKeyboardTarget, resolveMapSelectionShortcut)
 *
 * DATA FLOW:
 *   Input: synthetic keyboard event objects, target mocks, and MapPage.tsx source
 *   Output: pass/fail assertions on shortcut resolution and target filtering
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside Alt+Shift selection shortcut modifier guard.
 *
 * AI AGENT NOTES:
 *   - Never reintroduce bare single-character digit shortcuts without a
 *     WCAG 2.2 SC 2.1.4 turn-off/remap mechanism.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isEditableKeyboardTarget,
  resolveMapSelectionShortcut,
  type MapSelectionShortcutEvent,
} from '@/pages/app/MapPage';

function makeKeyEvent(
  overrides: Partial<MapSelectionShortcutEvent> = {},
): MapSelectionShortcutEvent {
  return {
    altKey: false,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    code: 'Digit1',
    key: '1',
    target: { tagName: 'DIV' } as unknown as EventTarget,
    ...overrides,
  };
}

test('resolveMapSelectionShortcut resolves Alt+Shift+Digit1..4 to selection modes', () => {
  const cases: Array<{ code: string; key: string; expected: 'single' | 'multi' | 'lasso' | 'box' }> = [
    { code: 'Digit1', key: '!', expected: 'single' },
    { code: 'Digit2', key: '@', expected: 'multi' },
    { code: 'Digit3', key: '#', expected: 'lasso' },
    { code: 'Digit4', key: '$', expected: 'box' },
    // macOS Option+Shift can emit non-ASCII symbols while e.code remains Digit1..4
    { code: 'Digit1', key: '⁄', expected: 'single' },
    { code: 'Digit2', key: '€', expected: 'multi' },
  ];

  for (const { code, key, expected } of cases) {
    assert.equal(
      resolveMapSelectionShortcut(
        makeKeyEvent({
          altKey: true,
          shiftKey: true,
          code,
          key,
        }),
      ),
      expected,
      `Expected Alt+Shift+${code} (key=${key}) to resolve to ${expected}`,
    );
  }
});

test('resolveMapSelectionShortcut ignores bare digits 1-4 and non-Alt+Shift modifier combos', () => {
  for (const digit of ['1', '2', '3', '4']) {
    const code = `Digit${digit}`;

    // Bare single-character digit (WCAG 2.2 SC 2.1.4 violation if handled)
    assert.equal(
      resolveMapSelectionShortcut(makeKeyEvent({ code, key: digit })),
      null,
      `Bare ${digit} must not trigger selection mode`,
    );

    // Ctrl+1..4 (reserved for map presets)
    assert.equal(
      resolveMapSelectionShortcut(makeKeyEvent({ ctrlKey: true, code, key: digit })),
      null,
      `Ctrl+${digit} must not trigger selection mode`,
    );

    // Cmd/Meta+1..4 (reserved for map presets)
    assert.equal(
      resolveMapSelectionShortcut(makeKeyEvent({ metaKey: true, code, key: digit })),
      null,
      `Meta+${digit} must not trigger selection mode`,
    );

    // Alt-only and Shift-only
    assert.equal(
      resolveMapSelectionShortcut(makeKeyEvent({ altKey: true, code, key: digit })),
      null,
      `Alt+${digit} without Shift must not trigger selection mode`,
    );
    assert.equal(
      resolveMapSelectionShortcut(makeKeyEvent({ shiftKey: true, code, key: digit })),
      null,
      `Shift+${digit} without Alt must not trigger selection mode`,
    );

    // Extra Ctrl or Meta alongside Alt+Shift
    assert.equal(
      resolveMapSelectionShortcut(
        makeKeyEvent({ altKey: true, shiftKey: true, ctrlKey: true, code, key: digit }),
      ),
      null,
      `Ctrl+Alt+Shift+${digit} must not trigger selection mode`,
    );
    assert.equal(
      resolveMapSelectionShortcut(
        makeKeyEvent({ altKey: true, shiftKey: true, metaKey: true, code, key: digit }),
      ),
      null,
      `Meta+Alt+Shift+${digit} must not trigger selection mode`,
    );
  }

  // Unmapped keys even with Alt+Shift
  for (const code of ['Digit0', 'Digit5', 'KeyA', 'Escape', undefined]) {
    assert.equal(
      resolveMapSelectionShortcut(makeKeyEvent({ altKey: true, shiftKey: true, code })),
      null,
    );
  }
});

test('isEditableKeyboardTarget blocks INPUT, TEXTAREA, SELECT, contenteditable, and ARIA edit roles', () => {
  assert.equal(isEditableKeyboardTarget({ tagName: 'INPUT' } as unknown as EventTarget), true);
  assert.equal(isEditableKeyboardTarget({ tagName: 'textarea' } as unknown as EventTarget), true);
  assert.equal(isEditableKeyboardTarget({ tagName: 'SELECT' } as unknown as EventTarget), true);
  assert.equal(
    isEditableKeyboardTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget),
    true,
  );
  assert.equal(
    isEditableKeyboardTarget({
      tagName: 'SPAN',
      closest: (selector: string) => (selector === '[contenteditable="true"]' ? {} : null),
    } as unknown as EventTarget),
    true,
  );

  for (const role of ['textbox', 'combobox', 'listbox']) {
    assert.equal(
      isEditableKeyboardTarget({
        tagName: 'DIV',
        getAttribute: (attr: string) => (attr === 'role' ? role : null),
      } as unknown as EventTarget),
      true,
      `Expected role="${role}" to be treated as editable`,
    );
  }

  // Text node whose parentElement is an editable control
  assert.equal(
    isEditableKeyboardTarget({
      parentElement: { tagName: 'SELECT' },
    } as unknown as EventTarget),
    true,
  );

  // Non-editable targets
  assert.equal(isEditableKeyboardTarget(null), false);
  assert.equal(isEditableKeyboardTarget({ tagName: 'DIV' } as unknown as EventTarget), false);
  assert.equal(isEditableKeyboardTarget({ tagName: 'BUTTON' } as unknown as EventTarget), false);
  assert.equal(isEditableKeyboardTarget({ tagName: 'CANVAS' } as unknown as EventTarget), false);
});

test('resolveMapSelectionShortcut suppresses Alt+Shift+Digit1..4 on editable targets', () => {
  const editableTargets: EventTarget[] = [
    { tagName: 'INPUT' } as unknown as EventTarget,
    { tagName: 'TEXTAREA' } as unknown as EventTarget,
    { tagName: 'SELECT' } as unknown as EventTarget,
    { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget,
    {
      tagName: 'SPAN',
      closest: (selector: string) => (selector === '[contenteditable="true"]' ? {} : null),
    } as unknown as EventTarget,
    {
      tagName: 'DIV',
      getAttribute: (attr: string) => (attr === 'role' ? 'combobox' : null),
    } as unknown as EventTarget,
  ];

  for (const target of editableTargets) {
    assert.equal(
      resolveMapSelectionShortcut(
        makeKeyEvent({
          altKey: true,
          shiftKey: true,
          code: 'Digit1',
          key: '!',
          target,
        }),
      ),
      null,
    );
  }
});

test('MapPage.tsx wires resolveMapSelectionShortcut, isEditableKeyboardTarget, and preserves Escape dismissal', () => {
  const mapPageSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/app/MapPage.tsx'), 'utf8');
  assert.equal(mapPageSrc.includes("if (e.key === '1') handleSelectionModeChangeRef.current('single')"), false);
  assert.equal(mapPageSrc.includes("if (e.key === '2') handleSelectionModeChangeRef.current('multi')"), false);
  assert.equal(mapPageSrc.includes("if (e.key === '3') handleSelectionModeChangeRef.current('lasso')"), false);
  assert.equal(mapPageSrc.includes("if (e.key === '4') handleSelectionModeChangeRef.current('box')"), false);
  assert.ok(mapPageSrc.includes('if (isEditableKeyboardTarget(e.target)) return;'));
  assert.ok(mapPageSrc.includes('const selectionMode = resolveMapSelectionShortcut(e);'));
  assert.ok(mapPageSrc.includes('e.preventDefault();'));
  assert.ok(mapPageSrc.includes('handleSelectionModeChangeRef.current(selectionMode);'));
  assert.ok(mapPageSrc.includes("e.key === 'Escape'"));
});
