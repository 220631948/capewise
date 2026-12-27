/**
 * ============================================================
 * FILE: src/components/dashboard/__tests__/DashboardTelemetryOnboarding.unit.test.tsx
 * PURPOSE:
 *   JSDOM React render tests verifying:
 *     - /app/dashboard renders zero SEED DATA / DEMO banners, live KPIs,
 *       live attention items linking to /app/map?erf={erf}, persisted
 *       onboarding checklist with dismissal, and Cape Town starter templates
 *     - Clicking a starter template creates the project and records
 *       onboarding completion
 *     - /app/tenant-dashboard renders exact organization-wide counts (>50
 *       projects) with zero DEMO badges
 *
 * RESPONSIBILITIES:
 *   - Render DashboardPage with injected telemetry, onboarding, and projects hooks
 *   - Render TenantDashboard with injected telemetry hook (>50 projects)
 *   - Assert DOM output, click handlers, and navigation targets
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for DashboardPage, TriPanelDashboard, and TenantDashboard.
 *
 * KEY ELEMENTS:
 *   - DashboardPage, TenantDashboard, STARTER_PROJECT_TEMPLATES
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/DashboardPage, @/pages/app/TenantDashboard
 *   - @/data/starterProjectTemplates, @/types/tenantTelemetry
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to verify backend telemetry and onboarding UI criteria.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router';
import type { User } from 'firebase/auth';
import { AuthContext } from '@/contexts/AuthContext';
import { ImpersonationProvider } from '@/contexts/ImpersonationContext';
import { DashboardPage } from '@/pages/app/DashboardPage';
import { TenantDashboard } from '@/pages/app/TenantDashboard';
import { STARTER_PROJECT_TEMPLATES } from '@/data/starterProjectTemplates';
import {
  createEmptyOnboardingState,
  type OnboardingState,
  type TenantTelemetrySummary,
} from '@/types/tenantTelemetry';

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(url = 'http://localhost/app/dashboard'): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url });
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
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

const SAMPLE_TELEMETRY: TenantTelemetrySummary = {
  tenantId: 'tenant-enterprise',
  totals: {
    userProfiles: 18,
    savedProjects: 124,
    drawings: 312,
    bookmarks: 89,
    tasks: 64,
    openTasks: 15,
  },
  kpis: {
    evidenceCoveragePct: 87.5,
    verifiedProjectsCount: 42,
    sampledProjectsCount: 48,
    activeTasksCount: 15,
    drawingsCount: 312,
    bookmarksCount: 89,
  },
  attentionItems: [
    {
      id: 'task-1',
      title: 'Erf 4412 Sea Point Bulk Check',
      type: 'Open Task',
      urgency: 'HIGH',
      description: 'Verify GR4 floor factor before dossier export.',
      taskId: 'task-1',
      projectId: null,
      erf: '4412',
    },
  ],
  updatedAt: '2026-12-26T12:00:00.000Z',
  source: 'live',
};

describe('DashboardPage & TenantDashboard — backend telemetry and onboarding', () => {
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

  it('renders live telemetry KPIs, erf attention link, onboarding checklist, and zero SEED DATA banners on /app/dashboard', async () => {
    env = setupDom('http://localhost/app/dashboard');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let dismissed = false;
    const initialOnboarding: OnboardingState = {
      ...createEmptyOnboardingState('u-1', 'tenant-enterprise'),
      steps: {
        project_created: { completed: false, completedAt: null },
        parcel_inspected: { completed: true, completedAt: '2026-12-26T11:00:00.000Z' },
        bookmark_or_watchlist_saved: { completed: false, completedAt: null },
      },
    };

    const MapLocationProbe = () => {
      const loc = useLocation();
      return <div data-testid="map-probe">{`${loc.pathname}${loc.search}`}</div>;
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/dashboard']}>
          <Routes>
            <Route
              path="/app/dashboard"
              element={
                <DashboardPage
                  projectsHook={() => ({
                    projects: [],
                    isLoading: false,
                    error: null,
                    fetchProjects: async () => {},
                    createProject: async () => '00000000-0000-0000-0000-000000000001',
                    updateProject: async () => {},
                    deleteProject: async () => {},
                    linkSavedMap: async () => {},
                    unlinkSavedMap: async () => {},
                    linkProjectParcel: async (_projectId, parcel) => ({
                      ...parcel,
                      linkedAt: parcel.linkedAt ?? '2026-12-26T00:00:00.000Z',
                    }),
                    unlinkProjectParcel: async () => {},
                  })}
                  telemetryHook={() => ({
                    telemetry: SAMPLE_TELEMETRY,
                    isLoading: false,
                    error: null,
                    refresh: async () => SAMPLE_TELEMETRY,
                  })}
                  onboardingHook={() => ({
                    onboarding: initialOnboarding,
                    isLoading: false,
                    error: null,
                    completeStep: async () => initialOnboarding,
                    dismissOnboarding: async () => {
                      dismissed = true;
                      return { ...initialOnboarding, dismissedAt: '2026-12-26T12:10:00.000Z' };
                    },
                    refresh: async () => initialOnboarding,
                  })}
                />
              }
            />
            <Route path="/app/map" element={<MapLocationProbe />} />
          </Routes>
        </MemoryRouter>,
      );
    });

    const text = env.container.textContent ?? '';
    assert.equal(text.includes('SEED DATA'), false, 'dashboard must not render SEED DATA banners');
    assert.equal(text.includes('DEMO'), false, 'dashboard must not render DEMO banners');
    assert.ok(text.includes('87.5%'), 'dashboard must display live evidence coverage KPI');
    assert.ok(text.includes('124'), 'dashboard must display exact tenant project count (>50)');
    assert.ok(text.includes('1 of 3 complete'), 'onboarding checklist must show persisted progress');

    // Dismiss button triggers persisted dismissal handler
    const dismissBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Dismiss checklist'),
    );
    assert.ok(dismissBtn, 'expected Dismiss checklist button');
    await act(async () => {
      dismissBtn.click();
    });
    assert.equal(dismissed, true);

    // Attention item links directly to /app/map?erf=4412
    const inspectBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Inspect on Map'),
    );
    assert.ok(inspectBtn, 'expected Inspect on Map button on attention item');
    await act(async () => {
      inspectBtn.click();
    });
    assert.equal(env.container.querySelector('[data-testid="map-probe"]')?.textContent, '/app/map?erf=4412');
  });

  it('launches Cape Town starter template from /app/dashboard empty state and records onboarding step', async () => {
    env = setupDom('http://localhost/app/dashboard');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const createdTitles: string[] = [];
    const recordedSteps: Array<{ step: string; starterTemplate?: string }> = [];

    const ProjectDetailProbe = () => {
      const { id } = useParams();
      return <div data-testid="project-detail">{`Opened ${id}`}</div>;
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/dashboard']}>
          <Routes>
            <Route
              path="/app/dashboard"
              element={
                <DashboardPage
                  projectsHook={() => ({
                    projects: [],
                    isLoading: false,
                    error: null,
                    fetchProjects: async () => {},
                    createProject: async (title: string) => {
                      createdTitles.push(title);
                      return '00000000-0000-0000-0000-000000000002';
                    },
                    updateProject: async () => {},
                    deleteProject: async () => {},
                    linkSavedMap: async () => {},
                    unlinkSavedMap: async () => {},
                    linkProjectParcel: async (_projectId, parcel) => ({
                      ...parcel,
                      linkedAt: parcel.linkedAt ?? '2026-12-26T00:00:00.000Z',
                    }),
                    unlinkProjectParcel: async () => {},
                  })}
                  telemetryHook={() => ({
                    telemetry: { ...SAMPLE_TELEMETRY, totals: { ...SAMPLE_TELEMETRY.totals, savedProjects: 0 } },
                    isLoading: false,
                    error: null,
                    refresh: async () => SAMPLE_TELEMETRY,
                  })}
                  onboardingHook={() => ({
                    onboarding: createEmptyOnboardingState('u-1', 'tenant-enterprise'),
                    isLoading: false,
                    error: null,
                    completeStep: async (step, opts) => {
                      recordedSteps.push({ step, starterTemplate: opts?.starterTemplate });
                      return createEmptyOnboardingState('u-1', 'tenant-enterprise');
                    },
                    dismissOnboarding: async () => null,
                    refresh: async () => null,
                  })}
                />
              }
            />
            <Route path="/app/projects/:id" element={<ProjectDetailProbe />} />
          </Routes>
        </MemoryRouter>,
      );
    });

    const firstTemplate = STARTER_PROJECT_TEMPLATES[0];
    const templateBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes(firstTemplate.title),
    );
    assert.ok(templateBtn, 'expected Cape Town starter template button in dashboard empty state');

    await act(async () => {
      templateBtn.click();
    });

    assert.deepEqual(createdTitles, [firstTemplate.title]);
    assert.deepEqual(recordedSteps, [
      { step: 'project_created', starterTemplate: firstTemplate.title },
    ]);
    assert.equal(
      env.container.querySelector('[data-testid="project-detail"]')?.textContent,
      'Opened 00000000-0000-0000-0000-000000000002',
    );
  });

  it('renders exact organization totals (>50 projects) with zero DEMO badges on /app/tenant-dashboard', async () => {
    env = setupDom('http://localhost/app/tenant-dashboard');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const authValue = {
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

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/tenant-dashboard']}>
          <AuthContext.Provider value={authValue}>
            <ImpersonationProvider>
              <TenantDashboard
                telemetryHook={() => ({
                  telemetry: SAMPLE_TELEMETRY,
                  isLoading: false,
                  error: null,
                  refresh: async () => SAMPLE_TELEMETRY,
                })}
              />
            </ImpersonationProvider>
          </AuthContext.Provider>
        </MemoryRouter>,
      );
    });

    const text = env.container.textContent ?? '';
    assert.equal(text.includes('DEMO'), false, 'TenantDashboard must render zero DEMO badges');
    assert.ok(text.includes('18'), 'TenantDashboard must display exact member count');
    assert.ok(text.includes('124'), 'TenantDashboard must display exact project count (>50)');
    assert.ok(text.includes('312'), 'TenantDashboard must display exact drawings count');
    assert.ok(text.includes('15'), 'TenantDashboard must display exact open tasks count');
  });
});
