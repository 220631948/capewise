/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ImpersonationLogsPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying ImpersonationLogsPage renders paired start/stop
 *   forensic audit entries with admin email, target email, mode,
 *   justification, IP address, duration, and zero placeholder fallbacks.
 *
 * RESPONSIBILITIES:
 *   - Verify formatImpersonationDuration formatting
 *   - Verify paired impersonation_start and impersonation_stop rows render
 *     complete metadata without 'GCP Admin Claim' or 'Client Analyst' placeholders
 *
 * ARCHITECTURE ROLE:
 *   Frontend unit test suite for the super-admin impersonation audit log viewer.
 *
 * KEY ELEMENTS:
 *   - ImpersonationLogsPage, formatImpersonationDuration, ImpersonationLogItem
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/pages/app/ImpersonationLogsPage
 *
 * DATA FLOW:
 *   Input: injected logsLoader returning paired start/stop records
 *   Output: DOM assertions on rendered table rows and metadata columns
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for forensic impersonation audit log viewer verification.
 *
 * AI AGENT NOTES:
 *   - Uses JSDOM + injected logsLoader to avoid unmocked Firestore calls.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  ImpersonationLogsPage,
  formatImpersonationDuration,
  type ImpersonationLogItem,
} from '@/pages/app/ImpersonationLogsPage';
import { AuthContext } from '@/contexts/AuthContext';

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/impersonation-logs',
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

describe('ImpersonationLogsPage — forensic audit trail viewer', () => {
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

  it('formatImpersonationDuration formats seconds, minutes+seconds, and null', () => {
    assert.equal(formatImpersonationDuration(45_000), '45s');
    assert.equal(formatImpersonationDuration(125_000), '2m 5s');
    assert.equal(formatImpersonationDuration(120_000), '2m');
    assert.equal(formatImpersonationDuration(null), '—');
  });

  it('renders paired start/stop entries with real emails, justification, IP, and duration (zero placeholders)', async () => {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const sampleLogs: ImpersonationLogItem[] = [
      {
        id: 'log-start-1',
        eventType: 'impersonation_start',
        adminUid: 'admin-uid-1',
        targetUid: 'target-uid-1',
        sessionId: 'sess-abc-123',
        justification: 'Support ticket #CW-404: inspect zoning overlay',
        ip: '196.25.1.10',
        timestamp: '2026-12-28T10:00:00.000Z',
        extra: {
          adminEmail: 'amina@capewise.co.za',
          targetEmail: 'thabo@clientorg.co.za',
          mode: 'read-only',
        },
      },
      {
        id: 'log-stop-1',
        eventType: 'impersonation_stop',
        adminUid: 'admin-uid-1',
        targetUid: 'target-uid-1',
        sessionId: 'sess-abc-123',
        justification: 'Support ticket #CW-404: inspect zoning overlay',
        ip: '196.25.1.10',
        durationMs: 185_000,
        timestamp: '2026-12-28T10:03:05.000Z',
        extra: {
          adminEmail: 'amina@capewise.co.za',
          targetEmail: 'thabo@clientorg.co.za',
          mode: 'read-only',
        },
      },
    ];

    const authValue = {
      user: { uid: 'super-1', email: 'amina@capewise.co.za' },
      isAuthReady: true,
      isSuperAdmin: () => true,
    } as unknown as React.ContextType<typeof AuthContext>;

    await act(async () => {
      root.render(
        <AuthContext.Provider value={authValue}>
          <ImpersonationLogsPage logsLoader={async () => sampleLogs} />
        </AuthContext.Provider>
      );
    });
    // Allow state update from async logsLoader to flush
    await act(async () => {
      await Promise.resolve();
    });

    const text = env.container.textContent || '';
    assert.match(text, /amina@capewise\.co\.za/);
    assert.match(text, /thabo@clientorg\.co\.za/);
    assert.match(text, /Support ticket #CW-404: inspect zoning overlay/);
    assert.match(text, /196\.25\.1\.10/);
    assert.match(text, /3m 5s/);
    assert.match(text, /START/);
    assert.match(text, /STOP/);
    assert.doesNotMatch(text, /GCP Admin Claim/);
    assert.doesNotMatch(text, /Client Analyst/);
  });
});
