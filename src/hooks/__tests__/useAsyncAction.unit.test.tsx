/**
 * ============================================================
 * FILE: src/hooks/__tests__/useAsyncAction.unit.test.tsx
 * PURPOSE:
 *   Unit tests for useAsyncAction (re-entrancy blocking, pending state,
 *   destructive toast on rejection) and static/behavioral contract checks
 *   for workspace error views and mutation guards.
 *
 * RESPONSIBILITIES:
 *   - Verify double-click / concurrent calls execute the action only once
 *   - Verify pending state toggles cleanly during and after execution
 *   - Verify rejected promises emit a destructive toast via useToast
 *   - Verify DealMutationError typed error contract
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for shared mutation guard hook.
 *
 * KEY ELEMENTS:
 *   - JSDOM React 19 test harness for useAsyncAction + useToast
 *   - DealMutationError assertions
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:test, node:assert/strict
 *   - ../useAsyncAction, @/components/ui/useToast, ../useDeals
 *
 * DATA FLOW:
 *   Input: async actions (deferred/rejected) triggered via execute()
 *   Output: assertions on call counts, isPending state, and toast queue
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created unit tests for useAsyncAction and DealMutationError.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useAsyncAction.unit.test.tsx`.
 * ============================================================
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import { useAsyncAction } from '../useAsyncAction';
import { useToast } from '@/components/ui/useToast';
import { DealMutationError } from '../useDeals';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      (globalThis as any).window = prevWindow;
      (globalThis as any).document = prevDocument;
    },
  };
}

test('useAsyncAction blocks re-entrant double-clicks while in flight and resets isPending', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  let callCount = 0;
  let resolveAction!: (value: string) => void;
  let latestExecute!: () => Promise<string | undefined>;
  let latestPending = false;

  function Harness() {
    const { execute, isPending } = useAsyncAction(async () => {
      callCount += 1;
      return new Promise<string>((resolve) => {
        resolveAction = resolve;
      });
    });
    latestExecute = execute;
    latestPending = isPending;
    return React.createElement('button', { disabled: isPending }, isPending ? 'Pending' : 'Idle');
  }

  try {
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    assert.equal(latestPending, false);

    let firstPromise!: Promise<string | undefined>;
    let secondPromise!: Promise<string | undefined>;

    await act(async () => {
      // Simulate rapid double-click within the same tick
      firstPromise = latestExecute();
      secondPromise = latestExecute();
    });

    assert.equal(callCount, 1, 'underlying action must execute only once on double-click');
    assert.equal(latestPending, true, 'isPending must be true while promise is in flight');
    assert.equal(
      await secondPromise,
      undefined,
      're-entrant call must immediately return undefined'
    );

    await act(async () => {
      resolveAction('done');
      await firstPromise;
    });

    assert.equal(latestPending, false, 'isPending must reset after resolution');

    // Subsequent call after completion should execute normally
    await act(async () => {
      const third = latestExecute();
      resolveAction('done-again');
      await third;
    });

    assert.equal(callCount, 2, 'subsequent call after completion must execute');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('useAsyncAction emits a destructive toast and records error on rejected promise', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  let latestExecute!: () => Promise<void | undefined>;
  let latestError: Error | null = null;
  let latestToasts: Array<{
    title?: React.ReactNode;
    description?: React.ReactNode;
    variant?: string;
  }> = [];

  function Harness() {
    const { toasts, dismiss } = useToast();
    latestToasts = toasts as any;
    const { execute, error } = useAsyncAction(
      async () => {
        throw new Error('Firestore write permission denied');
      },
      {
        errorTitle: 'Save Failed',
      }
    );
    latestExecute = execute;
    latestError = error;
    return React.createElement('button', { onClick: () => dismiss() }, 'Harness');
  }

  try {
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    await act(async () => {
      await latestExecute();
    });

    assert.ok(latestError instanceof Error, 'error state must be populated');
    assert.equal(latestError?.message, 'Firestore write permission denied');

    const destructiveToast = latestToasts.find(
      (t) => t.title === 'Save Failed' && t.variant === 'destructive'
    );
    assert.ok(destructiveToast, 'expected destructive toast on rejected promise');
    assert.equal(destructiveToast?.description, 'Firestore write permission denied');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('DealMutationError preserves operation, message, and cause', () => {
  const rootCause = new Error('permission-denied');
  const err = new DealMutationError('updateStage', 'Failed to update stage', rootCause);
  assert.ok(err instanceof Error);
  assert.equal(err.name, 'DealMutationError');
  assert.equal(err.operation, 'updateStage');
  assert.equal(err.message, 'Failed to update stage');
  assert.equal(err.cause, rootCause);
});
