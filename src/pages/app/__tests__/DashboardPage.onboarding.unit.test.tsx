/**
 * ============================================================
 * FILE: src/pages/app/__tests__/DashboardPage.onboarding.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying DashboardPage wires live client hooks into
 *   TriPanelDashboard, launches Cape Town starter templates in one click
 *   without opening the modal, and isolates partial hook failures.
 *
 * RESPONSIBILITIES:
 *   - Verify clicking a starter template on /app/dashboard calls createProject
 *     and navigates to /app/projects/{id} immediately
 *   - Verify live KPI values from injected useProjects, useTasks, useWatchlists,
 *     and useBookmarks render on /app/dashboard without SEED DATA or DEMO labels
 *   - Verify errors in useWatchlists or useTasks do not block the projects grid
 *
 * ARCHITECTURE ROLE:
 *   Page-level unit test suite for DashboardPage onboarding and live wiring.
 *
 * KEY ELEMENTS:
 *   - DashboardPage, STARTER_PROJECT_TEMPLATES
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/DashboardPage, @/data/starterProjectTemplates
 *
 * DATA FLOW:
 *   Input: injected mock hook functions passed to DashboardPage
 *   Output: DOM assertions and route navigation verification
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for DashboardPage live hooks and starter template onboarding.
 *
 * AI AGENT NOTES:
 *   - Keeps tests self-contained without network or Firestore writes.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useParams } from 'react-router';
import { DashboardPage } from '../DashboardPage';
import { STARTER_PROJECT_TEMPLATES } from '@/data/starterProjectTemplates';
import type { useProjects } from '@/hooks/useProjects';
import type { useTasks } from '@/hooks/useTasks';
import type { useWatchlists } from '@/hooks/useWatchlists';
import type { useBookmarks } from '@/hooks/useBookmarks';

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
    HTMLInputElement: g.HTMLInputElement,
    HTMLFormElement: g.HTMLFormElement,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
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
      g.HTMLInputElement = prev.HTMLInputElement;
      g.HTMLFormElement = prev.HTMLFormElement;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

function makeProjectsHook(overrides: Partial<ReturnType<typeof useProjects>> = {}): typeof useProjects {
  return () => ({
    projects: [],
    isLoading: false,
    error: null,
    fetchProjects: async () => {},
    createProject: async () => '00000000-0000-0000-0000-000000000001' as const,
    updateProject: async () => {},
    deleteProject: async () => {},
    linkSavedMap: async () => {},
    unlinkSavedMap: async () => {},
    linkProjectParcel: async (_projectId, parcel) => ({
      ...parcel,
      linkedAt: parcel.linkedAt ?? '2026-12-26T00:00:00.000Z',
    }),
    unlinkProjectParcel: async () => {},
    ...overrides,
  });
}

function makeTasksHook(overrides: Partial<ReturnType<typeof useTasks>> = {}): typeof useTasks {
  return () => ({
    tasks: [],
    rawTasks: [],
    isLoading: false,
    error: null,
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

function makeWatchlistsHook(
  overrides: Partial<ReturnType<typeof useWatchlists>> = {},
): typeof useWatchlists {
  return () => ({
    watchlists: [],
    matchLogs: [],
    isLoading: false,
    error: null,
    retry: () => {},
    createWatchlist: async () => 'wl-1',
    updateWatchlist: async () => {},
    deleteWatchlist: async () => {},
    markMatchLogRead: async () => {},
    ...overrides,
  });
}

function makeBookmarksHook(
  overrides: Partial<ReturnType<typeof useBookmarks>> = {},
): typeof useBookmarks {
  return () => ({
    bookmarks: [],
    isLoading: false,
    isLoadingMore: false,
    hasMore: false,
    error: null,
    fetchBookmarks: async () => {},
    loadMore: async () => {},
    createBookmark: async () => 'bm-1',
    createBookmarksBatch: async () => [],
    updateBookmark: async () => {},
    deleteBookmark: async () => {},
    ...overrides,
  });
}

describe('DashboardPage — live hooks and one-click starter template onboarding', () => {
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

  it('launches a Cape Town starter template in one click and navigates to /app/projects/{id}', async () => {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const createdTitles: string[] = [];
    const ProjectDetailProbe = () => {
      const { id } = useParams();
      return <div data-testid="project-detail">Opened project {id}</div>;
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/dashboard']}>
          <Routes>
            <Route
              path="/app/dashboard"
              element={
                <DashboardPage
                  projectsHook={makeProjectsHook({
                    projects: [],
                    createProject: async (title) => {
                      createdTitles.push(title);
                      return '00000000-0000-0000-0000-000000000042' as const;
                    },
                  })}
                  tasksHook={makeTasksHook()}
                  watchlistsHook={makeWatchlistsHook()}
                  bookmarksHook={makeBookmarksHook()}
                />
              }
            />
            <Route path="/app/projects/:id" element={<ProjectDetailProbe />} />
          </Routes>
        </MemoryRouter>,
      );
    });

    const targetTemplate = STARTER_PROJECT_TEMPLATES[1];
    const templateBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes(targetTemplate.title),
    );
    assert.ok(templateBtn, 'expected starter template button in empty DashboardPage');

    await act(async () => {
      templateBtn.click();
    });

    assert.deepEqual(createdTitles, [targetTemplate.title]);
    assert.equal(
      env.container.querySelector('[data-testid="project-detail"]')?.textContent,
      'Opened project 00000000-0000-0000-0000-000000000042',
    );
  });

  it('keeps rendering the projects grid when useWatchlists or useTasks fails', async () => {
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
          <DashboardPage
            projectsHook={makeProjectsHook({
              projects: [
                {
                  id: 'proj-live-1',
                  ownerUid: 'u1',
                  tenantId: 't1',
                  title: 'Claremont Mixed-Use Study',
                  description: 'Live workspace project',
                  privacy: 'shared',
                  status: 'active',
                  tags: [],
                  linkedSavedMapIds: [],
                  bookmarkIds: [],
                  sourceRefs: ['coct-zoning'],
                  createdAt: null,
                  updatedAt: null,
                },
              ],
            })}
            tasksHook={makeTasksHook({ error: 'Tasks service timeout' })}
            watchlistsHook={makeWatchlistsHook({ error: 'Watchlist listener error' })}
            bookmarksHook={makeBookmarksHook()}
          />
        </MemoryRouter>,
      );
    });

    const text = env.container.textContent ?? '';
    assert.ok(text.includes('Claremont Mixed-Use Study'), 'projects grid must render despite hook errors');
    assert.equal(text.includes('SEED DATA'), false);
    assert.equal(text.includes('DEMO'), false);
  });
});
