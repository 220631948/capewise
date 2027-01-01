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
 *   - Verify TabsTrigger aria-controls and id attributes match rendered role="tabpanel"
 *     elements (id and aria-labelledby) to prevent WCAG 4.1.2 / 1.3.1 regressions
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
 *   - 2027-01-01: Added regression test verifying tab triggers link to rendered
 *     role="tabpanel" elements via aria-controls and aria-labelledby.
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

  it('links each tab trigger to a rendered role="tabpanel" via aria-controls and aria-labelledby', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/app/services/arrears']}>
        <ArrearsPrepaidPage />
      </MemoryRouter>,
    );

    const getAttr = (tag: string, attr: string): string | null => {
      const match = new RegExp(`\\b${attr}="([^"]+)"`).exec(tag);
      return match ? match[1] : null;
    };

    const tabTags = html.match(/<button\b[^>]*\brole="tab"[^>]*>/g) ?? [];
    const panelTags = html.match(/<div\b[^>]*\brole="tabpanel"[^>]*>/g) ?? [];

    assert.equal(tabTags.length, 2, 'Expected two dataset tab triggers (arrears and prepaid)');
    assert.equal(panelTags.length, 2, 'Expected two rendered role="tabpanel" elements');

    const panelsById = new Map<string, string>();
    for (const panelTag of panelTags) {
      const id = getAttr(panelTag, 'id');
      assert.ok(id, 'Expected every role="tabpanel" element to have an id');
      panelsById.set(id, panelTag);
    }

    const activeTabs = tabTags.filter((tag) => getAttr(tag, 'aria-selected') === 'true');
    assert.equal(activeTabs.length, 1, 'Expected exactly one active tab trigger');

    const activeTab = activeTabs[0];
    const activeTabId = getAttr(activeTab, 'id');
    const activeControls = getAttr(activeTab, 'aria-controls');
    assert.ok(activeTabId, 'Expected active tab to have an id');
    assert.ok(activeControls, 'Expected active tab to have an aria-controls attribute');

    const activePanel = panelsById.get(activeControls);
    assert.ok(
      activePanel,
      `Expected a role="tabpanel" element with id="${activeControls}" matching active tab aria-controls`,
    );
    assert.equal(
      getAttr(activePanel, 'aria-labelledby'),
      activeTabId,
      'Expected active tabpanel aria-labelledby to match the active tab id',
    );
    assert.equal(
      getAttr(activePanel, 'data-state'),
      'active',
      'Expected active tabpanel to have data-state="active"',
    );

    for (const tabTag of tabTags) {
      const tabId = getAttr(tabTag, 'id');
      const controls = getAttr(tabTag, 'aria-controls');
      assert.ok(tabId && controls, 'Expected every tab trigger to have id and aria-controls');
      const matchingPanel = panelsById.get(controls);
      assert.ok(
        matchingPanel,
        `Expected a role="tabpanel" element with id="${controls}" for tab "${tabId}"`,
      );
      assert.equal(
        getAttr(matchingPanel, 'aria-labelledby'),
        tabId,
        `Expected tabpanel "${controls}" aria-labelledby to match tab "${tabId}"`,
      );
    }
  });
});
