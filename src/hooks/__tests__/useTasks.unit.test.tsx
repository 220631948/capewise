/**
 * ============================================================
 * FILE: src/hooks/__tests__/useTasks.unit.test.tsx
 * PURPOSE:
 *   Unit tests for src/hooks/useTasks.ts covering refetch recovery,
 *   optional status on createTask (defaulting to 'todo'), and
 *   reorderTasks reconciliation + original error propagation.
 *
 * RESPONSIBILITIES:
 *   - Verify useTasks exposes refetch and clears load error on retry
 *   - Verify createTask forwards explicit status (e.g. 'in_progress') and defaults to 'todo'
 *   - Verify reorderTasks reconciles via fetchTasks on failure and rethrows the original error
 *   - Verify reorderTasks preserves the original write error even if reconciliation fetch fails
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe unit test protecting useTasks hook contracts.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 hook harness around useTasks(deps)
 *   - AuthContext provider with mock authenticated user
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/hooks/useTasks, @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input: Mocked Firestore deps + AuthContext user
 *   Output: Verified hook state transitions, Firestore payloads, and error propagation
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created initial unit test suite for useTasks status and error recovery.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useTasks.unit.test.tsx`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act, useEffect } from 'react';
import { JSDOM } from 'jsdom';
import { createRoot } from 'react-dom/client';
import { AuthContext } from '@/contexts/AuthContext';
import { useTasks, type Task, type UseTasksDeps } from '@/hooks/useTasks';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/tasks',
  });

  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'HTMLElement',
    'Element',
    'Node',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of globals) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
  }

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, val] of saved.entries()) {
        (globalThis as Record<string, unknown>)[key] = val;
      }
      dom.window.close();
    },
  };
}

function makeSnapshot(tasks: Task[]) {
  return {
    docs: tasks.map((t) => ({
      id: t.id,
      data: () => {
        const { id: _id, ...rest } = t;
        return rest;
      },
    })),
  } as unknown as Awaited<ReturnType<NonNullable<UseTasksDeps['getDocs']>>>;
}

const SAMPLE_TASKS: Task[] = [
  {
    id: 'task-1',
    ownerUid: 'user-1',
    title: 'Inspect parcel',
    status: 'todo',
    priority: 'high',
    order: 0,
    createdAt: '2026-12-29T00:00:00Z',
    updatedAt: '2026-12-29T00:00:00Z',
  },
  {
    id: 'task-2',
    ownerUid: 'user-1',
    title: 'Review zoning',
    status: 'in_progress',
    priority: 'medium',
    order: 1,
    createdAt: '2026-12-29T00:00:00Z',
    updatedAt: '2026-12-29T00:00:00Z',
  },
];

async function mountUseTasks(deps: UseTasksDeps) {
  const env = setupDom();
  const root = createRoot(env.container);
  let latest: ReturnType<typeof useTasks> | null = null;

  function Harness() {
    const result = useTasks(deps);
    useEffect(() => {
      latest = result;
    });
    return null;
  }

  const authValue = {
    user: { uid: 'user-1', email: 'planner@capewise.co.za' },
    loading: false,
    isAuthenticated: true,
    isAnonymous: false,
    role: 'standard_user',
    tenantId: 'tenant-1',
    claims: {},
  } as unknown as React.ContextType<typeof AuthContext>;

  await act(async () => {
    root.render(
      React.createElement(
        AuthContext.Provider,
        { value: authValue },
        React.createElement(Harness),
      ),
    );
  });

  return {
    get current() {
      assert.ok(latest, 'Expected hook to have rendered');
      return latest;
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    },
  };
}

function makeBaseDeps(overrides: Partial<UseTasksDeps> = {}): UseTasksDeps {
  return {
    collection: (() => ({ path: 'tasks' })) as unknown as UseTasksDeps['collection'],
    query: ((...args: unknown[]) => ({ args })) as unknown as UseTasksDeps['query'],
    where: ((...args: unknown[]) => ({ args })) as unknown as UseTasksDeps['where'],
    doc: ((_db: unknown, col: string, id: string) => ({ path: `${col}/${id}`, id })) as unknown as UseTasksDeps['doc'],
    serverTimestamp: (() => 'SERVER_TS') as unknown as UseTasksDeps['serverTimestamp'],
    getDocs: (async () => makeSnapshot(SAMPLE_TASKS)) as unknown as UseTasksDeps['getDocs'],
    setDoc: (async () => {}) as unknown as UseTasksDeps['setDoc'],
    updateDoc: (async () => {}) as unknown as UseTasksDeps['updateDoc'],
    deleteDoc: (async () => {}) as unknown as UseTasksDeps['deleteDoc'],
    ...overrides,
  };
}

describe('useTasks hook', () => {
  it('exposes refetch and recovers from an initial load failure', async () => {
    let calls = 0;
    const deps = makeBaseDeps({
      getDocs: (async () => {
        calls += 1;
        if (calls === 1) {
          throw new Error('Firestore offline');
        }
        return makeSnapshot(SAMPLE_TASKS);
      }) as unknown as UseTasksDeps['getDocs'],
    });

    const harness = await mountUseTasks(deps);
    try {
      assert.equal(harness.current.error, 'Firestore offline');
      assert.equal(harness.current.tasks.length, 0);
      assert.equal(typeof harness.current.refetch, 'function');

      await act(async () => {
        await harness.current.refetch();
      });

      assert.equal(harness.current.error, null);
      assert.equal(harness.current.tasks.length, 2);
      assert.equal(calls, 2);
    } finally {
      await harness.unmount();
    }
  });

  it('supports optional status in createTask and defaults to todo when omitted', async () => {
    const writtenDocs: Task[] = [];
    const deps = makeBaseDeps({
      getDocs: (async () => makeSnapshot(writtenDocs)) as unknown as UseTasksDeps['getDocs'],
      setDoc: (async (_ref: unknown, payload: unknown) => {
        writtenDocs.push(payload as Task);
      }) as unknown as UseTasksDeps['setDoc'],
    });

    const harness = await mountUseTasks(deps);
    try {
      await act(async () => {
        await harness.current.createTask('Default status task', 'desc');
      });

      await act(async () => {
        await harness.current.createTask('Active work task', 'working', {
          status: 'in_progress',
          priority: 'high',
        });
      });

      assert.equal(writtenDocs.length, 2);
      assert.equal(writtenDocs[0].status, 'todo');
      assert.equal(writtenDocs[1].status, 'in_progress');
      assert.equal(writtenDocs[1].priority, 'high');
    } finally {
      await harness.unmount();
    }
  });

  it('reconciles via fetchTasks and rethrows original error when reorderTasks fails', async () => {
    let getDocsCalls = 0;
    const reorderError = new Error('Permission denied on reorder');
    const deps = makeBaseDeps({
      getDocs: (async () => {
        getDocsCalls += 1;
        return makeSnapshot(SAMPLE_TASKS);
      }) as unknown as UseTasksDeps['getDocs'],
      updateDoc: (async () => {
        throw reorderError;
      }) as unknown as UseTasksDeps['updateDoc'],
    });

    const harness = await mountUseTasks(deps);
    try {
      assert.equal(getDocsCalls, 1);
      assert.deepEqual(
        harness.current.tasks.map((t) => t.id),
        ['task-1', 'task-2'],
      );

      let caught: unknown = null;
      await act(async () => {
        try {
          await harness.current.reorderTasks(['task-2', 'task-1']);
        } catch (err) {
          caught = err;
        }
      });

      assert.equal(caught, reorderError, 'reorderTasks must rethrow the original write error');
      assert.equal(getDocsCalls, 2, 'reorderTasks must reconcile by calling fetchTasks');
      assert.deepEqual(
        harness.current.tasks.map((t) => t.id),
        ['task-1', 'task-2'],
        'Task order must be reconciled back to server state after failure',
      );
    } finally {
      await harness.unmount();
    }
  });

  it('preserves original reorder error even when reconciliation fetchTasks also fails', async () => {
    let getDocsCalls = 0;
    const reorderError = new Error('Write conflict during reorder');
    const deps = makeBaseDeps({
      getDocs: (async () => {
        getDocsCalls += 1;
        if (getDocsCalls === 1) {
          return makeSnapshot(SAMPLE_TASKS);
        }
        throw new Error('Network dropped during refetch');
      }) as unknown as UseTasksDeps['getDocs'],
      updateDoc: (async () => {
        throw reorderError;
      }) as unknown as UseTasksDeps['updateDoc'],
    });

    const harness = await mountUseTasks(deps);
    try {
      let caught: unknown = null;
      await act(async () => {
        try {
          await harness.current.reorderTasks(['task-2', 'task-1']);
        } catch (err) {
          caught = err;
        }
      });

      assert.equal(caught, reorderError, 'Original reorder write error must be preserved');
      assert.equal(getDocsCalls, 2);
    } finally {
      await harness.unmount();
    }
  });
});
