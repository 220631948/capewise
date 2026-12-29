/**
 * ============================================================
 * FILE: src/pages/app/__tests__/TasksPage.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for TasksPage covering CollectionStateView load/error
 *   recovery, status selection in create and inline edit forms, quick status
 *   badge cycling, and error toast / state preservation on failed create,
 *   edit, and reorder mutations.
 *
 * RESPONSIBILITIES:
 *   - Verify load errors render ErrorState (role="alert") with Retry wired to refetch
 *     and hide the filter bar and "No tasks yet" empty card
 *   - Verify creating a task with status 'in_progress' passes status to createTask
 *     and resets status to 'todo' after creation or Cancel
 *   - Verify inline editing syncs with task props, submits updated status, disables
 *     "Save Changes" while pending, and stays open with toast on failure
 *   - Verify status badge button cycles todo -> in_progress -> done -> todo while
 *     checkbox preserves todo <-> done completion toggling
 *   - Verify failed create and reorder mutations surface destructive toasts without
 *     losing form input or leaving stale order
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe unit test protecting TasksPage UX and error recovery.
 *
 * KEY ELEMENTS:
 *   - JSDOM + MemoryRouter + DestructiveActionProvider + Toaster harness
 *   - Injected mock tasksHook via TasksPageProps
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/TasksPage, @/hooks/useTasks, @/components/ui/Toaster, @/components/ui/useToast
 *
 * DATA FLOW:
 *   Input: Mocked useTasks hook + DOM interactions
 *   Output: Verified DOM state, toast notifications, and hook mutation calls
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created initial TasksPage unit test suite.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/pages/app/__tests__/TasksPage.unit.test.tsx`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { Task, useTasks } from '@/hooks/useTasks';

const SAMPLE_TASKS: Task[] = [
  {
    id: 'task-1',
    ownerUid: 'user-1',
    title: 'Inspect Camps Bay erf',
    description: 'Check boundary lines',
    status: 'todo',
    priority: 'high',
    dueDate: '2027-01-15',
    order: 0,
    createdAt: '2026-12-29T00:00:00Z',
    updatedAt: '2026-12-29T00:00:00Z',
  },
  {
    id: 'task-2',
    ownerUid: 'user-1',
    title: 'Review zoning certificate',
    description: 'Verify GR2 coverage',
    status: 'in_progress',
    priority: 'medium',
    order: 1,
    createdAt: '2026-12-29T00:00:00Z',
    updatedAt: '2026-12-29T00:00:00Z',
  },
  {
    id: 'task-3',
    ownerUid: 'user-1',
    title: 'Archive survey diagram',
    status: 'done',
    priority: 'low',
    order: 2,
    createdAt: '2026-12-29T00:00:00Z',
    updatedAt: '2026-12-29T00:00:00Z',
  },
];

interface DomHarness {
  doc: Document;
  mountPage: (hook: typeof useTasks) => Promise<void>;
  unmount: () => Promise<void>;
  click: (el: Element | null) => Promise<void>;
  setInputValue: (
    el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null,
    value: string,
  ) => Promise<void>;
  submitForm: (form: HTMLFormElement | null) => Promise<void>;
  dispatchKey: (el: HTMLElement | null, key: string, code: string) => Promise<void>;
  findButtonByText: (text: string) => HTMLButtonElement | null;
  flush: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/tasks',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    HTMLFormElement: g.HTMLFormElement,
    NodeFilter: g.NodeFilter,
    Element: g.Element,
    Node: g.Node,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    AbortController: g.AbortController,
    AbortSignal: g.AbortSignal,
    MutationObserver: g.MutationObserver,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    ResizeObserver: g.ResizeObserver,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.NodeFilter = dom.window.NodeFilter;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.AbortController = dom.window.AbortController;
  g.AbortSignal = dom.window.AbortSignal;
  g.MutationObserver = dom.window.MutationObserver;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  dom.window.scrollTo = () => {};
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  const ReactMod = await import('react');
  const { act } = ReactMod;
  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter } = await import('react-router');
  const { DestructiveActionProvider } = await import('@/contexts/DestructiveActionContext');
  const { TasksPage } = await import('@/pages/app/TasksPage');
  const { Toaster } = await import('@/components/ui/Toaster');
  const { useToast } = await import('@/components/ui/useToast');

  let clearToasts: (() => void) | null = null;
  function ToastCleaner() {
    const { dismiss } = useToast();
    clearToasts = () => dismiss();
    return null;
  }

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const h: DomHarness = {
    doc: dom.window.document,
    mountPage: async (hook) => {
      await act(async () => {
        root.render(
          ReactMod.createElement(
            MemoryRouter,
            { initialEntries: ['/app/tasks'] },
            ReactMod.createElement(
              DestructiveActionProvider,
              null,
              ReactMod.createElement(ToastCleaner),
              ReactMod.createElement(TasksPage, { tasksHook: hook }),
              ReactMod.createElement(Toaster),
            ),
          ),
        );
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
    click: async (el) => {
      assert.ok(el, 'Expected element to exist before clicking');
      await act(async () => {
        (el as HTMLElement).click();
      });
    },
    setInputValue: async (el, value) => {
      assert.ok(el, 'Expected form control to exist');
      const proto =
        el.tagName === 'SELECT'
          ? dom.window.HTMLSelectElement.prototype
          : el.tagName === 'TEXTAREA'
            ? dom.window.HTMLTextAreaElement.prototype
            : dom.window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      assert.ok(setter, 'Expected native value setter');
      await act(async () => {
        setter.call(el, value);
        el.dispatchEvent(
          new dom.window.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }),
        );
      });
    },
    submitForm: async (form) => {
      assert.ok(form, 'Expected form element to exist');
      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });
    },
    dispatchKey: async (el, key, code) => {
      assert.ok(el, 'Expected element to exist before dispatching key');
      await act(async () => {
        el.focus();
        el.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true }),
        );
      });
    },
    findButtonByText: (text) => {
      const buttons = Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[];
      return buttons.find((b) => b.textContent?.trim() === text) ?? null;
    },
    flush: async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    },
  };

  try {
    await fn(h);
  } finally {
    if (clearToasts) {
      await act(async () => {
        clearToasts?.();
      });
    }
    await h.unmount().catch(() => {});
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.HTMLFormElement = prev.HTMLFormElement;
    g.NodeFilter = prev.NodeFilter;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.AbortController = prev.AbortController;
    g.AbortSignal = prev.AbortSignal;
    g.MutationObserver = prev.MutationObserver;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.ResizeObserver = prev.ResizeObserver;
    dom.window.close();
  }
}

function makeTasksHook(
  overrides: Partial<ReturnType<typeof useTasks>> = {},
): typeof useTasks {
  return () => ({
    tasks: SAMPLE_TASKS,
    rawTasks: SAMPLE_TASKS,
    isLoading: false,
    error: null,
    refetch: async () => {},
    filterPriority: 'all',
    setFilterPriority: () => {},
    sortBy: 'order',
    setSortBy: () => {},
    createTask: async () => {},
    updateTask: async () => {},
    deleteTask: async () => {},
    reorderTasks: async () => {},
    ...overrides,
  });
}

describe('TasksPage error recovery and status controls', () => {
  it('renders ErrorState with Retry button on load failure and hides filter bar and empty card', async () => {
    let retryCalls = 0;
    const hook = makeTasksHook({
      tasks: [],
      rawTasks: [],
      error: 'Firestore permission denied',
      refetch: async () => {
        retryCalls += 1;
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook);

      const alertEl = h.doc.querySelector('[role="alert"]');
      assert.ok(alertEl, 'Expected CollectionStateView ErrorState with role="alert"');
      assert.ok(alertEl.textContent?.includes('Failed to load tasks'));
      assert.ok(alertEl.textContent?.includes('Firestore permission denied'));
      assert.ok(!h.doc.body.textContent?.includes('No tasks yet'), 'Error must not be masked by empty state');
      assert.equal(h.findButtonByText('in progress'), null, 'Filter bar should be hidden when error is present');

      const retryBtn = h.findButtonByText('Retry');
      assert.ok(retryBtn, 'Expected Retry button in ErrorState');
      await h.click(retryBtn);
      assert.equal(retryCalls, 1, 'Clicking Retry must invoke refetch');
    });
  });

  it('creates an in_progress task and resets status to todo after creation and cancel', async () => {
    const created: Array<{ title: string; desc?: string; options?: Record<string, unknown> }> = [];
    const hook = makeTasksHook({
      createTask: async (title, desc, options) => {
        created.push({ title, desc, options });
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook);

      await h.click(h.findButtonByText('New Task'));

      const titleInput = h.doc.querySelector('#new-task-title') as HTMLInputElement;
      const statusSelect = h.doc.querySelector('#new-task-status') as HTMLSelectElement;
      assert.equal(statusSelect.value, 'todo', 'Default create status should be todo');

      await h.setInputValue(titleInput, 'Draft heritage report');
      await h.setInputValue(statusSelect, 'in_progress');
      await h.submitForm(titleInput.closest('form'));

      assert.equal(created.length, 1);
      assert.equal(created[0].title, 'Draft heritage report');
      assert.equal(created[0].options?.status, 'in_progress');

      // Re-open create form and verify status reset to 'todo'
      await h.click(h.findButtonByText('New Task'));
      const reopenedStatus = h.doc.querySelector('#new-task-status') as HTMLSelectElement;
      assert.equal(reopenedStatus.value, 'todo', 'Status should reset to todo after creation');

      // Change status then cancel, and verify status resets to 'todo'
      await h.setInputValue(reopenedStatus, 'done');
      await h.click(h.findButtonByText('Cancel'));
      await h.click(h.findButtonByText('New Task'));
      const afterCancelStatus = h.doc.querySelector('#new-task-status') as HTMLSelectElement;
      assert.equal(afterCancelStatus.value, 'todo', 'Status should reset to todo after cancel');
    });
  });

  it('keeps create form open with input intact and shows destructive toast when createTask fails', async () => {
    let rejectCreate!: (err: Error) => void;
    const hook = makeTasksHook({
      createTask: () =>
        new Promise<void>((_resolve, reject) => {
          rejectCreate = reject;
        }),
    });

    await withDom(async (h) => {
      await h.mountPage(hook);

      await h.click(h.findButtonByText('New Task'));
      const titleInput = h.doc.querySelector('#new-task-title') as HTMLInputElement;
      const statusSelect = h.doc.querySelector('#new-task-status') as HTMLSelectElement;
      await h.setInputValue(titleInput, 'Unstable write task');
      await h.setInputValue(statusSelect, 'in_progress');

      // Start submit (stays pending until rejected)
      await h.submitForm(titleInput.closest('form'));
      const submitBtn = h.findButtonByText('Save Task');
      assert.ok(submitBtn?.disabled, 'Submit button must be disabled while create is pending');

      rejectCreate(new Error('Quota exceeded'));
      await h.flush();

      // Form remains open with user input intact
      const persistedTitle = h.doc.querySelector('#new-task-title') as HTMLInputElement | null;
      const persistedStatus = h.doc.querySelector('#new-task-status') as HTMLSelectElement | null;
      assert.ok(persistedTitle, 'Create form must remain open on error');
      assert.equal(persistedTitle.value, 'Unstable write task');
      assert.equal(persistedStatus?.value, 'in_progress');
      assert.ok(h.doc.body.textContent?.includes('Failed to create task'));
      assert.ok(h.doc.body.textContent?.includes('Quota exceeded'));
    });
  });

  it('edits task status to in_progress, disables Save Changes while pending, and handles edit failure', async () => {
    const updates: Array<{ id: string; data: Partial<Task> }> = [];
    let resolveUpdate!: () => void;
    let shouldFail = false;

    const hook = makeTasksHook({
      updateTask: (id, data) => {
        updates.push({ id, data });
        return new Promise<void>((resolve, reject) => {
          resolveUpdate = () => {
            if (shouldFail) reject(new Error('Update rejected'));
            else resolve();
          };
        });
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook);

      // Open edit for task-1 (todo)
      const editButtons = h.doc.querySelectorAll('button[aria-label="Edit task"]');
      await h.click(editButtons[0]);

      const editStatus = h.doc.querySelector('#edit-task-status-task-1') as HTMLSelectElement;
      assert.equal(editStatus.value, 'todo');
      await h.setInputValue(editStatus, 'in_progress');

      // First test failure path: stays open + destructive toast
      shouldFail = true;
      await h.click(h.findButtonByText('Save Changes'));
      const pendingSaveBtn = h.findButtonByText('Save Changes');
      assert.ok(pendingSaveBtn?.disabled, 'Save Changes must be disabled while update is pending');

      resolveUpdate();
      await h.flush();

      assert.ok(h.doc.querySelector('#edit-task-status-task-1'), 'Inline edit form must stay open on failure');
      assert.ok(h.doc.body.textContent?.includes('Failed to update task'));
      assert.ok(h.doc.body.textContent?.includes('Update rejected'));

      // Retry and succeed: closes editor
      shouldFail = false;
      await h.click(h.findButtonByText('Save Changes'));
      resolveUpdate();
      await h.flush();

      assert.equal(h.doc.querySelector('#edit-task-status-task-1'), null, 'Inline edit form must close on success');
      assert.equal(updates[1].id, 'task-1');
      assert.equal(updates[1].data.status, 'in_progress');
    });
  });

  it('cycles status todo -> in_progress -> done -> todo via status badge button and keeps checkbox toggle', async () => {
    const updates: Array<{ id: string; data: Partial<Task> }> = [];
    const hook = makeTasksHook({
      updateTask: async (id, data) => {
        updates.push({ id, data });
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook);

      // task-1 is todo -> clicking status badge moves to in_progress
      const todoCycleBtn = h.doc.querySelector(
        'button[aria-label="Change status for Inspect Camps Bay erf from To Do to In Progress"]',
      );
      await h.click(todoCycleBtn);

      // task-2 is in_progress -> clicking status badge moves to done
      const inProgressCycleBtn = h.doc.querySelector(
        'button[aria-label="Change status for Review zoning certificate from In Progress to Done"]',
      );
      await h.click(inProgressCycleBtn);

      // task-3 is done -> clicking status badge moves to todo
      const doneCycleBtn = h.doc.querySelector(
        'button[aria-label="Change status for Archive survey diagram from Done to To Do"]',
      );
      await h.click(doneCycleBtn);

      // Checkbox on task-1 still toggles directly to done
      const completeCheckbox = h.doc.querySelector('button[aria-label="Mark task as completed"]');
      await h.click(completeCheckbox);

      assert.deepEqual(updates, [
        { id: 'task-1', data: { status: 'in_progress' } },
        { id: 'task-2', data: { status: 'done' } },
        { id: 'task-3', data: { status: 'todo' } },
        { id: 'task-1', data: { status: 'done' } },
      ]);
    });
  });

  it('shows destructive error toast and rolls back order when reorderTasks fails during keyboard drag reorder', async () => {
    const reorderCalls: string[][] = [];
    const hook = makeTasksHook({
      reorderTasks: async (orderedIds) => {
        reorderCalls.push(orderedIds);
        throw new Error('Reorder write failed');
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook);

      // Give sortable cards non-overlapping bounding rects so dnd-kit KeyboardSensor can navigate between them
      const handles = Array.from(
        h.doc.querySelectorAll('div[aria-label^="Drag to reorder "]'),
      ) as HTMLElement[];
      assert.equal(handles.length, 3);
      handles.forEach((handle, idx) => {
        const card = handle.closest('div.p-3') as HTMLElement | null;
        const rect = {
          top: idx * 80,
          bottom: idx * 80 + 60,
          left: 0,
          right: 600,
          width: 600,
          height: 60,
          x: 0,
          y: idx * 80,
          toJSON: () => {},
        } as DOMRect;
        handle.getBoundingClientRect = () => rect;
        if (card) {
          card.getBoundingClientRect = () => rect;
        }
      });

      const dragHandle = handles[0];
      await h.dispatchKey(dragHandle, ' ', 'Space');
      await h.flush();
      await h.dispatchKey(dragHandle, 'ArrowDown', 'ArrowDown');
      await h.flush();
      await h.dispatchKey(dragHandle, ' ', 'Space');
      await h.flush();

      assert.equal(reorderCalls.length, 1, 'Expected keyboard drag-and-drop to invoke reorderTasks');
      assert.deepEqual(reorderCalls[0], ['task-2', 'task-1', 'task-3']);
      assert.ok(h.doc.body.textContent?.includes('Failed to reorder tasks'));
      assert.ok(h.doc.body.textContent?.includes('Reorder write failed'));

      // Verify order rolled back to original task-1, task-2, task-3
      const titlesAfterRollback = Array.from(
        h.doc.querySelectorAll('div[aria-label^="Drag to reorder "]'),
      ).map((el) => el.getAttribute('aria-label'));
      assert.deepEqual(titlesAfterRollback, [
        'Drag to reorder Inspect Camps Bay erf',
        'Drag to reorder Review zoning certificate',
        'Drag to reorder Archive survey diagram',
      ]);
    });
  });
});
