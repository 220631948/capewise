/**
 * ============================================================
 * FILE: src/components/ui/__tests__/CollectionStateView.unit.test.tsx
 * PURPOSE:
 *   Unit tests for CollectionStateView enforcing strict rendering
 *   precedence (loading -> error with retry -> empty -> ready)
 *   and interactive retry button behavior.
 *
 * RESPONSIBILITIES:
 *   - Verify loading state takes precedence over error and empty
 *   - Verify error state renders role="alert" + Retry and never masks with empty state
 *   - Verify empty state renders only when not loading and no error
 *   - Verify ready state renders children
 *   - Verify clicking Retry invokes onRetry callback
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for shared collection state UI primitive.
 *
 * KEY ELEMENTS:
 *   - renderToString precedence assertions
 *   - JSDOM interactive click test for Retry button
 *
 * DEPENDENCIES:
 *   - react, react-dom/server, react-dom/client, jsdom, node:test, node:assert/strict
 *   - ../CollectionStateView
 *
 * DATA FLOW:
 *   Input: CollectionStateView props across state combinations
 *   Output: HTML/DOM assertions verifying precedence and retry invocation
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created unit tests for CollectionStateView.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/ui/__tests__/CollectionStateView.unit.test.tsx`.
 * ============================================================
 */
import React, { act } from 'react';
import { renderToString } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import { CollectionStateView, type CollectionStateViewProps } from '../CollectionStateView';
import { ErrorState, type ErrorStateProps } from '../ErrorState';

// Compile-time contract checks: onRetry must be a required function on both primitives.
type AssertRequiredRetry<T extends { onRetry: () => void }> = T['onRetry'] extends () => void ? true : never;
const _assertErrorStateRetryRequired: AssertRequiredRetry<ErrorStateProps> = true;
const _assertCollectionStateViewRetryRequired: AssertRequiredRetry<CollectionStateViewProps> = true;
void _assertErrorStateRetryRequired;
void _assertCollectionStateViewRetryRequired;

test('CollectionStateView renders loadingFallback first even if error and isEmpty are true', () => {
  const html = renderToString(
    <CollectionStateView
      isLoading={true}
      error="Network timeout"
      isEmpty={true}
      onRetry={() => {}}
      loadingFallback={<div>LOADING_SLOT</div>}
      emptyFallback={<div>EMPTY_SLOT</div>}
    >
      <div>READY_SLOT</div>
    </CollectionStateView>,
  );

  assert.ok(html.includes('LOADING_SLOT'), 'expected loading fallback');
  assert.ok(!html.includes('Network timeout'), 'error must not render while loading');
  assert.ok(!html.includes('EMPTY_SLOT'), 'empty fallback must not render while loading');
  assert.ok(!html.includes('READY_SLOT'), 'children must not render while loading');
});

test('CollectionStateView renders ErrorState with role="alert" and Retry when error is set, never emptyFallback', () => {
  const html = renderToString(
    <CollectionStateView
      isLoading={false}
      error="Firestore permission denied"
      isEmpty={true}
      errorTitle="Failed to load deals"
      onRetry={() => {}}
      emptyFallback={<div>EMPTY_SLOT</div>}
    >
      <div>READY_SLOT</div>
    </CollectionStateView>,
  );

  assert.ok(html.includes('role="alert"'), 'error view must have role="alert"');
  assert.ok(html.includes('Failed to load deals'), 'error title must render');
  assert.ok(html.includes('Firestore permission denied'), 'error details must render');
  assert.ok(html.includes('Retry'), 'retry button must render when onRetry provided');
  assert.ok(!html.includes('EMPTY_SLOT'), 'empty fallback must never render on error');
  assert.ok(!html.includes('READY_SLOT'), 'children must never render on error');
});

test('CollectionStateView renders emptyFallback when not loading, no error, and isEmpty=true', () => {
  const html = renderToString(
    <CollectionStateView
      isLoading={false}
      error={null}
      isEmpty={true}
      onRetry={() => {}}
      emptyFallback={<div>EMPTY_SLOT</div>}
    >
      <div>READY_SLOT</div>
    </CollectionStateView>,
  );

  assert.ok(html.includes('EMPTY_SLOT'), 'empty fallback must render');
  assert.ok(!html.includes('role="alert"'), 'error alert must not render');
  assert.ok(!html.includes('READY_SLOT'), 'children must not render when empty');
});

test('CollectionStateView renders children when ready', () => {
  const html = renderToString(
    <CollectionStateView
      isLoading={false}
      error={null}
      isEmpty={false}
      onRetry={() => {}}
      emptyFallback={<div>EMPTY_SLOT</div>}
    >
      <div>READY_SLOT</div>
    </CollectionStateView>,
  );

  assert.ok(html.includes('READY_SLOT'), 'children must render when ready');
  assert.ok(!html.includes('EMPTY_SLOT'), 'empty fallback must not render when ready');
  assert.ok(!html.includes('role="alert"'), 'error alert must not render when ready');
});

test('ErrorState and CollectionStateView enforce required onRetry at the TypeScript level', () => {
  // Compile-time regression assertions: tsc --noEmit fails if onRetry ever becomes optional again.
  const _assertTypeContracts = () => {
    // @ts-expect-error onRetry is required on ErrorState
    const missingErrorRetry = <ErrorState title="Failed" />;
    const missingCollectionRetry = (
      // @ts-expect-error onRetry is required on CollectionStateView
      <CollectionStateView isLoading={false} error="Boom">
        <div>READY</div>
      </CollectionStateView>
    );
    return [missingErrorRetry, missingCollectionRetry];
  };
  assert.equal(typeof _assertTypeContracts, 'function');

  const html = renderToString(
    <ErrorState title="Unable to load" description="Try again" onRetry={() => {}} />,
  );
  assert.ok(html.includes('Retry'), 'ErrorState must always render a Retry button');
});

test('CollectionStateView Retry button invokes onRetry callback', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  let retried = 0;
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        <CollectionStateView
          isLoading={false}
          error={new Error('Temporary outage')}
          isEmpty={true}
          onRetry={() => {
            retried += 1;
          }}
        >
          <div>READY_SLOT</div>
        </CollectionStateView>,
      );
    });

    const alertEl = container.querySelector('[role="alert"]');
    assert.ok(alertEl, 'expected role="alert" container');

    const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
    const retryBtn = buttons.find((b) => b.textContent?.includes('Retry'));
    assert.ok(retryBtn, 'expected Retry button');

    await act(async () => {
      retryBtn.click();
    });

    assert.equal(retried, 1, 'clicking Retry should invoke onRetry once');
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as any).window = prevWindow;
    (globalThis as any).document = prevDocument;
  }
});
