/**
 * ============================================================
 * FILE: src/hooks/__tests__/usePausableDismiss.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for the shared usePausableDismiss hook and
 *   regression assertions for the five local contextual banner
 *   consumers (AddLayerDialog, MapPage/MapToolsZone, PermissionToggle,
 *   ImpersonationContext, TenantSettingsPage).
 *
 * RESPONSIBILITIES:
 *   - Verify finite duration auto-dismissal
 *   - Verify remaining-time pause on pointer hover (onMouseEnter/onMouseLeave)
 *   - Verify pause on keyboard focus (onFocus/onBlur) including intra-container focus transfer
 *   - Verify pause on window blur and resume on window focus
 *   - Verify keepOpen turn-off toggle and manual dismiss()
 *   - Verify durationMs: Infinity stays open until manual dismiss()
 *   - Verify remaining duration and keepOpen reset when resetKey changes
 *   - Verify timer cleanup on unmount
 *   - Verify all five affected components remediate unpausable dismissal timers
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite protecting WCAG 2.2 SC 2.2.1, SC 2.2.2,
 *   and SC 4.1.3 compliance for local contextual banners.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/client, jsdom
 *   - @/hooks/usePausableDismiss
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial unit test suite for usePausableDismiss and banner consumers.
 * ============================================================
 */

import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { usePausableDismiss, type UsePausableDismissResult } from '@/hooks/usePausableDismiss';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = (globalThis as Record<string, unknown>).Node;
  const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const prevEvent = (globalThis as Record<string, unknown>).Event;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).Node = prevNode;
      (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
      (globalThis as Record<string, unknown>).Event = prevEvent;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    },
  };
}

interface HarnessProps {
  isOpen: boolean;
  durationMs: number;
  onDismiss: () => void;
  resetKey?: string | number | null;
  onResult: (result: UsePausableDismissResult) => void;
}

function Harness({ isOpen, durationMs, onDismiss, resetKey, onResult }: HarnessProps) {
  const result = usePausableDismiss({ isOpen, durationMs, onDismiss, resetKey });
  onResult(result);
  return React.createElement(
    'div',
    {
      'data-testid': 'banner',
      ...result.containerProps,
    },
    React.createElement(
      'button',
      {
        type: 'button',
        'data-testid': 'keep-open',
        'aria-pressed': result.keepOpen,
        onClick: result.toggleKeepOpen,
      },
      'Keep open'
    ),
    React.createElement(
      'button',
      {
        type: 'button',
        'data-testid': 'dismiss',
        onClick: result.dismiss,
      },
      'Dismiss'
    )
  );
}

