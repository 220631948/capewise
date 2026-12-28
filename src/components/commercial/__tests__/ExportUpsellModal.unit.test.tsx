/**
 * ============================================================
 * FILE: src/components/commercial/__tests__/ExportUpsellModal.unit.test.tsx
 * PURPOSE:
 *   Unit tests for ExportUpsellModal verifying dynamic PLAN_CATALOG ZAR pricing,
 *   remaining monthly quota display, WCAG 2.2 AA touch target sizing,
 *   COCT_COMMERCIAL_CLEARANCE_APPROVED framing, and upgrade/preview/single-pack callbacks.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import type { ExportUpsellModalProps } from '@/components/commercial/ExportUpsellModal';

async function withModalDom(
  props: ExportUpsellModalProps,
  fn: (ctx: { dom: JSDOM }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/deals',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevElement = globalThis.Element;
  const prevNode = globalThis.Node;
  const prevNodeFilter = globalThis.NodeFilter;
  const prevEvent = globalThis.Event;
  const prevEventTarget = globalThis.EventTarget;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevMouseEvent = globalThis.MouseEvent;
  const prevKeyboardEvent = globalThis.KeyboardEvent;
  const prevGetComputedStyle = globalThis.getComputedStyle;
  const prevMutationObserver = globalThis.MutationObserver;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).NodeFilter = dom.window.NodeFilter;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).EventTarget = dom.window.EventTarget;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
  (globalThis as Record<string, unknown>).KeyboardEvent = dom.window.KeyboardEvent;
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const { ExportUpsellModal } = await import('@/components/commercial/ExportUpsellModal');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(React.createElement(ExportUpsellModal, props));
    });
    await fn({ dom });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).NodeFilter = prevNodeFilter;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).EventTarget = prevEventTarget;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).MouseEvent = prevMouseEvent;
    (globalThis as Record<string, unknown>).KeyboardEvent = prevKeyboardEvent;
    (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    (globalThis as Record<string, unknown>).MutationObserver = prevMutationObserver;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('ExportUpsellModal', () => {
  it('renders PLAN_CATALOG prices, remaining quota, row cap callout, and compliance framing', async () => {
    const upgradedPlans: string[] = [];
    let previewClicked = false;
    let singlePackClicked = false;

    await withModalDom(
      {
        isOpen: true,
        onClose: () => {},
        exportLabel: 'Deal Pipeline Dataset',
        featureKey: 'deals-export',
        reason: 'ROW_CAP_APPLIED',
        planId: 'free',
        exportsUsed: 2,
        exportQuota: 5,
        rowCapInfo: { cappedCount: 5, totalCount: 18 },
        previewActionLabel: 'Download preview (first 5 rows)',
        onContinuePreview: () => {
          previewClicked = true;
        },
        singlePackLabel: 'Purchase Objection Pack',
        onPurchaseSinglePack: () => {
          singlePackClicked = true;
        },
        onNavigateUpgrade: (planId) => {
          upgradedPlans.push(planId);
        },
      },
      async ({ dom }) => {
        const bodyText = dom.window.document.body.textContent || '';

        // Pricing and quotas come from PLAN_CATALOG
        assert.ok(
          bodyText.includes(`R${PLAN_CATALOG.pro.monthlyPriceZar}/mo`),
          'Should render Pro price from PLAN_CATALOG'
        );
        assert.ok(
          bodyText.includes(`R${PLAN_CATALOG.team.monthlyPriceZar}/mo`),
          'Should render Team price from PLAN_CATALOG'
        );
        assert.ok(
          bodyText.includes('3 of 5 monthly exports remaining'),
          'Should display remaining monthly export quota'
        );
        assert.ok(
          bodyText.includes('first 5 of 18 rows'),
          'Should display row cap details'
        );
        assert.ok(
          bodyText.includes('not resale of public municipal datasets'),
          'Should frame paid plans around workflow tooling while COCT_COMMERCIAL_CLEARANCE_APPROVED is false'
        );

        const buttons = Array.from(
          dom.window.document.querySelectorAll('button')
        ) as HTMLButtonElement[];
        const proBtn = buttons.find((b) =>
          (b.textContent || '').includes(`Upgrade to ${PLAN_CATALOG.pro.name}`)
        );
        const teamBtn = buttons.find((b) =>
          (b.textContent || '').includes(`Upgrade to ${PLAN_CATALOG.team.name}`)
        );
        const previewBtn = buttons.find((b) =>
          (b.textContent || '').includes('Download preview (first 5 rows)')
        );
        const singlePackBtn = buttons.find((b) =>
          (b.textContent || '').includes('Purchase Objection Pack')
        );

        assert.ok(proBtn, 'Pro upgrade button should render');
        assert.ok(teamBtn, 'Team upgrade button should render');
        assert.ok(previewBtn, 'Preview download button should render');
        assert.ok(singlePackBtn, 'Single pack button should render');

        // Verify WCAG 44px target class on primary action buttons
        assert.ok(proBtn.className.includes('min-h-[44px]'), 'Pro button must enforce 44px height');
        assert.ok(teamBtn.className.includes('min-h-[44px]'), 'Team button must enforce 44px height');

        await act(async () => {
          proBtn.click();
          teamBtn.click();
          previewBtn.click();
          singlePackBtn.click();
        });

        assert.deepEqual(upgradedPlans, ['pro', 'team']);
        assert.equal(previewClicked, true);
        assert.equal(singlePackClicked, true);
      }
    );
  });
});
