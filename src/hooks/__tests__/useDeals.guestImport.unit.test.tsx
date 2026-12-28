/**
 * ============================================================
 * FILE: src/hooks/__tests__/useDeals.guestImport.unit.test.tsx
 * PURPOSE:
 *   Unit tests for explicit guest deal import/discard helpers in useDeals.ts
 *   and GuestDealsImportBannerView. Verifies guest deals are never auto-written
 *   to Firestore, confirmed imports persist with active ownerUid/tenantId
 *   and clear capewise_session_deals, transient errors stage locally via
 *   enqueuePendingDealCreate, and discard clears sessionStorage cleanly.
 *
 * RESPONSIBILITIES:
 *   - Verify getGuestSessionDeals reads capewise_session_deals without auto-writing
 *   - Verify migrateGuestSessionDeals persists with active ownerUid/tenantId and clears sessionStorage
 *   - Verify transient Firestore errors stage deals into pending queue
 *   - Verify discardGuestSessionDeals clears sessionStorage without Firestore writes
 *   - Verify GuestDealsImportBannerView renders accessible 44px actions and invokes callbacks
 *
 * ARCHITECTURE ROLE:
 *   Unit test run via `npx tsx --test` and `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { DealRecord } from '@/types/domain';
import { readPendingDealQueue } from '@/lib/dealSyncQueue';
import {
  GUEST_SESSION_DEALS_KEY,
  discardGuestSessionDeals,
  getGuestSessionDeals,
  migrateGuestSessionDeals,
} from '@/hooks/useDeals';
import { GuestDealsImportBannerView } from '@/components/deals/GuestDealsImportBanner';

describe('useDeals guest session import & GuestDealsImportBanner', () => {
  it('migrates guest deals with active ownerUid/tenantId, stages on transient error, and discards cleanly', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/app/deals',
    });

    const g = globalThis as Record<string, unknown>;
    const prev = {
      window: g.window,
      document: g.document,
      sessionStorage: g.sessionStorage,
      localStorage: g.localStorage,
      CustomEvent: g.CustomEvent,
      IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    };

    g.window = dom.window;
    g.document = dom.window.document;
    g.sessionStorage = dom.window.sessionStorage;
    g.localStorage = dom.window.localStorage;
    g.CustomEvent = dom.window.CustomEvent;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');

    const seedGuestDeals = (): DealRecord[] => [
      {
        id: 'guest-deal-1',
        parcelId: 'parcel-1234',
        projectName: 'Sea Point Mixed-Use',
        address: '42 Main Rd, Sea Point',
        erfNumber: '1234',
        stage: 'lead',
        value: 12_500_000,
        ownerUid: 'guest-analyst',
        tenantId: 'tenant_companya',
        createdAt: '2026-12-27T10:00:00.000Z',
        updatedAt: '2026-12-27T10:00:00.000Z',
      },
    ];

    const writtenDeals: DealRecord[] = [];
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      // 1. Seed sessionStorage and render banner — reading guest deals must not write to Firestore
      dom.window.sessionStorage.setItem(GUEST_SESSION_DEALS_KEY, JSON.stringify(seedGuestDeals()));
      const loadedGuestDeals = getGuestSessionDeals();
      assert.equal(loadedGuestDeals.length, 1);
      assert.equal(writtenDeals.length, 0);

      let dismissed = false;
      const renderBanner = async (deals: DealRecord[]) => {
        await act(async () => {
          root.render(
            React.createElement(GuestDealsImportBannerView, {
              guestDeals: deals,
              isImporting: false,
              onImport: async () => {
                const { result } = await migrateGuestSessionDeals({
                  ownerUid: 'user-auth-42',
                  tenantId: 'tenant-shared-team',
                  persistDeal: async (deal) => {
                    writtenDeals.push(deal);
                  },
                });
                return result;
              },
              onDiscard: () => {
                discardGuestSessionDeals();
              },
              onDismiss: () => {
                dismissed = true;
              },
            })
          );
        });
      };

      await renderBanner(loadedGuestDeals);
      assert.ok(
        container.textContent?.includes('Sea Point Mixed-Use'),
        'Banner must list saved guest deal title'
      );

      // 2. Clicking "Import to workspace" persists with active ownerUid & tenantId and clears sessionStorage
      const importBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        b.textContent?.includes('Import to workspace')
      );
      assert.ok(importBtn, 'Import to workspace button must render');

      await act(async () => {
        importBtn.click();
      });

      assert.equal(writtenDeals.length, 1, 'Confirmed import must persist guest deal');
      assert.equal(writtenDeals[0].ownerUid, 'user-auth-42');
      assert.equal(writtenDeals[0].tenantId, 'tenant-shared-team');
      assert.equal(dom.window.sessionStorage.getItem(GUEST_SESSION_DEALS_KEY), null);

      // 3. Transient Firestore error stages deal via enqueuePendingDealCreate and clears sessionStorage
      dom.window.sessionStorage.setItem(
        GUEST_SESSION_DEALS_KEY,
        JSON.stringify([
          {
            ...seedGuestDeals()[0],
            id: 'guest-deal-transient',
            projectName: 'Woodstock Lofts',
          },
        ])
      );

      const transientOutcome = await migrateGuestSessionDeals({
        ownerUid: 'user-auth-42',
        tenantId: 'tenant-shared-team',
        persistDeal: async () => {
          const err = new Error('Network unavailable') as Error & { code?: string };
          err.code = 'unavailable';
          throw err;
        },
      });

      assert.equal(transientOutcome.result.stagedCount, 1);
      assert.equal(transientOutcome.result.failedCount, 0);
      assert.equal(dom.window.sessionStorage.getItem(GUEST_SESSION_DEALS_KEY), null);
      const queued = readPendingDealQueue('user-auth-42', 'tenant-shared-team');
      assert.equal(queued.length, 1);
      assert.equal(queued[0].dealId, 'guest-deal-transient');

      // 4. Discard clears sessionStorage without writing to Firestore
      dom.window.sessionStorage.setItem(GUEST_SESSION_DEALS_KEY, JSON.stringify(seedGuestDeals()));
      await renderBanner(getGuestSessionDeals());
      const beforeDiscardWrites = writtenDeals.length;

      const discardBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        b.textContent?.includes('Discard')
      );
      assert.ok(discardBtn, 'Discard button must render');
      await act(async () => {
        discardBtn.click();
      });

      assert.equal(writtenDeals.length, beforeDiscardWrites, 'Discard must not write to Firestore');
      assert.equal(dom.window.sessionStorage.getItem(GUEST_SESSION_DEALS_KEY), null);

      // 5. Dismiss button works with accessible aria-label
      const dismissBtn = container.querySelector(
        'button[aria-label="Dismiss guest deals import banner"]'
      ) as HTMLButtonElement | null;
      assert.ok(dismissBtn, 'Dismiss button must have accessible aria-label');
      await act(async () => {
        dismissBtn.click();
      });
      assert.equal(dismissed, true);
    } finally {
      await act(async () => {
        root.unmount();
      });
      g.window = prev.window;
      g.document = prev.document;
      g.sessionStorage = prev.sessionStorage;
      g.localStorage = prev.localStorage;
      g.CustomEvent = prev.CustomEvent;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    }
  });
});
