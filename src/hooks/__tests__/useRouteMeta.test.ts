/**
 * ============================================================
 * FILE: src/hooks/__tests__/useRouteMeta.test.ts
 * PURPOSE:
 *   Unit tests for useRouteMeta verifying document.title updates and optional
 *   <meta name="description"> preservation.
 *
 * RESPONSIBILITIES:
 *   - Verify useRouteMeta({ title }) updates document.title without touching meta description
 *   - Verify useRouteMeta({ title, description }) updates both title and meta description
 *
 * ARCHITECTURE ROLE:
 *   Unit test for src/hooks/useRouteMeta.ts under node:test + jsdom.
 *
 * KEY ELEMENTS:
 *   - JSDOM harness with React 19 createRoot + act
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/hooks/useRouteMeta
 *
 * DATA FLOW:
 *   Input: synthetic React trees exercising useRouteMeta
 *   Output: assertions against document.title and meta[name="description"]
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to validate optional description and effect-order safety.
 *   - 2026-12-24: Removed legacy layout fallback hook test after consolidating /app/* titles onto useAppRouteTitle.
 *
 * AI AGENT NOTES:
 *   - Uses React.act with IS_REACT_ACT_ENVIRONMENT = true for deterministic effect flushing.
 * ============================================================
 */

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { useRouteMeta } from '@/hooks/useRouteMeta';

let dom: JSDOM;
let container: HTMLDivElement;
let root: Root;

const INITIAL_TITLE = 'CapeWise GIS — Urban Property Intelligence';
const INITIAL_DESC = 'Initial public SEO description';

beforeEach(() => {
  dom = new JSDOM(
    `<!doctype html><html><head><title>${INITIAL_TITLE}</title><meta name="description" content="${INITIAL_DESC}" /></head><body><div id="root"></div></body></html>`,
    { url: 'http://localhost/' },
  );
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  container = dom.window.document.getElementById('root') as HTMLDivElement;
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  dom.window.close();
  delete (globalThis as any).window;
  delete (globalThis as any).document;
  delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
});

test('useRouteMeta({ title }) updates document.title and leaves meta description unchanged', async () => {
  const AuthPage = () => {
    useRouteMeta({ title: 'Dashboard — CapeWise GIS' });
    return React.createElement('div', null, 'Dashboard');
  };

  await act(async () => {
    root.render(React.createElement(AuthPage));
  });

  assert.strictEqual(document.title, 'Dashboard — CapeWise GIS');
  const meta = document.head.querySelector<HTMLMetaElement>('meta[name="description"]');
  assert.strictEqual(meta?.content, INITIAL_DESC);
});

test('useRouteMeta({ title, description }) updates both title and meta description', async () => {
  const PublicPage = () => {
    useRouteMeta({
      title: 'Page not found (404) — CapeWise GIS',
      description: 'The requested CapeWise page could not be found.',
    });
    return React.createElement('div', null, '404');
  };

  await act(async () => {
    root.render(React.createElement(PublicPage));
  });

  assert.strictEqual(document.title, 'Page not found (404) — CapeWise GIS');
  const meta = document.head.querySelector<HTMLMetaElement>('meta[name="description"]');
  assert.strictEqual(meta?.content, 'The requested CapeWise page could not be found.');
});
