/**
 * ============================================================
 * FILE: src/pages/__tests__/PartnersPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for PartnersPage verifying the three B2B vertical anchor
 *   sections (Estate Agencies, Conveyancers, Town Planners), canonical Team
 *   and Enterprise pricing sourced from listPublicPlans(), one-off parcel
 *   pricing from DOSSIER_TIERS, redacted Sea Point sample PDF link,
 *   getPopiaWarrantyNotice(), and /verify + /pilot + /sign-up links.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { PartnersPage } from '@/pages/PartnersPage';
import { listPublicPlans } from '@/services/billing/planCatalog';
import {
  DOSSIER_TIERS,
  SAMPLE_SEA_POINT_PDF_HREF,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';

async function withPartnersDom(
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/partners',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/partners'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/partners',
              element: React.createElement(PartnersPage),
            })
          )
        )
      );
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('PartnersPage', () => {
  it('renders three vertical anchor sections with in-page anchor navigation', async () => {
    await withPartnersDom(async ({ container }) => {
      for (const anchorId of ['estate-agencies', 'conveyancers', 'town-planners']) {
        const section = container.querySelector(`#${anchorId}`);
        assert.ok(section, `expected vertical section #${anchorId} to render`);

        const anchorLink = container.querySelector(`a[href="#${anchorId}"]`);
        assert.ok(anchorLink, `expected in-page anchor link to #${anchorId}`);
      }

      const verifyLinks = Array.from(container.querySelectorAll('a[href="/verify"]'));
      assert.ok(verifyLinks.length >= 1, 'expected at least one link to /verify');

      const whiteLabelLinks = Array.from(
        container.querySelectorAll('a[href*="/pilot?intent=white_label_enterprise"]')
      );
      assert.ok(
        whiteLabelLinks.length >= 1,
        'expected CTA links routing to /pilot?intent=white_label_enterprise'
      );
    });
  });

  it('renders canonical Team and Enterprise pricing from listPublicPlans() alongside DOSSIER_TIERS', async () => {
    await withPartnersDom(async ({ container }) => {
      const plans = listPublicPlans();
      const team = plans.find((p) => p.id === 'team')!;
      const enterprise = plans.find((p) => p.id === 'enterprise')!;

      const teamCard = container.querySelector('[data-testid="partner-plan-team"]');
      const enterpriseCard = container.querySelector('[data-testid="partner-plan-enterprise"]');
      assert.ok(teamCard, 'Team plan card must render');
      assert.ok(enterpriseCard, 'Enterprise plan card must render');

      assert.ok(
        teamCard.textContent?.includes(`R${team.monthlyPriceZar}`),
        'Team card must display canonical Team monthly ZAR price'
      );
      assert.ok(
        teamCard.textContent?.includes(String(team.maxUsers)),
        'Team card must display canonical Team seat limit'
      );
      assert.ok(
        teamCard.textContent?.includes(String(team.exportQuota)),
        'Team card must display canonical Team export quota'
      );

      assert.ok(
        enterpriseCard.textContent?.includes('R1,990'),
        'Enterprise card must display formatted Enterprise monthly ZAR price'
      );
      assert.ok(
        enterpriseCard.textContent?.includes(String(enterprise.maxUsers)),
        'Enterprise card must display canonical Enterprise seat limit'
      );
      assert.ok(
        enterpriseCard.textContent?.includes('1,000'),
        'Enterprise card must display formatted Enterprise export quota'
      );

      const tier1Card = container.querySelector('[data-testid="partner-oneoff-TIER_1_FACTUAL"]');
      const tier2Card = container.querySelector('[data-testid="partner-oneoff-TIER_2_FEASIBILITY"]');
      assert.ok(
        tier1Card?.textContent?.includes(`R${DOSSIER_TIERS.TIER_1_FACTUAL.priceZar}`),
        'One-off Tier 1 reference must display canonical price'
      );
      assert.ok(
        tier2Card?.textContent?.includes(`R${DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar}`),
        'One-off Tier 2 reference must display canonical price'
      );
    });
  });

  it('renders redacted Sea Point sample PDF link alongside getPopiaWarrantyNotice()', async () => {
    await withPartnersDom(async ({ container }) => {
      const sampleLink = container.querySelector(`a[href="${SAMPLE_SEA_POINT_PDF_HREF}"]`);
      assert.ok(sampleLink, 'Sample Sea Point PDF link must render');

      const popiaNoticeEl = container.querySelector('[data-testid="partners-popia-notice"]');
      assert.ok(popiaNoticeEl, 'POPIA notice container must render');
      assert.ok(
        popiaNoticeEl.textContent?.includes(getPopiaWarrantyNotice()),
        'POPIA notice must match getPopiaWarrantyNotice()'
      );
    });
  });
});
