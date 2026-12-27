/**
 * ============================================================
 * FILE: src/server/routes/mapWorkspacesRoutes.test.ts
 * PURPOSE:
 *   HTTP integration tests for shared map workspaces, role-based access
 *   control (view, comment, edit), revocable share links, and end-to-end
 *   spatial comment thread persistence.
 *
 * RESPONSIBILITIES:
 *   - Verify workspace creation, isolation, and unauthorized caller denial
 *   - Verify View, Comment, and Edit role enforcement across all endpoints
 *   - Verify share link generation, role scoping, and revocation
 *   - Verify spatial comment coordinate validation (Null Island / bounds),
 *     viewport metadata persistence, replies, and open/resolved transitions
 *
 * ARCHITECTURE ROLE:
 *   Integration test suite for src/server/routes/mapWorkspacesRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - In-memory Firestore store double supporting collection/doc/where/limit
 *   - Express test host with switchable authenticated identity header
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./mapWorkspacesRoutes.ts
 *
 * DATA FLOW:
 *   Input: Real HTTP requests against ephemeral Express server.
 *   Output: Verified HTTP statuses, JSON payloads, and persisted documents.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial integration test suite for shared map workspaces
 *     and location-pinned spatial comments.
 *
 * AI AGENT NOTES:
 *   - Avoid high-entropy JWT or secret-like test literals.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import {
  createMapWorkspacesHandlers,
  type MapWorkspacesRouteDependencies,
} from './mapWorkspacesRoutes.ts';

const realFetch = globalThis.fetch;

type DocStore = Record<string, Record<string, unknown>>;

function makeInMemoryDb(initial: Partial<Record<string, DocStore>> = {}) {
  const collections: Record<string, DocStore> = {
    shared_map_workspaces: {},
    spatial_comments: {},
    users: {},
    ...initial,
  };

  const getCol = (name: string): DocStore => {
    if (!collections[name]) collections[name] = {};
    return collections[name];
  };

  const buildQuery = (name: string, filters: Array<[string, string, unknown]> = [], maxLimit = 1000) => ({
    where(field: string, op: string, value: unknown) {
      return buildQuery(name, [...filters, [field, op, value]], maxLimit);
    },
    limit(n: number) {
      return buildQuery(name, filters, n);
    },
    async get() {
      const col = getCol(name);
      const matched = Object.entries(col)
        .filter(([, data]) =>
          filters.every(([field, op, value]) => {
            if (op === '==') return data[field] === value;
            if (op === 'array-contains') return Array.isArray(data[field]) && data[field].includes(value);
            return false;
          }),
        )
        .slice(0, maxLimit)
        .map(([id, data]) => ({
          id,
          exists: true,
          data: () => JSON.parse(JSON.stringify(data)),
        }));
      return { docs: matched };
    },
  });

  const db = {
    collection(name: string) {
      return {
        doc(id: string) {
          return {
            async get() {
              const record = getCol(name)[id];
              if (!record) return { exists: false, id, data: () => undefined };
              return { exists: true, id, data: () => JSON.parse(JSON.stringify(record)) };
            },
            async set(data: unknown) {
              getCol(name)[id] = JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
            },
          };
        },
        where(field: string, op: string, value: unknown) {
          return buildQuery(name, [[field, op, value]]);
        },
        limit(n: number) {
          return buildQuery(name, [], n);
        },
      };
    },
  };

  return { db, collections };
}

interface CallerProfile {
  uid: string;
  email: string;
  tenantId: string | null;
  isSuperAdmin?: boolean;
}

async function withServer(
  deps: MapWorkspacesRouteDependencies,
  callers: Record<string, CallerProfile>,
  fn: (baseUrl: string) => Promise<void>,
) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const key = String(req.headers['x-test-caller'] || '');
    const profile = callers[key];
    if (!profile) {
      res.status(401).json({ error: 'missing test caller' });
      return;
    }
    (req as AuthedRequest).auth = {
      decodedToken: { uid: profile.uid, email: profile.email } as AuthedRequest['auth']['decodedToken'],
      identity: {
        role: profile.isSuperAdmin ? 'super_admin' : 'standard_user',
        uid: profile.uid,
        email: profile.email,
        tenantId: profile.tenantId,
        isSuperAdmin: Boolean(profile.isSuperAdmin),
      },
    };
    next();
  });

  const h = createMapWorkspacesHandlers(deps);
  app.get('/api/workspaces/maps', h.listWorkspaces);
  app.post('/api/workspaces/maps', h.createWorkspace);
  app.get('/api/workspaces/maps/:workspaceId', h.getWorkspace);
  app.patch('/api/workspaces/maps/:workspaceId', h.updateWorkspace);
  app.post('/api/workspaces/maps/:workspaceId/invites', h.inviteCollaborator);
  app.delete('/api/workspaces/maps/:workspaceId/invites/:inviteId', h.revokeInvite);
  app.patch('/api/workspaces/maps/:workspaceId/members/:memberUid', h.updateMember);
  app.post('/api/workspaces/maps/:workspaceId/activity', h.addActivity);
  app.get('/api/workspaces/maps/:workspaceId/comments', h.listComments);
  app.post('/api/workspaces/maps/:workspaceId/comments', h.createComment);
  app.post('/api/workspaces/maps/:workspaceId/comments/:commentId/replies', h.addCommentReply);
  app.patch('/api/workspaces/maps/:workspaceId/comments/:commentId', h.updateCommentStatus);

  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address() as { port: number };
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

const CALLERS: Record<string, CallerProfile> = {
  owner: { uid: 'uid-owner', email: 'owner@capewise.test', tenantId: 'tenant-1' },
  viewer: { uid: 'uid-viewer', email: 'viewer@capewise.test', tenantId: 'tenant-1' },
  commenter: { uid: 'uid-commenter', email: 'commenter@capewise.test', tenantId: 'tenant-1' },
  editor: { uid: 'uid-editor', email: 'editor@capewise.test', tenantId: 'tenant-1' },
  outsider: { uid: 'uid-outsider', email: 'outsider@other.test', tenantId: 'tenant-2' },
};

test('RBAC enforcement: View, Comment, and Edit roles are strictly enforced on workspace and comment endpoints', async () => {
  const { db } = makeInMemoryDb({
    users: {
      'uid-viewer': { email: 'viewer@capewise.test', tenantId: 'tenant-1' },
      'uid-commenter': { email: 'commenter@capewise.test', tenantId: 'tenant-1' },
      'uid-editor': { email: 'editor@capewise.test', tenantId: 'tenant-1' },
    },
  });

  await withServer({ getDb: () => db }, CALLERS, async (baseUrl) => {
    // 1. Owner creates a shared map workspace
    const createRes = await realFetch(`${baseUrl}/api/workspaces/maps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'owner' },
      body: JSON.stringify({
        name: 'Sea Point Zoning Review',
        viewport: {
          lat: -33.9165,
          lng: 18.3872,
          zoom: 16.5,
          activeLayers: ['erf_boundaries', 'zoning_dms'],
          baseMap: 'satellite',
        },
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    const wsId = created.workspace.id;
    assert.ok(wsId.startsWith('mapws_'));
    assert.equal(created.workspace.effectiveRole, 'edit');
    assert.ok(typeof created.workspace.shareToken === 'string' && created.workspace.shareToken.length > 8);

    // 2. Owner invites viewer (view), commenter (comment), editor (edit), and an external pending email
    for (const [email, role] of [
      ['viewer@capewise.test', 'view'],
      ['commenter@capewise.test', 'comment'],
      ['editor@capewise.test', 'edit'],
      ['external@client.test', 'view'],
    ] as const) {
      const invRes = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}/invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-caller': 'owner' },
        body: JSON.stringify({ email, role }),
      });
      assert.equal(invRes.status, 201);
    }

    // 3. Outsider cannot enumerate or read private workspace or comments
    const outsiderList = await realFetch(`${baseUrl}/api/workspaces/maps`, {
      headers: { 'x-test-caller': 'outsider' },
    });
    assert.equal(outsiderList.status, 200);
    assert.deepEqual((await outsiderList.json()).workspaces, []);

    const outsiderGet = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}`, {
      headers: { 'x-test-caller': 'outsider' },
    });
    assert.equal(outsiderGet.status, 403);

    const outsiderComments = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}/comments`, {
      headers: { 'x-test-caller': 'outsider' },
    });
    assert.equal(outsiderComments.status, 403);

    // 4. View-only collaborator CAN read workspace & comments, CANNOT mutate settings, invite, or comment
    const viewerGet = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}`, {
      headers: { 'x-test-caller': 'viewer' },
    });
    assert.equal(viewerGet.status, 200);
    const viewerWs = (await viewerGet.json()).workspace;
    assert.equal(viewerWs.effectiveRole, 'view');
    assert.equal(viewerWs.shareToken, null, 'View-only users must not receive the workspace shareToken');

    const viewerPatch = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'viewer' },
      body: JSON.stringify({ name: 'Hijacked Name' }),
    });
    assert.equal(viewerPatch.status, 403);

    const viewerInvite = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}/invites`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'viewer' },
      body: JSON.stringify({ email: 'another@test.com', role: 'edit' }),
    });
    assert.equal(viewerInvite.status, 403);

    const viewerPostComment = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'viewer' },
      body: JSON.stringify({
        body: 'Should be blocked',
        lat: -33.9165,
        lng: 18.3872,
      }),
    });
    assert.equal(viewerPostComment.status, 403);

    const viewerActivity = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}/activity`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'viewer' },
      body: JSON.stringify({ message: 'Should be blocked', url: null }),
    });
    assert.equal(viewerActivity.status, 403);

    // 5. Comment collaborator CAN post pinned comment, reply, resolve, log activity; CANNOT modify settings or invite
    const commenterPatch = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'commenter' },
      body: JSON.stringify({ shareRole: 'edit' }),
    });
    assert.equal(commenterPatch.status, 403);

    const commenterInvite = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}/invites`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'commenter' },
      body: JSON.stringify({ email: 'new@test.com', role: 'view' }),
    });
    assert.equal(commenterInvite.status, 403);

    const commenterPost = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'commenter' },
      body: JSON.stringify({
        body: 'Check heritage overlay setback on Main Rd corner',
        lat: -33.9165,
        lng: 18.3872,
        viewport: {
          lat: -33.9165,
          lng: 18.3872,
          zoom: 17.2,
          activeLayers: ['erf_boundaries', 'zoning_dms', 'heritage_inventory'],
          baseMap: 'satellite',
        },
      }),
    });
    assert.equal(commenterPost.status, 201);
    const createdComment = (await commenterPost.json()).comment;
    assert.equal(createdComment.status, 'open');
    assert.deepEqual(createdComment.viewport.activeLayers, ['erf_boundaries', 'zoning_dms', 'heritage_inventory']);

    // Viewer still cannot reply or resolve the comment
    const viewerReply = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}/comments/${createdComment.id}/replies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'viewer' },
      body: JSON.stringify({ body: 'Blocked reply' }),
    });
    assert.equal(viewerReply.status, 403);

    const viewerResolve = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}/comments/${createdComment.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'viewer' },
      body: JSON.stringify({ status: 'resolved' }),
    });
    assert.equal(viewerResolve.status, 403);

    // Commenter CAN reply and resolve
    const replyRes = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}/comments/${createdComment.id}/replies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'commenter' },
      body: JSON.stringify({ body: 'Confirmed 4.5m street boundary setback.' }),
    });
    assert.equal(replyRes.status, 201);
    const afterReply = (await replyRes.json()).comment;
    assert.equal(afterReply.replies.length, 1);

    const resolveRes = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}/comments/${createdComment.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'commenter' },
      body: JSON.stringify({ status: 'resolved' }),
    });
    assert.equal(resolveRes.status, 200);
    const resolvedComment = (await resolveRes.json()).comment;
    assert.equal(resolvedComment.status, 'resolved');
    assert.equal(resolvedComment.resolvedByUid, 'uid-commenter');

    // 6. Editor collaborator CAN update workspace settings and revoke share link
    const editorPatch = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'editor' },
      body: JSON.stringify({ name: 'Sea Point Zoning Review v2', shareRole: 'comment' }),
    });
    assert.equal(editorPatch.status, 200);
    const editedWs = (await editorPatch.json()).workspace;
    assert.equal(editedWs.name, 'Sea Point Zoning Review v2');
    assert.equal(editedWs.shareRole, 'comment');

    // Outsider WITH valid shareToken gets link role ('comment')
    const shareToken = editedWs.shareToken;
    const linkAccessRes = await realFetch(
      `${baseUrl}/api/workspaces/maps/${wsId}?shareToken=${encodeURIComponent(shareToken)}`,
      { headers: { 'x-test-caller': 'outsider' } },
    );
    assert.equal(linkAccessRes.status, 200);
    assert.equal((await linkAccessRes.json()).workspace.effectiveRole, 'comment');

    // Editor revokes share link -> outsider immediately gets 403
    const revokeRes = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'editor' },
      body: JSON.stringify({ revokeShareLink: true }),
    });
    assert.equal(revokeRes.status, 200);
    assert.equal((await revokeRes.json()).workspace.shareToken, null);

    const revokedAccessRes = await realFetch(
      `${baseUrl}/api/workspaces/maps/${wsId}?shareToken=${encodeURIComponent(shareToken)}`,
      { headers: { 'x-test-caller': 'outsider' } },
    );
    assert.equal(revokedAccessRes.status, 403);
  });
});

test('Spatial comments reject Null Island [0,0] and out-of-range Mercator latitudes', async () => {
  const { db } = makeInMemoryDb();

  await withServer({ getDb: () => db }, CALLERS, async (baseUrl) => {
    const createRes = await realFetch(`${baseUrl}/api/workspaces/maps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'owner' },
      body: JSON.stringify({ name: 'Coord Guard Test' }),
    });
    const wsId = (await createRes.json()).workspace.id;

    const nullIsland = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'owner' },
      body: JSON.stringify({ body: 'Origin pin', lat: 0, lng: 0 }),
    });
    assert.equal(nullIsland.status, 400);

    const outOfRange = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'owner' },
      body: JSON.stringify({ body: 'North pole', lat: 89.5, lng: 18.4 }),
    });
    assert.equal(outOfRange.status, 400);
  });
});

test('Invite and member endpoints reject prototype-polluting UIDs and malformed email strings', async () => {
  const { db } = makeInMemoryDb();

  await withServer({ getDb: () => db }, CALLERS, async (baseUrl) => {
    const createRes = await realFetch(`${baseUrl}/api/workspaces/maps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'owner' },
      body: JSON.stringify({ name: 'Security Guard Test' }),
    });
    const wsId = (await createRes.json()).workspace.id;

    for (const badUid of ['__proto__', 'constructor', 'prototype']) {
      const badInvite = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}/invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-caller': 'owner' },
        body: JSON.stringify({ email: 'safe@capewise.test', role: 'view', uid: badUid }),
      });
      assert.equal(badInvite.status, 400);
      assert.equal((await badInvite.json()).code, 'INVALID_UID');

      const badPatch = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}/members/${badUid}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-test-caller': 'owner' },
        body: JSON.stringify({ role: 'edit' }),
      });
      assert.equal(badPatch.status, 400);
      assert.equal((await badPatch.json()).code, 'INVALID_UID');
    }

    const redosEmail = `!@!${'.!'.repeat(200)}`;
    const badEmailRes = await realFetch(`${baseUrl}/api/workspaces/maps/${wsId}/invites`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-caller': 'owner' },
      body: JSON.stringify({ email: redosEmail, role: 'view' }),
    });
    assert.equal(badEmailRes.status, 400);
    assert.equal((await badEmailRes.json()).code, 'INVALID_EMAIL');
  });
});