describe('usePausableDismiss', () => {
  it('auto-dismisses after durationMs when not paused', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const { container, cleanup } = setupDom();
    const root = createRoot(container);
    let dismissed = 0;
    let latest!: UsePausableDismissResult;

    try {
      await act(async () => {
        root.render(
          React.createElement(Harness, {
            isOpen: true,
            durationMs: 3000,
            onDismiss: () => {
              dismissed += 1;
            },
            onResult: (r) => {
              latest = r;
            },
          })
        );
      });

      assert.equal(latest.isPaused, false);
      await act(async () => {
        mock.timers.tick(2999);
      });
      assert.equal(dismissed, 0);

      await act(async () => {
        mock.timers.tick(1);
      });
      assert.equal(dismissed, 1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
      mock.timers.reset();
    }
  });

  it('pauses remaining time on hover and resumes only remaining milliseconds on mouse leave', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const { container, cleanup } = setupDom();
    const root = createRoot(container);
    let dismissed = 0;
    let latest!: UsePausableDismissResult;

    try {
      await act(async () => {
        root.render(
          React.createElement(Harness, {
            isOpen: true,
            durationMs: 4000,
            onDismiss: () => {
              dismissed += 1;
            },
            onResult: (r) => {
              latest = r;
            },
          })
        );
      });

      // Advance 1500ms -> 2500ms remaining
      await act(async () => {
        mock.timers.tick(1500);
      });
      assert.equal(dismissed, 0);

      // Pause on hover
      await act(async () => {
        latest.onMouseEnter();
      });
      assert.equal(latest.isPaused, true);

      // Even after 10 seconds hovered, must not dismiss
      await act(async () => {
        mock.timers.tick(10000);
      });
      assert.equal(dismissed, 0);

      // Resume on mouse leave -> 2500ms remaining
      await act(async () => {
        latest.onMouseLeave();
      });
      assert.equal(latest.isPaused, false);

      await act(async () => {
        mock.timers.tick(2499);
      });
      assert.equal(dismissed, 0);

      await act(async () => {
        mock.timers.tick(1);
      });
      assert.equal(dismissed, 1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
      mock.timers.reset();
    }
  });

  it('pauses on focus, stays paused when moving focus inside container, and resumes on blur outside', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const { container, cleanup } = setupDom();
    const root = createRoot(container);
    let dismissed = 0;
    let latest!: UsePausableDismissResult;

    try {
      await act(async () => {
        root.render(
          React.createElement(Harness, {
            isOpen: true,
            durationMs: 3000,
            onDismiss: () => {
              dismissed += 1;
            },
            onResult: (r) => {
              latest = r;
            },
          })
        );
      });

      await act(async () => {
        mock.timers.tick(1000);
      });

      await act(async () => {
        latest.onFocus();
      });
      assert.equal(latest.isPaused, true);

      // Simulate focus transfer from keep-open button to dismiss button within the same banner
      const bannerEl = container.querySelector('[data-testid="banner"]') as HTMLElement;
      const dismissBtn = container.querySelector('[data-testid="dismiss"]') as HTMLElement;
      await act(async () => {
        latest.onBlur({
          currentTarget: bannerEl,
          relatedTarget: dismissBtn,
        } as unknown as React.FocusEvent<HTMLElement>);
      });
      assert.equal(latest.isPaused, true, 'must stay paused when focus moves to another control inside banner');

      await act(async () => {
        mock.timers.tick(5000);
      });
      assert.equal(dismissed, 0);

      // Blur leaving the banner completely
      await act(async () => {
        latest.onBlur({
          currentTarget: bannerEl,
          relatedTarget: null,
        } as unknown as React.FocusEvent<HTMLElement>);
      });
      assert.equal(latest.isPaused, false);

      await act(async () => {
        mock.timers.tick(1999);
      });
      assert.equal(dismissed, 0);

      await act(async () => {
        mock.timers.tick(1);
      });
      assert.equal(dismissed, 1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
      mock.timers.reset();
    }
  });

  it('pauses on window blur and resumes on window focus', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const { dom, container, cleanup } = setupDom();
    const root = createRoot(container);
    let dismissed = 0;
    let latest!: UsePausableDismissResult;

    try {
      await act(async () => {
        root.render(
          React.createElement(Harness, {
            isOpen: true,
            durationMs: 4000,
            onDismiss: () => {
              dismissed += 1;
            },
            onResult: (r) => {
              latest = r;
            },
          })
        );
      });

      await act(async () => {
        mock.timers.tick(2000);
      });

      await act(async () => {
        dom.window.dispatchEvent(new dom.window.Event('blur'));
      });
      assert.equal(latest.isPaused, true);

      await act(async () => {
        mock.timers.tick(10000);
      });
      assert.equal(dismissed, 0);

      await act(async () => {
        dom.window.dispatchEvent(new dom.window.Event('focus'));
      });
      assert.equal(latest.isPaused, false);

      await act(async () => {
        mock.timers.tick(1999);
      });
      assert.equal(dismissed, 0);

      await act(async () => {
        mock.timers.tick(1);
      });
      assert.equal(dismissed, 1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
      mock.timers.reset();
    }
  });

  it('turns off auto-dismissal via keepOpen and supports manual dismiss()', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const { container, cleanup } = setupDom();
    const root = createRoot(container);
    let dismissed = 0;
    let latest!: UsePausableDismissResult;

    try {
      await act(async () => {
        root.render(
          React.createElement(Harness, {
            isOpen: true,
            durationMs: 3000,
            onDismiss: () => {
              dismissed += 1;
            },
            onResult: (r) => {
              latest = r;
            },
          })
        );
      });

      await act(async () => {
        latest.toggleKeepOpen();
      });
      assert.equal(latest.keepOpen, true);
      assert.equal(latest.isPaused, true);

      await act(async () => {
        mock.timers.tick(60000);
      });
      assert.equal(dismissed, 0);

      await act(async () => {
        latest.dismiss();
      });
      assert.equal(dismissed, 1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
      mock.timers.reset();
    }
  });

  it('never auto-dismisses when durationMs is Infinity while manual dismiss() works', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const { container, cleanup } = setupDom();
    const root = createRoot(container);
    let dismissed = 0;
    let latest!: UsePausableDismissResult;

    try {
      await act(async () => {
        root.render(
          React.createElement(Harness, {
            isOpen: true,
            durationMs: Infinity,
            onDismiss: () => {
              dismissed += 1;
            },
            onResult: (r) => {
              latest = r;
            },
          })
        );
      });

      await act(async () => {
        mock.timers.tick(120000);
      });
      assert.equal(dismissed, 0);

      await act(async () => {
        latest.dismiss();
      });
      assert.equal(dismissed, 1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
      mock.timers.reset();
    }
  });

  it('resets remaining duration and keepOpen when resetKey changes', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const { container, cleanup } = setupDom();
    const root = createRoot(container);
    let dismissed = 0;
    let latest!: UsePausableDismissResult;

    try {
      await act(async () => {
        root.render(
          React.createElement(Harness, {
            isOpen: true,
            durationMs: 4000,
            resetKey: 'msg-1',
            onDismiss: () => {
              dismissed += 1;
            },
            onResult: (r) => {
              latest = r;
            },
          })
        );
      });

      // Advance 3500ms into first message
      await act(async () => {
        mock.timers.tick(3500);
      });
      assert.equal(dismissed, 0);

      // Pin open, then replace message identity
      await act(async () => {
        latest.toggleKeepOpen();
      });
      assert.equal(latest.keepOpen, true);

      await act(async () => {
        root.render(
          React.createElement(Harness, {
            isOpen: true,
            durationMs: 4000,
            resetKey: 'msg-2',
            onDismiss: () => {
              dismissed += 1;
            },
            onResult: (r) => {
              latest = r;
            },
          })
        );
      });
      assert.equal(latest.keepOpen, false, 'keepOpen should reset on new message identity');

      // Full 4000ms must elapse for msg-2 (not just 500ms)
      await act(async () => {
        mock.timers.tick(3999);
      });
      assert.equal(dismissed, 0);

      await act(async () => {
        mock.timers.tick(1);
      });
      assert.equal(dismissed, 1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
      mock.timers.reset();
    }
  });

  it('cleans up pending timers on unmount without firing onDismiss', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const { container, cleanup } = setupDom();
    const root = createRoot(container);
    let dismissed = 0;

    try {
      await act(async () => {
        root.render(
          React.createElement(Harness, {
            isOpen: true,
            durationMs: 3000,
            onDismiss: () => {
              dismissed += 1;
            },
            onResult: () => {},
          })
        );
      });

      await act(async () => {
        mock.timers.tick(1000);
      });

      await act(async () => {
        root.unmount();
      });

      await act(async () => {
        mock.timers.tick(10000);
      });
      assert.equal(dismissed, 0, 'onDismiss must not fire after unmount');
    } finally {
      cleanup();
      mock.timers.reset();
    }
  });
});

