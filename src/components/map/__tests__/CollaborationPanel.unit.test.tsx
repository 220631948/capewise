/**
 * ============================================================
 * FILE: src/components/map/__tests__/CollaborationPanel.unit.test.tsx
 * PURPOSE:
 *   Unit tests for the redesigned CollaborationPanel, real Google Meet API
 *   provisioning helper, and workspace URL session serialization.
 *
 * RESPONSIBILITIES:
 *   - Verify fake Math.random() Meet generator and static Team Workspace card
 *     are completely removed from CollaborationPanel.tsx
 *   - Verify CollaborationPanel renders live workspace roster, share link
 *     controls, comments tab, and Google Workspace connect prompt with semantic
 *     design tokens and 44px touch targets
 *   - Verify createGoogleMeetSpace calls POST https://meet.googleapis.com/v2/spaces
 *     and never fabricates a URL when googleAccessToken is missing or API fails
 *   - Verify buildMapShareUrl / parseMapUrlState round-trip workspace & shareToken
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for CollaborationPanel.tsx, mapWorkspacesService.ts, and
 *   useMapSessionBinding.ts.
 *
 * KEY ELEMENTS:
 *   - SSR render checks via renderToStaticMarkup
 *   - Source-level regression guards against fake Meet URLs
 *   - Fetch-mocked Google Meet REST API v2 contract tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/server
 *   - ../CollaborationPanel
 *   - @/services/mapWorkspacesService
 *   - @/pages/app/map/useMapSessionBinding
 *
 * DATA FLOW:
 *   Input: Sample workspace & comment fixtures and mocked fetch responses.
 *   Output: Verified HTML markup, API call assertions, and URL round-trips.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial unit test suite for CollaborationPanel redesign.
 *
 * AI AGENT NOTES:
 *   - Do not weaken token compliance or fake-Meet regression assertions.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CollaborationPanel } from '../CollaborationPanel';
import {
  createGoogleMeetSpace,
  type ClientSharedMapWorkspace,
  type ClientSpatialComment,
} from '@/services/mapWorkspacesService';
import {
  buildMapShareUrl,
  parseMapUrlState,
} from '@/pages/app/map/useMapSessionBinding';

const SAMPLE_WORKSPACE: ClientSharedMapWorkspace = {
  id: 'mapws_demo123',
  name: 'Atlantic Seaboard Corridor',
  tenantId: 'tenant-1',
  ownerUid: 'uid-owner',
  ownerEmail: 'planner@capewise.test',
  viewport: {
    lat: -33.9165,
    lng: 18.3872,
    zoom: 16,
    activeLayers: ['erf_boundaries', 'zoning_dms'],
    baseMap: 'satellite',
  },
  shareToken: 'share-link-sample-001',
  shareRole: 'comment',
  members: {
    'uid-owner': {
      uid: 'uid-owner',
      email: 'planner@capewise.test',
      role: 'edit',
      addedAt: '2026-12-26T08:00:00.000Z',
    },
    'uid-viewer': {
      uid: 'uid-viewer',
      email: 'client@capewise.test',
      role: 'view',
      addedAt: '2026-12-26T08:10:00.000Z',
    },
  },
  memberUids: ['uid-owner', 'uid-viewer'],
  invites: [
    {
      id: 'inv_1',
      email: 'architect@capewise.test',
      role: 'comment',
      invitedByUid: 'uid-owner',
      invitedByEmail: 'planner@capewise.test',
      status: 'pending',
      createdAt: '2026-12-26T08:15:00.000Z',
    },
  ],
  activity: [
    {
      id: 'act_1',
      type: 'meet_created',
      message: 'Started Google Meet spatial review (abc-defg-hij).',
      url: 'https://meet.google.com/abc-defg-hij',
      actorUid: 'uid-owner',
      actorEmail: 'planner@capewise.test',
      createdAt: '2026-12-26T08:20:00.000Z',
    },
  ],
  effectiveRole: 'edit',
  createdAt: '2026-12-26T08:00:00.000Z',
  updatedAt: '2026-12-26T08:20:00.000Z',
};

const SAMPLE_COMMENTS: ClientSpatialComment[] = [
  {
    id: 'sc_1',
    workspaceId: 'mapws_demo123',
    tenantId: 'tenant-1',
    ownerUid: 'uid-owner',
    authorEmail: 'planner@capewise.test',
    body: 'Confirm height restriction along Regent Road.',
    lat: -33.9165,
    lng: 18.3872,
    viewport: SAMPLE_WORKSPACE.viewport,
    status: 'open',
    resolvedByUid: null,
    resolvedAt: null,
    replies: [
      {
        id: 'rep_1',
        authorUid: 'uid-viewer',
        authorEmail: 'client@capewise.test',
        body: 'Noted, checking GB4 bulk rules.',
        createdAt: '2026-12-26T08:25:00.000Z',
      },
    ],
    createdAt: '2026-12-26T08:22:00.000Z',
    updatedAt: '2026-12-26T08:25:00.000Z',
  },
];

test('CollaborationPanel source removes Math.random() Meet generator and unclickable Team Workspace placeholder', () => {
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/map/CollaborationPanel.tsx'),
    'utf8',
  );
  assert.equal(src.includes('Math.random()'), false, 'Fake Math.random() Meet link generator must be removed');
  assert.equal(
    src.includes('Live map synchronization is disabled in standard view'),
    false,
    'Static unclickable Team Workspace placeholder must be removed',
  );
});

test('CollaborationPanel renders live workspace roster, pending invites, and shareable link with token compliance', () => {
  const html = renderToStaticMarkup(
    React.createElement(CollaborationPanel, {
      activeWorkspace: SAMPLE_WORKSPACE,
      workspaces: [SAMPLE_WORKSPACE],
      comments: SAMPLE_COMMENTS,
      initialTab: 'workspace',
      onClose: () => {},
    }),
  );

  assert.ok(html.includes('Atlantic Seaboard Corridor'));
  assert.ok(html.includes('planner@capewise.test'));
  assert.ok(html.includes('client@capewise.test'));
  assert.ok(html.includes('architect@capewise.test'));
  assert.ok(html.includes('workspace=mapws_demo123'));
  assert.ok(html.includes('shareToken=share-link-sample-001'));
  assert.ok(html.includes('min-h-[44px]'));
  assert.ok(html.includes('focus-visible:ring-focus-ring'));
  assert.strictEqual(/\b(bg|text|border)-(slate|zinc|indigo|white|black)\b/.test(html), false);
});

test('CollaborationPanel renders Comments tab with pinned thread and replies', () => {
  const html = renderToStaticMarkup(
    React.createElement(CollaborationPanel, {
      activeWorkspace: SAMPLE_WORKSPACE,
      comments: SAMPLE_COMMENTS,
      initialTab: 'comments',
    }),
  );

  assert.ok(html.includes('Drop Comment Pin on Map'));
  assert.ok(html.includes('Confirm height restriction along Regent Road.'));
  assert.ok(html.includes('Noted, checking GB4 bulk rules.'));
});

test('CollaborationPanel renders Meet tab with Connect Google Workspace prompt when token is missing', () => {
  const html = renderToStaticMarkup(
    React.createElement(CollaborationPanel, {
      activeWorkspace: SAMPLE_WORKSPACE,
      comments: SAMPLE_COMMENTS,
      initialTab: 'meet',
    }),
  );

  assert.ok(html.includes('Connect Google Workspace'));
  assert.ok(html.includes('Workspace Activity'));
  const hrefMatch = html.match(/href="([^"]+)"/);
  assert.ok(hrefMatch, 'Expected Meet activity link in rendered markup');
  const parsedMeetUrl = new URL(hrefMatch[1]);
  assert.equal(parsedMeetUrl.origin, 'https://meet.google.com');
  assert.equal(parsedMeetUrl.pathname, '/abc-defg-hij');
});

test('createGoogleMeetSpace calls POST https://meet.googleapis.com/v2/spaces and never fabricates URLs on error', async () => {
  // Missing token rejects without calling fetch
  await assert.rejects(
    () => createGoogleMeetSpace(null),
    /Google Workspace is not connected/,
  );

  const originalFetch = globalThis.fetch;
  try {
    let capturedUrl = '';
    let capturedMethod = '';
    let capturedAuth = '';
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedMethod = init?.method || 'GET';
      capturedAuth = (init?.headers as Record<string, string>)?.Authorization || '';
      return new Response(
        JSON.stringify({
          name: 'spaces/abc123',
          meetingUri: 'https://meet.google.com/xyz-abcd-efg',
          meetingCode: 'xyz-abcd-efg',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const space = await createGoogleMeetSpace('google-oauth-sample-access');
    assert.equal(capturedUrl, 'https://meet.googleapis.com/v2/spaces');
    assert.equal(capturedMethod, 'POST');
    assert.equal(capturedAuth, 'Bearer google-oauth-sample-access');
    assert.equal(space.meetingUri, 'https://meet.google.com/xyz-abcd-efg');
    assert.equal(space.meetingCode, 'xyz-abcd-efg');

    // Non-OK response rejects cleanly without fabricating a fallback URL
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: 'Insufficient scopes' } }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    await assert.rejects(() => createGoogleMeetSpace('google-oauth-sample-access'), /Insufficient scopes/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('useMapSessionBinding buildMapShareUrl and parseMapUrlState round-trip workspace and shareToken', () => {
  const url = buildMapShareUrl('https://capewise.app', '/app/map', new URLSearchParams(), {
    lat: -33.9165,
    lng: 18.3872,
    zoom: 16.5,
    activeLayers: ['erf_boundaries', 'zoning_dms'],
    baseMap: 'satellite',
    workspace: 'mapws_demo123',
    shareToken: 'share-link-sample-001',
  });

  const parsed = parseMapUrlState(new URL(url).searchParams);
  assert.equal(parsed.workspace, 'mapws_demo123');
  assert.equal(parsed.shareToken, 'share-link-sample-001');
  assert.deepEqual(parsed.activeLayers, ['erf_boundaries', 'zoning_dms']);
  assert.equal(parsed.baseMap, 'satellite');
  assert.equal(parsed.zoom, 16.5);
});
