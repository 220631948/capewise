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
 *   - 2026-12-31: Added unit tests for ErrorState headingLevel/HeadingLevelContext resolution,
 *     PageLoadingState semantics, and CollectionStateView headingLevel forwarding + status wrapping.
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
import { CollectionStateView } from '../CollectionStateView';
import { ErrorState } from '../ErrorState';
import { PageLoadingState } from '../PageLoadingState';
import { HeadingSection } from '../SectionHeading';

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

test('ErrorState supports backwards-compatible headingAs prop overrides', () => {
  const h1Html = renderToString(
    <ErrorState headingAs="h1" title="Page error heading" onRetry={() => {}} />,
  );
  assert.match(h1Html, /<h1[^>]*>Page error heading<\/h1>/);
  assert.ok(!h1Html.includes('<h3'), 'must not render h3 when headingAs="h1"');

  const h2Html = renderToString(
    <ErrorState headingAs="h2" title="Section error heading" onRetry={() => {}} />,
  );
  assert.match(h2Html, /<h2[^>]*>Section error heading<\/h2>/);
  assert.ok(!h2Html.includes('<h3'), 'must not render h3 when headingAs="h2"');

  const h3Html = renderToString(
    <ErrorState headingAs="h3" title="Subsection error heading" onRetry={() => {}} />,
  );
  assert.match(h3Html, /<h3[^>]*>Subsection error heading<\/h3>/);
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

test('ErrorState resolves heading tag from HeadingLevelContext and supports explicit headingLevel overrides', () => {
  const defaultHtml = renderToString(
    <ErrorState title="Root Error" onRetry={() => {}} />,
  );
  assert.match(
    defaultHtml,
    /<h1 class="text-base font-semibold text-state-error mb-1">Root Error<\/h1>/,
    'ErrorState outside HeadingSection must default to <h1> with preserved typography classes',
  );

  const nestedHtml = renderToString(
    <HeadingSection>
      <ErrorState title="Section Error" onRetry={() => {}} />
    </HeadingSection>,
  );
  assert.match(
    nestedHtml,
    /<h2 class="text-base font-semibold text-state-error mb-1">Section Error<\/h2>/,
    'ErrorState inside one HeadingSection must resolve to <h2>',
  );

  const deeplyNestedHtml = renderToString(
    <HeadingSection>
      <HeadingSection>
        <ErrorState title="Sub-section Error" onRetry={() => {}} />
      </HeadingSection>
    </HeadingSection>,
  );
  assert.match(
    deeplyNestedHtml,
    /<h3 class="text-base font-semibold text-state-error mb-1">Sub-section Error<\/h3>/,
    'ErrorState inside two HeadingSections must resolve to <h3>',
  );

  const overrideHtml = renderToString(
    <HeadingSection>
      <ErrorState headingLevel={4} title="Explicit Override" onRetry={() => {}} />
    </HeadingSection>,
  );
  assert.match(
    overrideHtml,
    /<h4 class="text-base font-semibold text-state-error mb-1">Explicit Override<\/h4>/,
    'ErrorState explicit headingLevel prop must override HeadingLevelContext',
  );
});

test('PageLoadingState renders role="status", aria-live="polite", and semantic h1 in default and custom layouts', () => {
  const spinnerHtml = renderToString(
    <PageLoadingState
      heading="Loading spatial workspace"
      message="Retrieving spatial workspace..."
    />,
  );
  assert.ok(spinnerHtml.includes('role="status"'), 'PageLoadingState must render role="status"');
  assert.ok(spinnerHtml.includes('aria-live="polite"'), 'PageLoadingState must render aria-live="polite"');
  assert.match(
    spinnerHtml,
    /<h1 class="sr-only">Loading spatial workspace<\/h1>/,
    'PageLoadingState must render sr-only <h1> by default',
  );
  assert.ok(
    spinnerHtml.includes('Retrieving spatial workspace...'),
    'PageLoadingState must render optional status message',
  );

  const visibleHeadingHtml = renderToString(
    <PageLoadingState
      heading="Loading dashboard"
      headingVisible={true}
      headingClassName="text-lg font-semibold"
    >
      <div>SKELETON_BODY</div>
    </PageLoadingState>,
  );
  assert.ok(visibleHeadingHtml.includes('role="status"'), 'custom children layout must keep role="status"');
  assert.match(
    visibleHeadingHtml,
    /<h1 class="[^"]*font-display[^"]*">Loading dashboard<\/h1>/,
    'headingVisible=true must render visible <h1> with font-display',
  );
  assert.ok(visibleHeadingHtml.includes('SKELETON_BODY'), 'custom children must render inside status container');
});

test('CollectionStateView forwards headingLevel to ErrorState and wraps custom loadingFallback in role="status"', () => {
  const errorHtml = renderToString(
    <CollectionStateView
      isLoading={false}
      error="Timeout"
      errorTitle="Failed to load projects"
      headingLevel={2}
      onRetry={() => {}}
    >
      <div>READY</div>
    </CollectionStateView>,
  );
  assert.match(
    errorHtml,
    /<h2 class="text-base font-semibold text-state-error mb-1">Failed to load projects<\/h2>/,
    'CollectionStateView must forward headingLevel to ErrorState',
  );

  const wrappedLoadingHtml = renderToString(
    <CollectionStateView
      isLoading={true}
      onRetry={() => {}}
      loadingFallback={<div>RAW_SKELETON</div>}
    >
      <div>READY</div>
    </CollectionStateView>,
  );
  assert.ok(
    wrappedLoadingHtml.includes('role="status"') && wrappedLoadingHtml.includes('aria-live="polite"'),
    'CollectionStateView must wrap custom loadingFallback without role="status" in a polite status region',
  );

  const pageLoadingHtml = renderToString(
    <CollectionStateView
      isLoading={true}
      onRetry={() => {}}
      loadingFallback={<PageLoadingState heading="Loading dashboard"><div>SKEL</div></PageLoadingState>}
    >
      <div>READY</div>
    </CollectionStateView>,
  );
  const statusMatches = pageLoadingHtml.match(/role="status"/g) ?? [];
  assert.equal(
    statusMatches.length,
    1,
    'CollectionStateView must not double-wrap PageLoadingState with a nested role="status"',
  );
});
