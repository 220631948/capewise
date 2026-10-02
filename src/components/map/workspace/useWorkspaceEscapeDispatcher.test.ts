/**
 * ============================================================
 * FILE: src/components/map/workspace/useWorkspaceEscapeDispatcher.test.ts
 * PURPOSE:
 *   Node-test coverage for the single-owner Escape dispatcher used by the map
 *   workspace and the authenticated shell. Proves exactly one layer answers one
 *   Escape press and that the priority hierarchy is the declared one, so a
 *   hidden surface can never steal the key.
 * RESPONSIBILITIES:
 *   - Pin ESCAPE_PRIORITY values and the modal > major > search > contextual >
 *     primary > utility > detail > dock ordering
 *   - Prove selection ignores inactive layers and that duplicate ids collapse
 *   - Prove the unsubscribe seam is identity-guarded and resetEscapeLayers()
 *     clears the module-level registry between tests
 * ARCHITECTURE ROLE:
 *   Pure-node guardrail for overlay lifecycle coordination, run by `npm run
 *   test:workspace`. Exercises the layer stack only: the window/listener half
 *   of the hook needs a DOM and is left to the Playwright suite.
 * KEY ELEMENTS:       - HIERARCHY (canonical order), layer() fixture builder
 * DEPENDENCIES:       - node:test, node:assert/strict
 *                     - ./useWorkspaceEscapeDispatcher (react loads transitively)
 * DATA FLOW:
 *   Input:  synthetic EscapeLayer registrations with scripted isActive().
 *   Output: assertions on the single selected layer and its handler side effect.
 * CHANGE NOTES:
 *   - resetEscapeLayers() runs in a top-level beforeEach because `layers` is
 *     module state: without it, registration order leaks across tests and the
 *     tie-break assertions become non-deterministic.
 *   - Equal priorities resolve to the first registered layer (strict `<`
 *     comparison), asserted as documented behavior rather than left to chance.
 * AI AGENT NOTES:
 *   - Any new registration in this file must reset first, or expect isolation.
 *   - New surfaces must reuse an ESCAPE_PRIORITY level, not invent a number:
 *     inventing one silently shifts who wins the shared Escape key.
 * ============================================================
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  ESCAPE_PRIORITY,
  registerEscapeLayer,
  resetEscapeLayers,
  selectEscapeLayer,
  type EscapeLayer,
} from './useWorkspaceEscapeDispatcher';

/** Canonical Escape hierarchy: lowest priority number owns the key. */
const HIERARCHY = [
  'modal',
  'majorOverlay',
  'search',
  'contextualTool',
  'primaryTool',
  'utility',
  'detail',
  'dock',
] as const;

type Level = (typeof HIERARCHY)[number];

function layer(id: Level, calls?: string[], active = true): EscapeLayer {
  return {
    id,
    priority: ESCAPE_PRIORITY[id],
    handler: () => {
      calls?.push(id);
    },
    isActive: () => active,
  };
}

beforeEach(() => {
  resetEscapeLayers();
});

test('ESCAPE_PRIORITY pins the canonical levels and their numeric order', () => {
  assert.deepEqual(ESCAPE_PRIORITY, {
    modal: 10,
    majorOverlay: 20,
    search: 30,
    contextualTool: 40,
    primaryTool: 50,
    utility: 60,
    detail: 70,
    dock: 80,
  });
  const numbers = HIERARCHY.map((level) => ESCAPE_PRIORITY[level]);
  assert.deepEqual(
    [...numbers].sort((a, b) => a - b),
    numbers,
    'HIERARCHY order must match ascending priority numbers'
  );
  assert.equal(new Set(numbers).size, numbers.length, 'two levels sharing a number would tie the key');
});

test('exactly one layer wins and it is the lowest priority number', () => {
  const calls: string[] = [];
  for (const level of HIERARCHY) registerEscapeLayer(layer(level, calls));
  const winner = selectEscapeLayer();
  assert.ok(winner);
  assert.equal(winner.id, 'modal');
  winner.handler();
  assert.deepEqual(calls, ['modal'], 'one press must run one handler');
});

