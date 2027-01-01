/**
 * ============================================================
 * FILE: src/pages/app/__tests__/StarterTemplates.unit.test.tsx
 * PURPOSE:
 *   Unit tests for one-click starter templates in ProjectsPage and
 *   WatchlistsPage empty states.
 *
 * RESPONSIBILITIES:
 *   - Verify ProjectsPage renders starter template buttons when empty and searchQuery is empty
 *   - Verify ProjectsPage hides starter templates when searchQuery is non-empty
 *   - Verify clicking a ProjectsPage starter template calls createProject and navigates
 *   - Verify WatchlistsPage renders starter template buttons when empty
 *   - Verify clicking a WatchlistsPage starter template prefills the form and opens it
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for ProjectsPage and WatchlistsPage onboarding empty states.
 *
 * KEY ELEMENTS:
 *   - ProjectsPage, STARTER_PROJECT_TEMPLATES
 *   - WatchlistsPage, STARTER_WATCHLIST_TEMPLATES
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/ProjectsPage, @/pages/app/WatchlistsPage
 *
 * DATA FLOW:
 *   Input: empty user state in AuthContext
 *   Output: DOM assertions on starter template actions and form prefill
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created for empty-state starter template coverage.
 *   - 2026-12-31: Expose and restore MutationObserver in setupDom() for Radix use-fieldset-disabled.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained without network or Firestore writes.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useParams } from 'react-router';
import type { User } from 'firebase/auth';
import { ProjectsPage, STARTER_PROJECT_TEMPLATES } from '../ProjectsPage';
import { WatchlistsPage, STARTER_WATCHLIST_TEMPLATES } from '../WatchlistsPage';
import { AuthContext } from '@/contexts/AuthContext';

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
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
    HTMLFormElement: g.HTMLFormElement,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    MutationObserver: g.MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.localStorage = prev.localStorage;
      g.HTMLElement = prev.HTMLElement;
      g.HTMLInputElement = prev.HTMLInputElement;
      g.HTMLFormElement = prev.HTMLFormElement;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.MutationObserver = prev.MutationObserver;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

function makeAuthValue() {
  return {
    user: null,
    claims: null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({} as User),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

describe('Starter templates in ProjectsPage and WatchlistsPage', () => {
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

  it('renders starter project templates when empty and invokes createProject on click', async () => {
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
      return <div data-testid="project-detail">Project {id}</div>;
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/projects']}>
          <AuthContext.Provider value={makeAuthValue()}>
            <Routes>
              <Route
                path="/app/projects"
                element={
                  <ProjectsPage
                    createProjectOverride={async (title) => {
                      createdTitles.push(title);
                      return 'proj-123';
                    }}
                  />
                }
              />
              <Route path="/app/projects/:id" element={<ProjectDetailProbe />} />
            </Routes>
          </AuthContext.Provider>
        </MemoryRouter>
      );
    });

    const firstTemplate = STARTER_PROJECT_TEMPLATES[0];
    const templateBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes(firstTemplate.title)
    );
    assert.ok(templateBtn, 'expected starter project template button in empty state');

    await act(async () => {
      templateBtn.click();
    });

    assert.deepEqual(createdTitles, [firstTemplate.title]);
    assert.ok(env.container.textContent?.includes('Project proj-123'));
  });

  it('hides starter project templates when searchQuery is non-empty', async () => {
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
        <MemoryRouter initialEntries={['/app/projects']}>
          <AuthContext.Provider value={makeAuthValue()}>
            <ProjectsPage />
          </AuthContext.Provider>
        </MemoryRouter>
      );
    });

    const filterInput = env.container.querySelector('#filter-projects-input') as HTMLInputElement;
    assert.ok(filterInput);

    const nativeSetter = Object.getOwnPropertyDescriptor(env.dom.window.HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      nativeSetter.call(filterInput, 'Nonexistent');
      filterInput.dispatchEvent(new env!.dom.window.Event('input', { bubbles: true }));
    });

    assert.equal(
      env.container.textContent?.includes(STARTER_PROJECT_TEMPLATES[0].title),
      false,
      'starter templates should hide when filtering by searchQuery'
    );
  });

  it('prefills newWatchlist and opens the create form when clicking a starter watchlist template', async () => {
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
        <MemoryRouter initialEntries={['/app/watchlists']}>
          <AuthContext.Provider value={makeAuthValue()}>
            <WatchlistsPage />
          </AuthContext.Provider>
        </MemoryRouter>
      );
    });

    const firstTemplate = STARTER_WATCHLIST_TEMPLATES[0];
    const templateBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes(firstTemplate.label)
    );
    assert.ok(templateBtn, 'expected starter watchlist template button in empty state');

    await act(async () => {
      templateBtn.click();
    });

    const nameInput = env.container.querySelector('#watchlist-name') as HTMLInputElement | null;
    const areaInput = env.container.querySelector('#watchlist-area') as HTMLInputElement | null;
    const zoningInput = env.container.querySelector('#watchlist-zoning') as HTMLInputElement | null;

    assert.ok(nameInput, 'create watchlist form should open');
    assert.equal(nameInput.value, firstTemplate.values.name);
    assert.equal(areaInput?.value, firstTemplate.values.allotmentArea);
    assert.equal(zoningInput?.value, firstTemplate.values.zoning);
  });
});
