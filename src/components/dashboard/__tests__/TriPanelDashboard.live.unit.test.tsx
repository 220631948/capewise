/**
 * ============================================================
 * FILE: src/components/dashboard/__tests__/TriPanelDashboard.live.unit.test.tsx
 * PURPOSE:
 *   Unit tests for live KPI derivation, live attention queue rendering,
 *   partial hook failure resilience, and zero-projects onboarding checklist
 *   + starter templates in TriPanelDashboard.
 *
 * RESPONSIBILITIES:
 *   - Verify computeDashboardKpis and buildAttentionQueue pure derivations
 *   - Verify zero SEED DATA or DEMO labels appear in rendered output
 *   - Verify unread watchlist matches deep-link to /app/map?erf={erfNumber}
 *   - Verify all-caught-up state when no attention items exist
 *   - Verify zero-projects empty state renders 3-step live-checked checklist,
 *     inline New Project button, /app/map link, and all 3 starter templates
 *   - Verify partial hook errors do not block rendering the projects grid
 *
 * ARCHITECTURE ROLE:
 *   Component and helper unit test suite for TriPanelDashboard.
 *
 * KEY ELEMENTS:
 *   - TriPanelDashboard, computeDashboardKpis, buildAttentionQueue
 *   - STARTER_PROJECT_TEMPLATES
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/components/dashboard/TriPanelDashboard
 *   - @/data/starterProjectTemplates
 *
 * DATA FLOW:
 *   Input: synthetic projects, tasks, watchlists, matchLogs, bookmarks fixtures
 *   Output: pure helper and DOM assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for live dashboard KPIs, attention queue, and onboarding coverage.
 *
 * AI AGENT NOTES:
 *   - Self-contained JSDOM tests; no network or Firestore calls.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import {
  TriPanelDashboard,
  computeDashboardKpis,
  buildAttentionQueue,
} from '../TriPanelDashboard';
import { STARTER_PROJECT_TEMPLATES } from '@/data/starterProjectTemplates';
import type { SavedProject } from '@/hooks/useProjects';
import type { Task } from '@/hooks/useTasks';
import type { MatchLog, Watchlist } from '@/hooks/useWatchlists';
import type { Bookmark } from '@/hooks/useBookmarks';

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/dashboard',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.HTMLElement = prev.HTMLElement;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

function makeProject(overrides: Partial<SavedProject> = {}): SavedProject {
  return {
    id: 'proj-1',
    ownerUid: 'user-1',
    tenantId: 'tenant-1',
    title: 'Sea Point Infill',
    description: 'Atlantic Seaboard zoning study',
    privacy: 'private',
    status: 'active',
    tags: [],
    linkedSavedMapIds: [],
    bookmarkIds: [],
    sourceRefs: ['coct-gv2025'],
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    ownerUid: 'user-1',
    title: 'Verify coastal setback line',
    status: 'todo',
    priority: 'high',
    order: 0,
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

function makeWatchlist(overrides: Partial<Watchlist> = {}): Watchlist {
  return {
    id: 'wl-1',
    ownerUid: 'user-1',
    name: 'Sea Point GR4 Deals',
    filters: { allotmentArea: 'Sea Point', zoning: 'GR4' },
    alertsEnabled: true,
    ...overrides,
  };
}

function makeMatchLog(overrides: Partial<MatchLog> = {}): MatchLog {
  return {
    id: 'ml-1',
    watchlistId: 'wl-1',
    ownerUid: 'user-1',
    erfNumber: '1542',
    allotmentArea: 'Sea Point',
    matchedAt: '2026-12-26T08:00:00Z',
    read: false,
    ...overrides,
  };
}

function makeBookmark(overrides: Partial<Bookmark> = {}): Bookmark {
  return {
    id: 'bm-1',
    ownerUid: 'user-1',
    label: 'Camps Bay Parcel',
    type: 'feature',
    projectId: null,
    sourceRefs: [],
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

describe('TriPanelDashboard — live KPIs, attention queue, and onboarding', () => {
  let env: DomEnv | null = null;
  let unmountRoot: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (unmountRoot) {
      await unmountRoot();
      unmountRoot = null;
    }
    if (env) {
      env.cleanup();
      env = null;
    }
  });

  it('computes live KPI metrics from projects, tasks, and watchlists', () => {
    const kpis = computeDashboardKpis({
      projects: [
        makeProject({ id: 'p1', sourceRefs: ['src-1'] }),
        makeProject({ id: 'p2', sourceRefs: [] }),
        makeProject({ id: 'p3', status: 'archived', sourceRefs: ['src-2'] }),
      ],
      tasks: [
        makeTask({ id: 't1', status: 'todo', priority: 'high' }),
        makeTask({ id: 't2', status: 'in_progress', priority: 'medium' }),
        makeTask({ id: 't3', status: 'done', priority: 'high' }),
      ],
      watchlists: [makeWatchlist()],
      matchLogs: [
        makeMatchLog({ id: 'm1', read: false }),
        makeMatchLog({ id: 'm2', read: true }),
      ],
    });

    const byId = Object.fromEntries(kpis.map((k) => [k.id, k]));
    assert.equal(byId['active-workspaces'].value, '2');
    assert.equal(byId['evidence-coverage'].value, '67%');
    assert.equal(byId['open-tasks'].value, '2');
    assert.equal(byId['unread-alerts'].value, '1');
  });

  it('builds live attention queue from unread match logs, high-priority open tasks, and unsourced projects', () => {
    const queue = buildAttentionQueue({
      projects: [
        makeProject({ id: 'p1', title: 'Sourced Project', sourceRefs: ['src-1'] }),
        makeProject({ id: 'p2', title: 'Unsourced Project', sourceRefs: [] }),
      ],
      tasks: [
        makeTask({ id: 't1', title: 'Urgent Heritage Check', status: 'todo', priority: 'high' }),
        makeTask({ id: 't2', title: 'Done Task', status: 'done', priority: 'high' }),
        makeTask({ id: 't3', title: 'Low Priority Task', status: 'todo', priority: 'low' }),
      ],
      watchlists: [makeWatchlist({ id: 'wl-1', name: 'Atlantic GR4' })],
      matchLogs: [
        makeMatchLog({ id: 'm1', erfNumber: '2048', allotmentArea: 'Green Point', read: false }),
        makeMatchLog({ id: 'm2', erfNumber: '9999', read: true }),
      ],
    });

    assert.equal(queue.length, 3);
    assert.equal(queue[0].actionPath, '/app/map?erf=2048');
    assert.ok(queue[0].title.includes('Erf 2048'));
    assert.equal(queue[1].title, 'Urgent Heritage Check');
    assert.equal(queue[1].actionPath, '/app/tasks');
    assert.equal(queue[2].title, 'Unsourced Project');
    assert.equal(queue[2].actionPath, '/app/projects/p2');
  });

  it('renders live KPIs and deep-links unread watchlist matches with zero SEED DATA or DEMO labels', async () => {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const MapProbe = () => {
      const location = useLocation();
      return <div data-testid="map-route">{location.pathname + location.search}</div>;
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/dashboard']}>
          <Routes>
            <Route
              path="/app/dashboard"
              element={
                <TriPanelDashboard
                  projects={[makeProject({ id: 'p1', title: 'Camps Bay Study', sourceRefs: ['coct-1'] })]}
                  tasks={[makeTask({ id: 't1', title: 'Review SG diagram', status: 'todo', priority: 'high' })]}
                  watchlists={[makeWatchlist()]}
                  matchLogs={[makeMatchLog({ id: 'm1', erfNumber: '1542', allotmentArea: 'Sea Point', read: false })]}
                />
              }
            />
            <Route path="/app/map" element={<MapProbe />} />
          </Routes>
        </MemoryRouter>,
      );
    });

    const text = env.container.textContent ?? '';
    assert.equal(text.includes('SEED DATA'), false, 'must not render SEED DATA badge');
    assert.equal(text.includes('DEMO'), false, 'must not render DEMO label');
    assert.ok(text.includes('Active Workspaces'));
    assert.ok(text.includes('Evidence Coverage'));
    assert.ok(text.includes('100%'));
    assert.ok(text.includes('Open Tasks'));
    assert.ok(text.includes('Unread Watchlist Alerts'));
    assert.ok(text.includes('Erf 1542, Sea Point'));

    const inspectBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Inspect on Map'),
    );
    assert.ok(inspectBtn, 'expected Inspect on Map button for unread watchlist match');

    await act(async () => {
      inspectBtn.click();
    });

    assert.equal(
      env.container.querySelector('[data-testid="map-route"]')?.textContent,
      '/app/map?erf=1542',
    );
  });

  it('renders all-caught-up state, 3-step live-checked onboarding checklist, and all 3 starter templates when zero projects exist', async () => {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const launchedTemplates: string[] = [];

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/dashboard']}>
          <TriPanelDashboard
            projects={[]}
            tasks={[]}
            watchlists={[makeWatchlist()]}
            matchLogs={[]}
            bookmarks={[makeBookmark()]}
            onCreateFromTemplate={(title) => {
              launchedTemplates.push(title);
            }}
          />
        </MemoryRouter>,
      );
    });

    const text = env.container.textContent ?? '';
    assert.ok(text.includes('All caught up'), 'expected all-caught-up state in Panel 2');
    assert.ok(text.includes('2/3 complete'), 'expected 2 of 3 onboarding steps checked (bookmarks + watchlists)');
    assert.ok(text.includes('Create or launch a starter project'));
    assert.ok(text.includes('Save a map bookmark'));
    assert.ok(text.includes('Create a parcel watchlist'));

    const mapLink = Array.from(env.container.querySelectorAll('a')).find(
      (a) => a.getAttribute('href') === '/app/map',
    );
    assert.ok(mapLink, 'expected direct link to /app/map in onboarding empty state');

    for (const template of STARTER_PROJECT_TEMPLATES) {
      assert.ok(text.includes(template.title), `expected starter template ${template.title}`);
    }

    const firstTemplateBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes(STARTER_PROJECT_TEMPLATES[0].title),
    );
    assert.ok(firstTemplateBtn);

    await act(async () => {
      firstTemplateBtn.click();
    });

    assert.deepEqual(launchedTemplates, [STARTER_PROJECT_TEMPLATES[0].title]);
  });

  it('handles partial hook errors gracefully without blocking the projects grid', async () => {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/dashboard']}>
          <TriPanelDashboard
            projects={[makeProject({ id: 'p1', title: 'Woodstock Rezoning' })]}
            tasksError="Tasks permission denied"
            watchlistsError="Watchlists offline"
          />
        </MemoryRouter>,
      );
    });

    const text = env.container.textContent ?? '';
    assert.ok(text.includes('Woodstock Rezoning'), 'projects grid must still render on partial hook error');
    assert.ok(text.includes('Tasks unavailable'));
    assert.ok(text.includes('Alerts unavailable'));
  });
});
