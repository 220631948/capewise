/**
 * ============================================================
 * FILE: src/test/jsdomHarness.ts
 * PURPOSE:
 *   Shared JSDOM lifecycle harness for React 19 and Radix UI unit tests
 *   running under Node's built-in test runner (`tsx --test`).
 *
 * RESPONSIBILITIES:
 *   - Mount a JSDOM window with standard DOM globals, including
 *     `globalThis.EventTarget = dom.window.EventTarget` (required for
 *     Radix UI `aria-hidden.ts` in Node 24+)
 *   - Configure `IS_REACT_ACT_ENVIRONMENT = true` and `requestAnimationFrame`
 *   - Save and restore every patched `globalThis` property descriptor
 *     idempotently in a `finally` block so DOM globals never leak across suites
 *   - Provide both imperative (`createJsdomEnv`) and callback-scoped (`withJsdom`)
 *     entry points with lazy React 19 `createRoot` mounting
 *
 * ARCHITECTURE ROLE:
 *   Test-only infrastructure consumed by unit suites under `src/**\/*.test.tsx`.
 *
 * KEY ELEMENTS:
 *   - JsdomHarnessOptions, JsdomEnv, JsdomContext
 *   - createJsdomEnv, withJsdom
 *
 * DEPENDENCIES:
 *   - jsdom
 *   - react, react-dom/client (dynamically imported post-JSDOM inside withJsdom)
 *
 * DATA FLOW:
 *   Input:  Optional URL, HTML template, root container ID, window customizer, extra globals
 *   Output: Mounted JSDOM environment + deterministic descriptor restoration on cleanup
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to centralize JSDOM global binding and prevent Node 24
 *     `ERR_INVALID_THIS` EventTarget failures and cross-suite global leaks.
 * ============================================================
 */

import type React from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';

export interface JsdomHarnessOptions {
  /** Initial JSDOM window URL (defaults to `'http://localhost/app/map'`). */
  url?: string;
  /** Initial HTML document markup. */
  html?: string;
  /** ID of the mount root element inside `html` (defaults to `'app'`). */
  rootId?: string;
  /** Optional hook invoked with `dom.window` before globals are bound. */
  setupWindow?: (win: JSDOM['window']) => void;
  /** Optional extra `globalThis` properties to patch and restore automatically. */
  extraGlobals?: Record<string, unknown>;
}

export interface JsdomEnv {
  dom: JSDOM;
  window: JSDOM['window'];
  document: Document;
  container: HTMLElement;
  cleanup: () => void;
}

export interface JsdomContext extends JsdomEnv {
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

class StubResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

class StubDOMRect {
  x = 0;
  y = 0;
  width = 0;
  height = 0;
  top = 0;
  right = 0;
  bottom = 0;
  left = 0;

  static fromRect(): StubDOMRect {
    return new StubDOMRect();
  }

  toJSON(): Record<string, number> {
    return {
      x: this.x,
      y: this.y,
      width: this.width,
      height: this.height,
      top: this.top,
      right: this.right,
      bottom: this.bottom,
      left: this.left,
    };
  }
}

/**
 * Create a JSDOM instance and bind all standard DOM globals onto `globalThis`.
 * Call `env.cleanup()` in a `finally` or `afterEach` block to restore every
 * original property descriptor and close the JSDOM window.
 */
export function createJsdomEnv(options: JsdomHarnessOptions = {}): JsdomEnv {
  const rootId = options.rootId ?? 'app';
  const html =
    options.html ?? `<!doctype html><html><body><div id="${rootId}"></div></body></html>`;
  const dom = new JSDOM(html, {
    url: options.url ?? 'http://localhost/app/map',
  });

  const raf = (cb: FrameRequestCallback): number =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number): void => {
    clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  };

  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;

  if (typeof (dom.window as unknown as Record<string, unknown>).ResizeObserver === 'undefined') {
    Object.defineProperty(dom.window, 'ResizeObserver', {
      value: StubResizeObserver,
      configurable: true,
      writable: true,
    });
  }

  if (options.setupWindow) {
    options.setupWindow(dom.window);
  }

  const pointerEventCtor =
    (dom.window as unknown as { PointerEvent?: typeof dom.window.MouseEvent }).PointerEvent ??
    dom.window.MouseEvent;
  const domRectCtor =
    (dom.window as unknown as { DOMRect?: typeof StubDOMRect }).DOMRect ?? StubDOMRect;

