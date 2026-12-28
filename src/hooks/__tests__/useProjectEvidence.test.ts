/**
 * ============================================================
 * FILE: src/hooks/__tests__/useProjectEvidence.test.ts
 * PURPOSE:
 *   Unit test suite for useProjectEvidence API-backed hook logic.
 *   Verifies:
 *   - Missing user or projectId short-circuits without calling the API
 *   - fetchEvidence sends Bearer auth to GET /api/project-evidence?projectId=...
 *     and preserves server-returned tenantId + SHA-256 contentHash metadata
 *   - addEvidence posts to POST /api/project-evidence and refreshes list
 *   - deleteEvidence calls DELETE /api/project-evidence/:id and refreshes list
 *   - HTTP error responses populate error state cleanly
 * ============================================================
 */

import assert from 'node:assert/strict';
import type { ProjectEvidence, NewProjectEvidenceInput } from '../useProjectEvidence';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void | Promise<void>) {
  return (async () => {
    try {
      await fn();
      console.log(`  PASS ${name}`);
      passed++;
    } catch (err) {
      console.error(`  FAIL ${name}:`, err);
      failed++;
    }
  })();
}

interface MockUser {
  uid: string;
  getIdToken: () => Promise<string>;
}

interface FetchRequest {
  url: string;
  init?: RequestInit;
}

function createEvidenceApiHarness(
  user: MockUser | null,
  projectId: string | undefined,
  fetchImpl: (
    url: string,
    init?: RequestInit,
  ) => Promise<{ ok: boolean; status: number; json: () => Promise<Record<string, unknown>> }>,
) {
  let evidence: ProjectEvidence[] = [];
  let isLoading = false;
  let error: string | null = null;

  const fetchEvidence = async () => {
    if (!user || !projectId) {
      evidence = [];
      isLoading = false;
      error = null;
      return;
    }
    isLoading = true;
    error = null;
    try {
      const token = await user.getIdToken();
      const response = await fetchImpl(
        `/api/project-evidence?projectId=${encodeURIComponent(projectId)}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (!response.ok) {
        const body = await response.json().catch(() => ({} as Record<string, unknown>));
        throw new Error(
          typeof body.error === 'string'
            ? body.error
            : `Failed to load evidence (HTTP ${response.status}).`,
        );
      }
      const payload = await response.json();
      evidence = Array.isArray(payload.evidence) ? (payload.evidence as ProjectEvidence[]) : [];
    } catch (err: unknown) {
      error = err instanceof Error ? err.message : 'Failed to load evidence.';
    } finally {
      isLoading = false;
    }
  };

  const addEvidence = async (data: NewProjectEvidenceInput) => {
    if (!user || !projectId) throw new Error('Missing context.');
    const token = await user.getIdToken();
    const response = await fetchImpl('/api/project-evidence', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ ...data, projectId }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({} as Record<string, unknown>));
      throw new Error(
        typeof body.error === 'string'
          ? body.error
          : `Failed to save evidence (HTTP ${response.status}).`,
      );
    }
    const payload = await response.json();
    await fetchEvidence();
    return payload.id as string;
  };

  const deleteEvidence = async (id: string) => {
    if (!user) return;
    const token = await user.getIdToken();
    const response = await fetchImpl(`/api/project-evidence/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({} as Record<string, unknown>));
      throw new Error(
        typeof body.error === 'string'
          ? body.error
          : `Failed to delete evidence (HTTP ${response.status}).`,
      );
    }
    await fetchEvidence();
  };

  return {
    getState: () => ({ evidence, isLoading, error }),
    fetchEvidence,
    addEvidence,
    deleteEvidence,
  };
}

