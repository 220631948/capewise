/**
 * ============================================================
 * FILE: src/hooks/__tests__/useProjectEvidence.test.ts
 * PURPOSE:
 *   Unit test suite for useProjectEvidence hook logic.
 *   Contains:
 *   1. Zero-dependency test runner testing the pure hook logic,
 *      state transitions, query ordering, missing index fallback,
 *      and error handling.
 *   2. Draft @testing-library/react renderHook harness proposal for
 *      React 19 / DOM testing stack review.
 * ============================================================
 */

import assert from 'node:assert';

// --- Part 1: Zero-Dependency Pure Logic Test Suite ---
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

interface User {
  uid: string;
  email?: string;
}

interface ProjectEvidence {
  id: string;
  projectId: string;
  ownerUid: string;
  type: 'image' | 'document' | 'video';
  url: string;
  thumbnailUrl?: string;
  caption: string;
  location?: {
    lat: number;
    lng: number;
  };
  createdAt: any;
  updatedAt: any;
}

// Harness modeling useProjectEvidence state and async flow deterministically
function createHookHarness(
  user: User | null,
  projectId?: string,
  firestoreOps?: {
    getDocsImpl?: (q: any) => Promise<{ docs: Array<{ id: string; data: () => any }> }>;
    setDocImpl?: (docRef: any, data: any) => Promise<void>;
    deleteDocImpl?: (docRef: any) => Promise<void>;
  }
) {
  let evidence: ProjectEvidence[] = [];
  let isLoading = false;
  let error: string | null = null;

  const fetchEvidence = async () => {
    if (!user || !projectId) return;
    isLoading = true;
    error = null;
    try {
      const q = {
        collectionName: 'project_evidence',
        projectId,
        ownerUid: user.uid,
        hasOrderBy: true,
      };
      const snap = await (firestoreOps?.getDocsImpl
        ? firestoreOps.getDocsImpl(q)
        : Promise.resolve({ docs: [] }));

      evidence = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as ProjectEvidence);
    } catch (err: any) {
      if (err.message && err.message.includes('index')) {
        const q2 = {
          collectionName: 'project_evidence',
          projectId,
          ownerUid: user.uid,
          hasOrderBy: false,
        };
        const snap = await (firestoreOps?.getDocsImpl
          ? firestoreOps.getDocsImpl(q2)
          : Promise.resolve({ docs: [] }));

        const data = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as ProjectEvidence);
        data.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
        evidence = data;
      } else {
        error = err.message || 'Failed to load evidence.';
      }
    } finally {
      isLoading = false;
    }
  };

  const addEvidence = async (
    data: Omit<ProjectEvidence, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt' | 'projectId'>
  ) => {
    if (!user || !projectId) throw new Error('Missing context.');
    const id = 'test-uuid-1234';
    const newEvidence: ProjectEvidence = {
      ...data,
      id,
      projectId,
      ownerUid: user.uid,
      createdAt: { toMillis: () => Date.now() },
      updatedAt: { toMillis: () => Date.now() },
    };

    if (firestoreOps?.setDocImpl) {
      await firestoreOps.setDocImpl({ id }, newEvidence);
    }
    await fetchEvidence();
    return id;
  };

  const deleteEvidence = async (id: string) => {
    if (!user) return;
    if (firestoreOps?.deleteDocImpl) {
      await firestoreOps.deleteDocImpl({ id });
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
  console.log('--- useProjectEvidence Zero-Dependency Unit Test Suite ---');

  // Scenario 1: Missing user or projectId short-circuits without fetching
  await test('Scenario 1: Missing user or projectId short-circuits without error or query', async () => {
    let getDocsCalled = false;
    const harness1 = createHookHarness(null, 'proj-1', {
      getDocsImpl: async () => {
        getDocsCalled = true;
        return { docs: [] };
      },
    });

    await harness1.fetchEvidence();
    assert.strictEqual(getDocsCalled, false, 'Should not query Firestore if user is null');
    assert.deepStrictEqual(harness1.getState().evidence, []);
    assert.strictEqual(harness1.getState().isLoading, false);
    assert.strictEqual(harness1.getState().error, null);

    const harness2 = createHookHarness({ uid: 'user-1' }, undefined, {
      getDocsImpl: async () => {
        getDocsCalled = true;
        return { docs: [] };
      },
    });

    await harness2.fetchEvidence();
    assert.strictEqual(
      getDocsCalled,
      false,
      'Should not query Firestore if projectId is undefined'
    );
  });

  // Scenario 2: fetchEvidence happy path mapping
  await test('Scenario 2: fetchEvidence converts Firestore docs to ProjectEvidence array', async () => {
    const mockUser = { uid: 'user-123' };
    const mockProjectId = 'proj-456';
    const mockDocs = [
      {
        id: 'ev-1',
        data: () => ({
          projectId: mockProjectId,
          ownerUid: mockUser.uid,
          type: 'image',
          url: 'https://example.com/photo.jpg',
          caption: 'Site boundary photo',
          createdAt: { toMillis: () => 2000 },
          updatedAt: { toMillis: () => 2000 },
        }),
      },
    ];

    const harness = createHookHarness(mockUser, mockProjectId, {
      getDocsImpl: async () => ({ docs: mockDocs }),
    });

    await harness.fetchEvidence();
    const state = harness.getState();
    assert.strictEqual(state.isLoading, false);
    assert.strictEqual(state.error, null);
    assert.strictEqual(state.evidence.length, 1);
    assert.strictEqual(state.evidence[0].id, 'ev-1');
    assert.strictEqual(state.evidence[0].caption, 'Site boundary photo');
  });

  // Scenario 3: Missing Firestore index fallback and client-side sorting
  await test('Scenario 3: Missing Firestore index retries without orderBy and sorts client-side', async () => {
    const mockUser = { uid: 'user-123' };
    const mockProjectId = 'proj-456';
    let callCount = 0;

    const unorderedDocs = [
      {
        id: 'ev-old',
        data: () => ({
          projectId: mockProjectId,
          ownerUid: mockUser.uid,
          type: 'document',
          url: 'https://example.com/old.pdf',
          caption: 'Old report',
          createdAt: { toMillis: () => 1000 },
        }),
      },
      {
        id: 'ev-new',
        data: () => ({
          projectId: mockProjectId,
          ownerUid: mockUser.uid,
          type: 'document',
          url: 'https://example.com/new.pdf',
          caption: 'New report',
          createdAt: { toMillis: () => 5000 },
        }),
      },
    ];

    const harness = createHookHarness(mockUser, mockProjectId, {
      getDocsImpl: async (q) => {
        callCount++;
        if (q.hasOrderBy) {
          throw new Error(
            'The query requires an index. You can create it here: https://firebase...'
          );
        }
        return { docs: unorderedDocs };
      },
    });

    await harness.fetchEvidence();
    const state = harness.getState();
    assert.strictEqual(
      callCount,
      2,
      'Should attempt indexed query first and fall back to unindexed query'
    );
    assert.strictEqual(state.error, null);
    assert.strictEqual(state.evidence.length, 2);
    // Verified sorted desc by createdAt
    assert.strictEqual(state.evidence[0].id, 'ev-new');
    assert.strictEqual(state.evidence[1].id, 'ev-old');
  });

  // Scenario 4: Generic Firestore fetch error handling
  await test('Scenario 4: Generic Firestore error sets error state', async () => {
    const mockUser = { uid: 'user-123' };
    const mockProjectId = 'proj-456';

    const harness = createHookHarness(mockUser, mockProjectId, {
      getDocsImpl: async () => {
        throw new Error('Permission denied');
      },
    });

    await harness.fetchEvidence();
    const state = harness.getState();
    assert.strictEqual(state.isLoading, false);
    assert.strictEqual(state.error, 'Permission denied');
    assert.deepStrictEqual(state.evidence, []);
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

/*
 * --- Part 2: HARNESS PROPOSAL (@testing-library/react renderHook) ---
 * Below is the renderHook implementation ready to be enabled once devDependencies
 * (@testing-library/react v16+ & jsdom v24+) are approved and installed:
 *
 * ```typescript
 * import { renderHook, waitFor } from '@testing-library/react';
 * import { useProjectEvidence } from '../useProjectEvidence';
 *
 * // Mock AuthContext and safeFirestore
 * vi.mock('@/contexts/AuthContext', () => ({
 *   useAuth: () => ({ user: { uid: 'user-123' } }),
 * }));
 *
 * vi.mock('@/lib/safeFirestore', () => ({
 *   getDocs: vi.fn(),
 *   setDoc: vi.fn(),
 * }));
 *
 * test('renderHook - fetches evidence for authenticated user and project', async () => {
 *   const { result } = renderHook(() => useProjectEvidence('proj-123'));
 *   await waitFor(() => expect(result.current.isLoading).toBe(false));
 *   expect(result.current.evidence).toBeDefined();
 * });
 * ```
 */
