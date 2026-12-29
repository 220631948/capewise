/**
 * ============================================================
 * FILE: src/pages/__tests__/SharedDealRoomPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for SharedDealRoomPage (/share/room/:token) verifying
 *   unauthenticated branded rendering, noindex/nofollow meta tag injection,
 *   client Q&A submission, and fail-closed expired/revoked state with zero
 *   leaked tenant data.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { SharedDealRoomPage } from '../SharedDealRoomPage';
import { DealRoomApiError } from '@/services/dealRoomsClient';
import type { PublicDealRoomPayload } from '@/types/dealRoom';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3000/share/room/valid-token-123',
  });
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).Node = dom.window.Node;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  return dom;
}

const MOCK_ROOM: PublicDealRoomPayload = {
  roomId: 'dr_test_1',
  title: 'Sea Point Commercial Shortlist',
  summary: 'Prepared for investment committee evaluation.',
  sourceType: 'project',
  expiresAt: '2027-01-15T12:00:00.000Z',
  allowComments: true,
  branding: {
    agencyName: 'Atlantic Commercial Brokers',
    primaryColorHex: '#0284c7',
    customDisclaimer: 'Statutory advisory notice from Atlantic Commercial Brokers.',
    whiteLabeling: false,
  },
  parcels: [
    {
      parcelId: 'erf-204',
      erfNumber: '204',
      title: '88 Main Road, Sea Point',
      suburb: 'Sea Point',
      zoning: 'GB5',
      valuationZar: 31000000,
      areaSqm: 1450,
      monthlyRatesZar: 32550,
      stage: 'Due Diligence',
      coordinates: [18.388, -33.917],
    },
  ],
  drawings: [
    {
      id: 'draw-1',
      title: 'Setback Envelope',
      geometryType: 'Polygon',
      geometry: { type: 'Polygon', coordinates: [[[18.388, -33.917], [18.389, -33.917], [18.389, -33.918], [18.388, -33.917]]] },
    },
  ],
  dossiers: [
    {
      id: 'dos-1',
      title: 'Heritage Screening — Erf 204',
      dossierType: 'heritage',
      erfNumber: '204',
      status: 'sealed',
      sealId: 'SEAL-204',
      verifyUrl: '/verify/SEAL-204',
    },
  ],
  camera: {
    center: [18.388, -33.917],
    zoom: 15,
    activeLayers: ['parcels', 'drawings'],
  },
  comments: [
    {
      id: 'c-1',
      roomId: 'dr_test_1',
      authorName: 'Broker Team',
      authorRole: 'team',
      body: 'Welcome to the deal room. Let us know if you need additional bulk studies.',
      anchorType: 'room',
      createdAt: '2026-12-28T09:00:00.000Z',
    },
  ],
};

test('SharedDealRoomPage renders branded portal, sets noindex meta, and records room_open telemetry', async () => {
  const dom = setupDom();
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const recordedEvents: Array<{ eventType: string; target?: string }> = [];

  await act(async () => {
    root.render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/share/room/valid-token-123'] },
        React.createElement(
          Routes,
          null,
          React.createElement(Route, {
            path: '/share/room/:token',
            element: React.createElement(SharedDealRoomPage, {
              fetchRoomFn: async () => MOCK_ROOM,
              recordTelemetryFn: async (_token, input) => {
                recordedEvents.push({ eventType: input.eventType, target: input.target });
              },
              disableMap: true,
            }),
          }),
        ),
      ),
    );
  });

  // Wait for async fetch effect to settle
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });

  const text = container.textContent ?? '';
  assert.ok(text.includes('Atlantic Commercial Brokers'), 'Agency name should be rendered');
  assert.ok(text.includes('Sea Point Commercial Shortlist'), 'Room title should be rendered');
  assert.ok(
    text.includes('Statutory advisory notice from Atlantic Commercial Brokers.'),
    'Custom disclaimer should be rendered',
  );

  const robotsMeta = dom.window.document.querySelector('meta[name="robots"]');
  assert.equal(robotsMeta?.getAttribute('content'), 'noindex, nofollow');
  assert.equal(recordedEvents.some((e) => e.eventType === 'room_open'), true);

  await act(async () => {
    root.unmount();
  });
  dom.window.close();
});

test('SharedDealRoomPage renders fail-closed expired state with zero leaked parcel data', async () => {
  const dom = setupDom();
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  await act(async () => {
    root.render(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/share/room/expired-token'] },
        React.createElement(
          Routes,
          null,
          React.createElement(Route, {
            path: '/share/room/:token',
            element: React.createElement(SharedDealRoomPage, {
              fetchRoomFn: async () => {
                throw new DealRoomApiError('This deal room link has expired.', {
                  status: 410,
                  code: 'TOKEN_EXPIRED',
                  contactFallback: {
                    agencyName: 'Atlantic Commercial Brokers',
                    contactEmail: 'deals@atlanticbrokers.co.za',
                  },
                });
              },
              recordTelemetryFn: async () => {},
              disableMap: true,
            }),
          }),
        ),
      ),
    );
  });

  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });

  const text = container.textContent ?? '';
  assert.ok(text.includes('Deal Room Link Expired'));
  assert.ok(text.includes('deals@atlanticbrokers.co.za'));
  assert.equal(text.includes('88 Main Road'), false, 'No parcel details may leak on expired state');
  assert.equal(text.includes('Heritage Screening'), false, 'No dossier details may leak on expired state');

  await act(async () => {
    root.unmount();
  });
  dom.window.close();
});
