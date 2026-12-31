/**
 * ============================================================
 * FILE: src/pages/app/services/__tests__/ArrearsPrepaidPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying the withheld fallback state of /app/services/arrears:
 *   plain-language status copy with zero internal governance jargon or raw
 *   function syntax, working links to live municipal routes with 44px touch
 *   targets, and fail-closed rights enforcement.
 *
 * RESPONSIBILITIES:
 *   - Verify rendered markup contains zero occurrences of "fail-closed" or "layerDataRights("
 *   - Verify direct recovery links to /app/services/billing, /app/services/valuations,
 *     /app/suburbs, and /sources render with min-h-[44px] touch targets
 *   - Verify plain-language awaiting publishing approval messaging is shown
 *
 * ARCHITECTURE ROLE:
 *   Regression suite protecting the direct-URL fallback experience on
 *   /app/services/arrears while backing datasets await publishing approval.
 *
 * KEY ELEMENTS:
 *   - ArrearsPrepaidPage SSR render check inside MemoryRouter
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - react, react-dom/server, react-router (MemoryRouter)
 *   - @/pages/app/services/ArrearsPrepaidPage
 *
 * DATA FLOW:
 *   Input: Default unapproved layerDataRights state
 *   Output: TAP test assertions on rendered HTML markup
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation alongside fallback copy rewrite and route gating.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { ArrearsPrepaidPage } from '../ArrearsPrepaidPage';

describe('ArrearsPrepaidPage withheld fallback state', () => {
  it('renders plain-language status copy with zero internal jargon or raw code syntax', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/app/services/arrears']}>
        <ArrearsPrepaidPage />
      </MemoryRouter>,
    );

    assert.ok(
      html.includes('awaiting publishing approval'),
      'Expected plain-language awaiting publishing approval copy',
    );
    assert.ok(
      !/fail-closed/i.test(html),
      'Withheld page must not expose "fail-closed" jargon to visitors',
    );
    assert.ok(
      !html.includes('layerDataRights('),
      'Withheld page must not expose raw layerDataRights() code syntax to visitors',
    );
    assert.ok(
      !/unverified/i.test(html),
      'Withheld page must not expose internal "unverified" status label to visitors',
    );
  });

  it('renders working 44px-touch-target links to live municipal services and source catalog', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/app/services/arrears']}>
        <ArrearsPrepaidPage />
      </MemoryRouter>,
    );

    const requiredTargets = [
      { href: '/app/services/billing', label: 'Municipal Billing' },
      { href: '/app/services/valuations', label: 'Valuation Services' },
      { href: '/app/suburbs', label: 'Suburbs &amp; Areas' },
      { href: '/sources', label: 'Source Catalog' },
    ];

    for (const target of requiredTargets) {
      assert.ok(
        html.includes(`href="${target.href}"`),
        `Expected link to ${target.href} in withheld fallback panel`,
      );
      assert.ok(
        html.includes(target.label),
        `Expected link label "${target.label}" in withheld fallback panel`,
      );
    }

    assert.ok(
      html.includes('min-h-[44px]'),
      'Action links must preserve 44px minimum touch targets',
    );
  });
});