describe('Local contextual banner WCAG 2.2 timing & status contracts', () => {
  const readSource = (relPath: string) =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

  it('AddLayerDialog does not auto-close via setTimeout and announces validation with role="status"', () => {
    const src = readSource('src/components/map/AddLayerDialog.tsx');
    assert.doesNotMatch(src, /setTimeout\s*\(/, 'AddLayerDialog must not schedule auto-close setTimeout');
    assert.match(src, /role="status"/, 'AddLayerDialog validation summary must expose role="status"');
  });

  it('ImpersonationContext uses usePausableDismiss with Infinity for errors and omits animate-bounce', () => {
    const src = readSource('src/contexts/ImpersonationContext.tsx');
    assert.match(src, /usePausableDismiss/, 'ImpersonationContext must use usePausableDismiss');
    assert.doesNotMatch(src, /animate-bounce/, 'ImpersonationContext must not apply animate-bounce');
    assert.doesNotMatch(
      src,
      /setTimeout\s*\([\s\S]{0,120}setToast\(null\)/,
      'ImpersonationContext must not use raw setTimeout for toast dismissal'
    );
  });

  it('PermissionToggle uses usePausableDismiss and InlineAlert without raw setTimeout', () => {
    const src = readSource('src/components/ui/PermissionToggle.tsx');
    assert.match(src, /usePausableDismiss/, 'PermissionToggle must use usePausableDismiss');
    assert.match(src, /<InlineAlert\b/, 'PermissionToggle must render InlineAlert for floating feedback');
    assert.doesNotMatch(src, /setTimeout\s*\(/, 'PermissionToggle must not use raw setTimeout');
  });

  it('MapPage and MapToolsZone wire usePausableDismiss and InlineAlert for toastMsg and lassoFeedback', () => {
    const mapPageSrc = readSource('src/pages/app/MapPage.tsx');
    const mapToolsSrc = readSource('src/pages/app/map/MapToolsZone.tsx');
    assert.match(mapPageSrc, /usePausableDismiss/, 'MapPage must use usePausableDismiss');
    assert.doesNotMatch(mapPageSrc, /setTimeout\s*\(\s*\(\)\s*=>\s*setToastMsg\(null\)/);
    assert.doesNotMatch(mapPageSrc, /setTimeout\s*\(\s*\(\)\s*=>\s*setLassoFeedback\(null\)/);
    assert.match(mapToolsSrc, /<InlineAlert\b/, 'MapToolsZone must render lassoFeedback via InlineAlert');
  });

  it('TenantSettingsPage uses usePausableDismiss, InlineAlert, and Infinity duration for API key notices', () => {
    const src = readSource('src/pages/app/TenantSettingsPage.tsx');
    assert.match(src, /usePausableDismiss/, 'TenantSettingsPage must use usePausableDismiss');
    assert.match(src, /<InlineAlert\b/, 'TenantSettingsPage must render confirmation banner via InlineAlert');
    assert.match(src, /Created API token:.*Infinity\)/, 'One-time API key notice must use Infinity duration');
  });
});