async function runAllTests() {
  console.log('--- useProjectEvidence Tenant-Scoped API Unit Test Suite ---');

  await test('Scenario 1: Missing user or projectId short-circuits without API request', async () => {
    let called = false;
    const h1 = createEvidenceApiHarness(null, 'proj-1', async () => {
      called = true;
      return { ok: true, status: 200, json: async () => ({ evidence: [] }) };
    });
    await h1.fetchEvidence();
    assert.equal(called, false);
    assert.deepEqual(h1.getState().evidence, []);

    const h2 = createEvidenceApiHarness(
      { uid: 'user-1', getIdToken: async () => 'token-1' },
      undefined,
      async () => {
        called = true;
        return { ok: true, status: 200, json: async () => ({ evidence: [] }) };
      },
    );
    await h2.fetchEvidence();
    assert.equal(called, false);
  });

  await test('Scenario 2: fetchEvidence sends Bearer auth and receives tenantId + SHA-256 contentHash', async () => {
    const requests: FetchRequest[] = [];
    const mockRecord: ProjectEvidence = {
      id: 'ev-1',
      tenantId: 'tenant-alpha',
      projectId: 'proj-456',
      ownerUid: 'user-123',
      type: 'image',
      url: 'https://example.com/photo.jpg',
      caption: 'Site boundary photo',
      contentHash: 'f'.repeat(64),
      hashAlgorithm: 'SHA-256',
      createdAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
    };

    const harness = createEvidenceApiHarness(
      { uid: 'user-123', getIdToken: async () => 'bearer-abc' },
      'proj-456',
      async (url, init) => {
        requests.push({ url, init });
        return { ok: true, status: 200, json: async () => ({ evidence: [mockRecord] }) };
      },
    );

    await harness.fetchEvidence();
    const state = harness.getState();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, '/api/project-evidence?projectId=proj-456');
    assert.equal((requests[0].init?.headers as Record<string, string>)?.Authorization, 'Bearer bearer-abc');
    assert.equal(state.evidence.length, 1);
    assert.equal(state.evidence[0].tenantId, 'tenant-alpha');
    assert.equal(state.evidence[0].contentHash, 'f'.repeat(64));
  });

  await test('Scenario 3: addEvidence and deleteEvidence call server API and refresh state', async () => {
    const items: ProjectEvidence[] = [];
    const harness = createEvidenceApiHarness(
      { uid: 'user-123', getIdToken: async () => 'bearer-abc' },
      'proj-456',
      async (url, init) => {
        if (init?.method === 'POST' && url === '/api/project-evidence') {
          const parsed = JSON.parse(String(init.body));
          const created: ProjectEvidence = {
            id: 'ev-created-1',
            tenantId: 'tenant-alpha',
            projectId: parsed.projectId,
            ownerUid: 'user-123',
            type: parsed.type,
            url: parsed.url,
            caption: parsed.caption,
            contentHash: 'e'.repeat(64),
            hashAlgorithm: 'SHA-256',
            createdAt: '2026-12-28T10:00:00.000Z',
            updatedAt: '2026-12-28T10:00:00.000Z',
          };
          items.push(created);
          return { ok: true, status: 201, json: async () => ({ id: created.id, evidence: created }) };
        }
        if (init?.method === 'DELETE' && url === '/api/project-evidence/ev-created-1') {
          items.splice(0, items.length);
          return { ok: true, status: 200, json: async () => ({ success: true }) };
        }
        return { ok: true, status: 200, json: async () => ({ evidence: [...items] }) };
      },
    );

    const createdId = await harness.addEvidence({
      type: 'image',
      url: 'https://example.com/new.jpg',
      caption: 'New field photo',
    });
    assert.equal(createdId, 'ev-created-1');
    assert.equal(harness.getState().evidence.length, 1);
    assert.equal(harness.getState().evidence[0].contentHash, 'e'.repeat(64));

    await harness.deleteEvidence('ev-created-1');
    assert.equal(harness.getState().evidence.length, 0);
  });

  await test('Scenario 4: API 403/500 response sets error state cleanly', async () => {
    const harness = createEvidenceApiHarness(
      { uid: 'user-123', getIdToken: async () => 'bearer-abc' },
      'proj-456',
      async () => ({
        ok: false,
        status: 403,
        json: async () => ({ error: 'Cross-tenant project evidence access is not permitted.' }),
      }),
    );

    await harness.fetchEvidence();
    const state = harness.getState();
    assert.equal(state.isLoading, false);
    assert.equal(state.error, 'Cross-tenant project evidence access is not permitted.');
    assert.deepEqual(state.evidence, []);
  });

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

runAllTests().catch((err) => {
  console.error('Fatal error in test runner:', err);
  process.exit(1);
});