  const globalsToPatch: Array<[string, unknown]> = [
    ['window', dom.window],
    ['document', dom.window.document],
    ['navigator', dom.window.navigator],
    ['localStorage', dom.window.localStorage],
    ['sessionStorage', dom.window.sessionStorage],
    ['EventTarget', dom.window.EventTarget],
    ['Event', dom.window.Event],
    ['CustomEvent', dom.window.CustomEvent],
    ['MouseEvent', dom.window.MouseEvent],
    ['KeyboardEvent', dom.window.KeyboardEvent],
    ['PointerEvent', pointerEventCtor],
    ['FocusEvent', dom.window.FocusEvent],
    ['Node', dom.window.Node],
    ['NodeFilter', dom.window.NodeFilter],
    ['Element', dom.window.Element],
    ['HTMLElement', dom.window.HTMLElement],
    ['HTMLInputElement', dom.window.HTMLInputElement],
    ['HTMLFormElement', dom.window.HTMLFormElement],
    ['HTMLButtonElement', dom.window.HTMLButtonElement],
    ['SVGElement', dom.window.SVGElement],
    ['File', dom.window.File],
    ['FileReader', dom.window.FileReader],
    ['MutationObserver', dom.window.MutationObserver],
    ['getComputedStyle', dom.window.getComputedStyle.bind(dom.window)],
    ['ResizeObserver', StubResizeObserver],
    ['DOMRect', domRectCtor],
    ['requestAnimationFrame', raf],
    ['cancelAnimationFrame', caf],
    ['IS_REACT_ACT_ENVIRONMENT', true],
  ];

  if (options.extraGlobals) {
    for (const [key, val] of Object.entries(options.extraGlobals)) {
      globalsToPatch.push([key, val]);
    }
  }

  const prevDescriptors = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, val] of globalsToPatch) {
    if (!prevDescriptors.has(key)) {
      prevDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    }
    Object.defineProperty(globalThis, key, {
      value: val,
      configurable: true,
      writable: true,
    });
  }

  let cleanedUp = false;
  const cleanup = (): void => {
    if (cleanedUp) return;
    cleanedUp = true;

    for (const [key, desc] of prevDescriptors.entries()) {
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        delete (globalThis as Record<string, unknown>)[key];
      }
    }

    dom.window.close();
  };

  const container = dom.window.document.getElementById(rootId) ?? dom.window.document.body;

  return {
    dom,
    window: dom.window,
    document: dom.window.document,
    container,
    cleanup,
  };
}

/**
 * Execute an async test callback inside a freshly mounted JSDOM environment.
 * Automatically unmounts any React root and restores all `globalThis`
 * property descriptors in a `finally` block.
 */
export async function withJsdom<T>(
  fn: (ctx: JsdomContext) => Promise<T> | T,
): Promise<T>;
export async function withJsdom<T>(
  options: JsdomHarnessOptions,
  fn: (ctx: JsdomContext) => Promise<T> | T,
): Promise<T>;
export async function withJsdom<T>(
  optionsOrFn: JsdomHarnessOptions | ((ctx: JsdomContext) => Promise<T> | T),
  maybeFn?: (ctx: JsdomContext) => Promise<T> | T,
): Promise<T> {
  const options = typeof optionsOrFn === 'function' ? {} : optionsOrFn;
  const fn = typeof optionsOrFn === 'function' ? optionsOrFn : maybeFn!;

  const env = createJsdomEnv(options);
  let root: Root | null = null;
  let actFn: (typeof import('react'))['act'] | null = null;

  const ensureRoot = async (): Promise<{
    root: Root;
    act: (typeof import('react'))['act'];
  }> => {
    if (!actFn) {
      const reactMod = await import('react');
      actFn = reactMod.act;
    }
    if (!root) {
      const { createRoot } = await import('react-dom/client');
      root = createRoot(env.container);
    }
    return { root, act: actFn };
  };

  const mount = async (element: React.ReactElement): Promise<void> => {
    const active = await ensureRoot();
    await active.act(async () => {
      active.root.render(element);
    });
  };

  const unmount = async (): Promise<void> => {
    if (!root) return;
    const currentRoot = root;
    root = null;
    if (!actFn) {
      const reactMod = await import('react');
      actFn = reactMod.act;
    }
    await actFn(async () => {
      currentRoot.unmount();
    });
  };

  try {
    return await fn({
      ...env,
      mount,
      unmount,
    });
  } finally {
    await unmount().catch(() => {});
    env.cleanup();
  }
}
