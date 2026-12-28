/**
 * ============================================================
 * FILE: src/pages/app/__tests__/MapPageSelectionShortcuts.unit.test.ts
 * PURPOSE:
 *   Unit tests for WCAG 2.2 SC 2.1.4-compliant map selection mode keyboard
 *   shortcuts and editable/form-control target guards in MapPage.tsx.
 *
 * RESPONSIBILITIES:
 *   - Verify bare digits 1..4 and Cmd/Ctrl+1..4 never trigger selection modes
 *   - Verify Alt+Shift with Digit1..Digit4 resolves single, multi, lasso, and box
 *   - Verify INPUT, TEXTAREA, SELECT, contenteditable (direct and ancestor), and
 *     ARIA textbox/combobox/listbox targets suppress selection shortcuts
 *   - Verify static regression contracts on MapPage.tsx keydown listener
 *
 * ARCHITECTURE ROLE:
 *   Focused unit test suite for /app/map keyboard selection shortcuts.
 *   Runs via: npx tsx --test src/pages/app/__tests__/MapPageSelectionShortcuts.unit.test.ts
 *
 * KEY ELEMENTS:
 *   - isEditableKeyboardTarget unit assertions
 *   - resolveMapSelectionShortcut unit assertions
 *   - Static source checks on MapPage.tsx keydown handler
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/pages/app/MapPage (isEditableKeyboardTarget, resolveMapSelectionShortcut)
 *
 * DATA FLOW:
 *   Input: synthetic keyboard events, target descriptors, and MapPage.tsx source
 *   Output: pass/fail assertions on shortcut resolution and target filtering
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside Alt+Shift+Digit1..4 selection shortcut enforcement.
 *
 * AI AGENT NOTES:
 *   - Do not relax negative assertions for unmodified digit keys or native SELECT targets.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isEditableKeyboardTarget,
  resolveMapSelectionShortcut,
  type KeyboardShortcutTargetLike,
  type MapSelectionShortcutEvent,
} from '@/pages/app/MapPage';

function makeShortcutEvent(
  overrides: Partial<MapSelectionShortcutEvent> = {},
): MapSelectionShortcutEvent {
  return {
    altKey: false,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    code: 'Digit1',
    target: { tagName: 'DIV' },
    ...overrides,
  };
}

test('Alt+Shift with Digit1 through Digit4 resolves all four selection modes', () => {
  const cases: Array<[string, 'single' | 'multi' | 'lasso' | 'box']> = [
    ['Digit1', 'single'],
    ['Digit2', 'multi'],
    ['Digit3', 'lasso'],
    ['Digit4', 'box'],
  ];

  for (const [code, expectedMode] of cases) {
    assert.equal(
      resolveMapSelectionShortcut(
        makeShortcutEvent({ altKey: true, shiftKey: true, code }),
      ),
      expectedMode,
      `Expected Alt+Shift+${code} to resolve to ${expectedMode}`,
    );
  }

  assert.equal(
    resolveMapSelectionShortcut(
      makeShortcutEvent({ altKey: true, shiftKey: true, code: 'Digit5' }),
    ),
    null,
  );
  assert.equal(
    resolveMapSelectionShortcut(
      makeShortcutEvent({ altKey: true, shiftKey: true, code: 'KeyA' }),
    ),
    null,
  );
});

test('bare digits 1 through 4 and single-modifier combinations do not trigger selection modes', () => {
  for (const code of ['Digit1', 'Digit2', 'Digit3', 'Digit4']) {
    // Bare digits
    assert.equal(
      resolveMapSelectionShortcut(makeShortcutEvent({ code })),
      null,
      `Expected bare ${code} to be ignored`,
    );
    // Shift only
    assert.equal(
      resolveMapSelectionShortcut(makeShortcutEvent({ shiftKey: true, code })),
      null,
      `Expected Shift+${code} to be ignored`,
    );
    // Alt only
    assert.equal(
      resolveMapSelectionShortcut(makeShortcutEvent({ altKey: true, code })),
      null,
      `Expected Alt+${code} to be ignored`,
    );
    // Ctrl / Cmd preset shortcuts
    assert.equal(
      resolveMapSelectionShortcut(makeShortcutEvent({ ctrlKey: true, code })),
      null,
      `Expected Ctrl+${code} to be ignored`,
    );
    assert.equal(
      resolveMapSelectionShortcut(makeShortcutEvent({ metaKey: true, code })),
      null,
      `Expected Meta+${code} to be ignored`,
    );
    // Extra Ctrl or Meta alongside Alt+Shift
    assert.equal(
      resolveMapSelectionShortcut(
        makeShortcutEvent({ altKey: true, shiftKey: true, ctrlKey: true, code }),
      ),
      null,
      `Expected Ctrl+Alt+Shift+${code} to be ignored`,
    );
    assert.equal(
      resolveMapSelectionShortcut(
        makeShortcutEvent({ altKey: true, shiftKey: true, metaKey: true, code }),
      ),
      null,
      `Expected Meta+Alt+Shift+${code} to be ignored`,
    );
  }
});

test('isEditableKeyboardTarget detects native form controls, contenteditable elements, and ARIA roles', () => {
  assert.equal(isEditableKeyboardTarget(null), false);
  assert.equal(isEditableKeyboardTarget({ tagName: 'DIV' }), false);
  assert.equal(isEditableKeyboardTarget({ tagName: 'CANVAS' }), false);
  assert.equal(
    isEditableKeyboardTarget({
      tagName: 'BUTTON',
      getAttribute: () => 'button',
      closest: () => null,
    }),
    false,
  );

  // Native form controls (case-insensitive tagName)
  assert.equal(isEditableKeyboardTarget({ tagName: 'INPUT' }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: 'input' }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: 'TEXTAREA' }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: 'SELECT' }), true);
  assert.equal(isEditableKeyboardTarget({ tagName: 'select' }), true);

  // Direct contenteditable property and attribute
  assert.equal(isEditableKeyboardTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(
    isEditableKeyboardTarget({
      tagName: 'DIV',
      getAttribute: (name) => (name === 'contenteditable' ? 'true' : null),
    }),
    true,
  );

  // Ancestor matching closest('[contenteditable="true"]')
  assert.equal(
    isEditableKeyboardTarget({
      tagName: 'SPAN',
      closest: (selector) => (selector === '[contenteditable="true"]' ? ({} as Element) : null),
    }),
    true,
  );

  // ARIA textbox, combobox, and listbox roles (direct and ancestor)
  for (const role of ['textbox', 'combobox', 'listbox']) {
    assert.equal(
      isEditableKeyboardTarget({
        tagName: 'DIV',
        getAttribute: (name) => (name === 'role' ? role : null),
      }),
      true,
      `Expected role="${role}" to be treated as editable target`,
    );
  }

  assert.equal(
    isEditableKeyboardTarget({
      tagName: 'DIV',
      getAttribute: () => 'option',
      closest: (selector) =>
        selector.includes('[role="listbox"]') ? ({} as Element) : null,
    }),
    true,
  );
});

test('Alt+Shift selection shortcuts are suppressed when targeting editable or form controls', () => {
  const blockedTargets: KeyboardShortcutTargetLike[] = [
    { tagName: 'INPUT' },
    { tagName: 'TEXTAREA' },
    { tagName: 'SELECT' },
    { tagName: 'DIV', isContentEditable: true },
    {
      tagName: 'SPAN',
      closest: (selector) => (selector === '[contenteditable="true"]' ? ({} as Element) : null),
    },
    {
      tagName: 'DIV',
      getAttribute: (name) => (name === 'role' ? 'combobox' : null),
    },
    {
      tagName: 'DIV',
      getAttribute: (name) => (name === 'role' ? 'listbox' : null),
    },
    {
      tagName: 'DIV',
      getAttribute: (name) => (name === 'role' ? 'textbox' : null),
    },
  ];

  for (const target of blockedTargets) {
    assert.equal(
      resolveMapSelectionShortcut(
        makeShortcutEvent({ altKey: true, shiftKey: true, code: 'Digit1', target }),
      ),
      null,
    );
  }
});

test('MapPage keydown listener uses exported helpers and preserves Escape and preset shortcuts', () => {
  const mapPageSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/app/MapPage.tsx'),
    'utf8',
  );

  assert.ok(mapPageSrc.includes('if (isEditableKeyboardTarget(e.target)) return;'));
  assert.ok(mapPageSrc.includes('const selectionMode = resolveMapSelectionShortcut(e);'));
  assert.ok(mapPageSrc.includes('handleSelectionModeChangeRef.current(selectionMode);'));
  assert.equal(mapPageSrc.includes("if (e.key === '1') handleSelectionModeChangeRef.current('single')"), false);
  assert.ok(mapPageSrc.includes("if (e.key === 'Escape')"));
  assert.ok(mapPageSrc.includes("if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey)"));
});
