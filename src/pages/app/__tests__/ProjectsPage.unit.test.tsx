/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ProjectsPage.unit.test.tsx
 * PURPOSE:
 *   Unit test suite verifying live per-project bookmark counts and error
 *   fallback behavior on ProjectsPage cards.
 *
 * RESPONSIBILITIES:
 *   - Verify live bookmark counts grouped by projectId replace the '#' placeholder
 *   - Verify projects with zero matching bookmarks display 0 and unlinked bookmarks
 *     (projectId: null) are ignored
 *   - Verify fallback to project.bookmarkIds?.length ?? 0 when useBookmarks errors
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting ProjectsPage live bookmark count rendering
 *   and error resilience.
 *
 * KEY ELEMENTS:
 *   - jsdom + MemoryRouter harness
 *   - Mock projectsHook and bookmarksHook passed via ProjectsPageProps
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/ProjectsPage, @/hooks/useProjects, @/hooks/useBookmarks
 *
 * DATA FLOW:
 *   Input: Mocked SavedProject[] and Bookmark[] (or bookmark error state)
 *   Output: Verified bookmark counter text per project card and absence of '#'
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit test suite for live project bookmark counts and
 *     error fallback behavior.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { MemoryRouter } from 'react-router';
import { ProjectsPage } from '@/pages/app/ProjectsPage';
import type { SavedProject, useProjects } from '@/hooks/useProjects';
import type { Bookmark, useBookmarks } from '@/hooks/useBookmarks';

const SAMPLE_PROJECTS: SavedProject[] = [
  {
    id: 'proj-alpha',
    ownerUid: 'user-1',
    title: 'Atlantic Seaboard Assembly',
    description: 'Mixed-use feasibility study',
    privacy: 'private',
    status: 'active',
    tags: [],
    linkedSavedMapIds: ['map-1', 'map-2'],
    bookmarkIds: ['legacy-bm-1', 'legacy-bm-2', 'legacy-bm-3'],
    sourceRefs: ['coct-cadastre'],
    createdAt: null,
    updatedAt: null,
  },
  {
    id: 'proj-beta',
    ownerUid: 'user-1',
    title: 'Claremont Transit Node',
    description: 'Zero bookmarks project',
    privacy: 'shared',
    status: 'active',
    tags: [],
    linkedSavedMapIds: [],
    bookmarkIds: [],
    sourceRefs: [],
    createdAt: null,
    updatedAt: null,
  },
];

const SAMPLE_BOOKMARKS: Bookmark[] = [
  {
    id: 'bm-1',
    ownerUid: 'user-1',
    label: 'Erf 101',
    type: 'feature',
    projectId: 'proj-alpha',
    sourceRefs: [],
    createdAt: null,
    updatedAt: null,
  },
  {
    id: 'bm-2',
    ownerUid: 'user-1',
    label: 'Erf 102',
    type: 'map-state',
    projectId: 'proj-alpha',
    sourceRefs: [],
    createdAt: null,
    updatedAt: null,
  },
  {
    id: 'bm-unlinked',
    ownerUid: 'user-1',
    label: 'Unlinked Place',
    type: 'map-state',
    projectId: null,
    sourceRefs: [],
    createdAt: null,
    updatedAt: null,
  },
];

function makeProjectsHook(projects: SavedProject[]): typeof useProjects {
  return (() => ({
    projects,
    isLoading: false,
    error: null,
    fetchProjects: async () => {},
    createProject: async () => 'proj-new',
    updateProject: async () => {},
    deleteProject: async () => {},
    linkSavedMap: async () => {},
    unlinkSavedMap: async () => {},
    linkProjectParcel: async () => ({
      parcelId: '',
      erfNumber: '',
      suburb: '',
      source: 'live-cadastre' as const,
      linkedAt: '',
    }),
    unlinkProjectParcel: async () => {},
  })) as unknown as typeof useProjects;
}

function makeBookmarksHook(bookmarks: Bookmark[], error: string | null = null): typeof useBookmarks {
  return (() => ({
    bookmarks,
    isLoading: false,
    error,
    fetchBookmarks: async () => {},
    createBookmark: async () => '',
    createBookmarksBatch: async () => [],
    updateBookmark: async () => {},
    deleteBookmark: async () => {},
  })) as unknown as typeof useBookmarks;
}

async function withDom(fn: (doc: Document, render: (el: React.ReactElement) => Promise<void>) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/projects',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    Element: g.Element,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  let root: ReturnType<typeof createRoot> | null = null;
  const render = async (el: React.ReactElement) => {
    const container = dom.window.document.getElementById('root')!;
    root = createRoot(container);
    await act(async () => {
      root!.render(el);
    });
  };

  try {
    await fn(dom.window.document, render);
  } finally {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
    }
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.HTMLElement = prev.HTMLElement;
    g.HTMLInputElement = prev.HTMLInputElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.Event = prev.Event;
    g.MouseEvent = prev.MouseEvent;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    dom.window.close();
  }
}

describe('ProjectsPage live bookmark counts', () => {
  it('displays live per-project bookmark counts from useBookmarks and never renders #', async () => {
    await withDom(async (doc, render) => {
      await render(
        <MemoryRouter initialEntries={['/app/projects']}>
          <ProjectsPage
            projectsHook={makeProjectsHook(SAMPLE_PROJECTS)}
            bookmarksHook={makeBookmarksHook(SAMPLE_BOOKMARKS)}
          />
        </MemoryRouter>,
      );

      const alphaCard = doc.querySelector('a[href="/app/projects/proj-alpha"]');
      const betaCard = doc.querySelector('a[href="/app/projects/proj-beta"]');
      assert.ok(alphaCard, 'Should render Atlantic Seaboard Assembly card');
      assert.ok(betaCard, 'Should render Claremont Transit Node card');

      const alphaBookmarkBadge = alphaCard.querySelector('span[title="Bookmarks"]');
      const betaBookmarkBadge = betaCard.querySelector('span[title="Bookmarks"]');
      assert.equal(alphaBookmarkBadge?.textContent?.trim(), '2');
      assert.equal(betaBookmarkBadge?.textContent?.trim(), '0');

      assert.ok(!doc.body.textContent?.includes('#'), 'Project cards should never display literal # placeholder');
    });
  });

  it('falls back to project.bookmarkIds.length when useBookmarks errors', async () => {
    await withDom(async (doc, render) => {
      await render(
        <MemoryRouter initialEntries={['/app/projects']}>
          <ProjectsPage
            projectsHook={makeProjectsHook(SAMPLE_PROJECTS)}
            bookmarksHook={makeBookmarksHook([], 'Firestore unavailable')}
          />
        </MemoryRouter>,
      );

      const alphaCard = doc.querySelector('a[href="/app/projects/proj-alpha"]');
      const betaCard = doc.querySelector('a[href="/app/projects/proj-beta"]');
      assert.ok(alphaCard);
      assert.ok(betaCard);

      const alphaBookmarkBadge = alphaCard.querySelector('span[title="Bookmarks"]');
      const betaBookmarkBadge = betaCard.querySelector('span[title="Bookmarks"]');
      assert.equal(alphaBookmarkBadge?.textContent?.trim(), '3');
      assert.equal(betaBookmarkBadge?.textContent?.trim(), '0');
      assert.ok(!doc.body.textContent?.includes('#'));
    });
  });
});