test('the whole ladder resolves once every more dominant layer is gone', () => {
  for (let i = 0; i < HIERARCHY.length; i += 1) {
    resetEscapeLayers();
    const remaining = HIERARCHY.slice(i);
    for (const level of remaining) registerEscapeLayer(layer(level));
    const winner = selectEscapeLayer();
    assert.equal(winner?.id, remaining[0], `expected ${remaining[0]} to own Escape with [${remaining}] open`);
    assert.equal(winner?.priority, ESCAPE_PRIORITY[remaining[0] as Level]);
  }
});

test('selection order of registration does not change the winner', () => {
  const forwards: Level[] = [...HIERARCHY];
  const backwards: Level[] = [...HIERARCHY].reverse();
  for (const order of [forwards, backwards]) {
    resetEscapeLayers();
    for (const level of order) registerEscapeLayer(layer(level));
    assert.equal(selectEscapeLayer()?.id, 'modal');
  }
});

test('an inactive layer never wins, even at the top of the ladder', () => {
  const calls: string[] = [];
  registerEscapeLayer(layer('modal', calls, false));
  registerEscapeLayer(layer('majorOverlay', calls, false));
  registerEscapeLayer(layer('dock', calls));
  const winner = selectEscapeLayer();
  assert.equal(winner?.id, 'dock');
  winner?.handler();
  assert.deepEqual(calls, ['dock']);
});

test('everything inactive resolves to no owner', () => {
  registerEscapeLayer(layer('modal', undefined, false));
  registerEscapeLayer(layer('utility', undefined, false));
  assert.equal(selectEscapeLayer(), null);
});

test('the empty registry has no owner', () => {
  assert.equal(selectEscapeLayer(), null);
});

test('activeIds filter restricts candidates without touching isActive', () => {
  for (const level of HIERARCHY) registerEscapeLayer(layer(level));
  const winner = selectEscapeLayer(new Set(['search', 'dock']));
  assert.equal(winner?.id, 'search', 'the lowest number among the allowed ids wins');
  assert.equal(selectEscapeLayer(new Set()), null, 'an empty allow-list elects nobody');
});

test('equal priorities tie-break to the first registered layer', () => {
  registerEscapeLayer({ id: 'first', priority: 40, handler: () => {}, isActive: () => true });
  registerEscapeLayer({ id: 'second', priority: 40, handler: () => {}, isActive: () => true });
  assert.equal(selectEscapeLayer()?.id, 'first');
});

test('the returned unsubscribe is identity-guarded and id-scoped', () => {
  const removeModal = registerEscapeLayer(layer('modal'));
  const removeDock = registerEscapeLayer(layer('dock'));
  assert.equal(selectEscapeLayer()?.id, 'modal');
  removeModal();
  assert.equal(selectEscapeLayer()?.id, 'dock');
  removeModal();
  assert.equal(selectEscapeLayer()?.id, 'dock', 'a repeated unsubscribe must be a no-op');
  removeDock();
  assert.equal(selectEscapeLayer(), null);
});

test('re-registering an id replaces it and the stale unsubscribe is inert', () => {
  const first = registerEscapeLayer(layer('modal'));
  const second = registerEscapeLayer({ ...layer('dock'), id: 'modal' });
  assert.equal(selectEscapeLayer()?.priority, ESCAPE_PRIORITY.dock, 'last registration owns the id');
  first();
  assert.equal(selectEscapeLayer()?.priority, ESCAPE_PRIORITY.dock);
  second();
  assert.equal(selectEscapeLayer(), null);
});

test('resetEscapeLayers() clears state so tests cannot leak into each other', () => {
  for (const level of HIERARCHY) registerEscapeLayer(layer(level));
  assert.equal(selectEscapeLayer()?.id, 'modal');
  resetEscapeLayers();
  registerEscapeLayer(layer('dock'));
  assert.equal(selectEscapeLayer()?.id, 'dock', 'a stale modal must not survive the reset');
});
