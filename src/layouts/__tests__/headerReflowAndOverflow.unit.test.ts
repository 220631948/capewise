/**
 * ============================================================
 * FILE: src/layouts/__tests__/headerReflowAndOverflow.unit.test.ts
 * PURPOSE:
 *   Unit regression tests verifying WCAG 2.2 SC 1.4.4 (Resize Text) and
 *   SC 1.4.10 (Reflow) contracts for PublicLayout, AppLayout, SectionDivider,
 *   and scripts/qa/verify-live-ui.mjs.
 *
 * RESPONSIBILITIES:
 *   - Verify PublicLayout header uses fluid min-height, flex-wrap, and exposes
 *     secondary controls (including motion toggle) inside #public-mobile-nav
 *   - Verify AppLayout header replaces fixed h-14/flex-nowrap/overflow-hidden
 *     with fluid min-h-14/flex-wrap, shrinkable OmniSearch container, and a
 *     Radix DropdownMenu overflow menu for secondary utilities
 *   - Verify SectionDivider removes shrink-0 on its pill and applies fluid wrapping
 *   - Verify scripts/qa/verify-live-ui.mjs enforces 320x568 reflow, 1280x800 200%
 *     text resize, and header clipping checks across all 10 public routes and /app/map
 *
 * ARCHITECTURE ROLE:
 *   Static contract regression test executed by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - Source contract assertions on PublicLayout, AppLayout, SpatialPrimitives,
 *     and verify-live-ui.mjs
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *
 * DATA FLOW:
 *   Input: layout, primitive, and QA script source files
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to lock in responsive header reflow, overflow menus,
 *     fluid SectionDivider, and Playwright reflow gate contracts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const readRepoFile = (relPath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

describe('Shared header reflow, overflow menus, fluid dividers, and QA reflow gate', () => {
  it('PublicLayout uses fluid min-height with wrapping and places motion toggle in #public-mobile-nav', () => {
    const src = stripComments(readRepoFile('src/layouts/PublicLayout.tsx'));
    assert.ok(src.includes('min-h-16 sm:min-h-20 py-2'), 'PublicLayout header must use fluid min-h-16 sm:min-h-20 py-2');
    assert.ok(!src.includes('h-16 sm:h-20'), 'PublicLayout header must not use rigid h-16 sm:h-20');
    assert.ok(src.includes('flex-wrap'), 'PublicLayout header must allow flex wrapping');
    assert.ok(src.includes('useScrollPaddingOffset'), 'PublicLayout must keep useScrollPaddingOffset bound to headerRef');
    assert.ok(src.includes('id="public-mobile-nav"'), 'PublicLayout must retain #public-mobile-nav drawer');
    assert.ok(
      src.includes("isMotionReduced ? 'Resume animations' : 'Pause animations'"),
      'PublicLayout #public-mobile-nav must expose the motion toggle control'
    );
  });

  it('AppLayout uses fluid wrapping header, shrinkable OmniSearch container, and Radix overflow menu', () => {
    const src = stripComments(readRepoFile('src/layouts/AppLayout.tsx'));
    assert.ok(src.includes('min-h-14 sm:min-h-16'), 'AppLayout header must use fluid min-h-14 sm:min-h-16');
    assert.ok(src.includes('flex-wrap py-1.5'), 'AppLayout header must allow wrapping with py-1.5');
    assert.ok(!src.includes('flex-nowrap overflow-hidden'), 'AppLayout header must not use flex-nowrap overflow-hidden');
    assert.ok(
      src.includes('relative flex-1 min-w-0 max-w-full sm:max-w-md z-50'),
      'OmniSearchPalette container must use flex-1 min-w-0 instead of shrink-0'
    );
    assert.ok(
      src.includes('aria-label="More workspace utilities"'),
      'AppLayout must render an accessible overflow utilities menu trigger'
    );
    assert.ok(src.includes('onSelect={handleConnectivityCheck}'), 'Overflow menu must expose connectivity check');
    assert.ok(src.includes('onSelect={toggleMotion}'), 'Overflow menu must expose motion toggle');
    assert.ok(
      src.includes("onSelect={() => setTheme(isDarkEffective ? 'light' : 'dark')}"),
      'Overflow menu must expose theme toggle'
    );
    assert.ok(
      src.includes("onSelect={() => navigate('/sign-up', { state: { from: location } })}"),
      'Overflow menu must expose guest Create account navigation'
    );
  });

  it('SectionDivider removes shrink-0 on pill and wraps long labels cleanly inside 320px viewports', () => {
    const src = stripComments(readRepoFile('src/components/landing/spatial/SpatialPrimitives.tsx'));
    const idx = src.indexOf('export const SectionDivider');
    assert.ok(idx !== -1, 'SpatialPrimitives must export SectionDivider');
    const dividerBlock = src.slice(idx, idx + 850);
    assert.ok(dividerBlock.includes('min-w-0 max-w-full'), 'SectionDivider pill must apply min-w-0 max-w-full');
    assert.ok(
      !dividerBlock.includes('flex shrink-0 items-center'),
      'SectionDivider pill must not use shrink-0'
    );
    assert.ok(
      dividerBlock.includes('whitespace-normal break-words'),
      'SectionDivider label must allow multi-line wrapping'
    );
  });

  it('verify-live-ui.mjs enforces 320x568 reflow, 1280x800 200% resize, and header clipping checks', () => {
    const src = stripComments(readRepoFile('scripts/qa/verify-live-ui.mjs'));
    for (const route of ['/', '/rates', '/verify', '/sources', '/sign-in', '/sign-up', '/support', '/pilot', '/privacy', '/terms', '/app/map']) {
      assert.ok(src.includes(`path: '${route}'`), `verify-live-ui.mjs must include route ${route}`);
    }
    assert.ok(src.includes("name: 'reflow-320', width: 320, height: 568"), 'verify-live-ui.mjs must include 320x568 reflow viewport');
    assert.ok(src.includes("name: 'resize-200', width: 1280, height: 800, textScalePct: 200"), 'verify-live-ui.mjs must include 1280x800 200% resize viewport');
    assert.ok(src.includes('headerOverflows'), 'verify-live-ui.mjs must detect header horizontal overflow');
    assert.ok(src.includes('clippedHeaderControls'), 'verify-live-ui.mjs must detect clipped header controls');
  });
});
