/**
 * ============================================================
 * FILE: src/lib/sentry.ts
 * PURPOSE:
 *   Entry-safe frontend Sentry facade for CapeWise. Re-exports pure
 *   configuration and POPIA scrubbing helpers from src/lib/sentryConfig.ts
 *   and coordinates post-hydration idle bootstrap, bounded pre-hydration
 *   error buffering, temporary window listener handoff, and on-demand
 *   error boundary reporting via dynamic import of src/lib/sentryRuntime.ts.
 *
 * RESPONSIBILITIES:
 *   - Re-export pure config and POPIA scrubbing helpers with zero static
 *     @sentry/react imports
 *   - Buffer early pre-hydration window/React errors in a bounded array
 *     while respecting Vite HMR websocket suppression
 *   - Defer dynamic import('./sentryRuntime') until after window.load and
 *     requestIdleCallback (with setTimeout fallback) when Sentry is enabled
 *   - Detach temporary window listeners right before Sentry.init() attaches
 *     GlobalHandlers and flush buffered errors once without duplicates
 *   - Provide captureExceptionLazy() for on-demand error boundary reporting
 *     with silent rejection handling
 *
 * ARCHITECTURE ROLE:
 *   Thin entry-path observability coordinator under src/lib/ keeping
 *   @sentry/react out of the initial JS payload.
 *
 * KEY ELEMENTS:
 *   - Pure re-exports from ./sentryConfig
 *   - isBenignWebsocketError
 *   - installEarlyErrorBuffer
 *   - createDeferredReactErrorHandler
 *   - scheduleSentryInit
 *   - captureExceptionLazy
 *
 * DEPENDENCIES:
 *   - ./sentryConfig
 *   - ./sentryRuntime (dynamic import() only)
 *
 * DATA FLOW:
 *   Input:
 *     Early window/React/boundary errors and post-hydration idle trigger
 *   Output:
 *     Lazy-loaded sentryRuntime initialization and scrubbed event dispatch
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Split @sentry/react runtime into src/lib/sentryRuntime.ts
 *     and pure config/scrubber into src/lib/sentryConfig.ts; added post-hydration
 *     idle scheduling, bounded early-error buffer, listener handoff, and
 *     on-demand boundary capture.
 *
 * AI AGENT NOTES:
 *   - Never add a static runtime import of @sentry/react or ./sentryRuntime here.
 *   - Preserve all pure re-exports so POPIA scrubber tests keep importing from src/lib/sentry.ts.
 * ============================================================
 */
import {
  shouldEnableClientSentry,
  type ClientSentryEnv,
  type SentryCaptureContext,
} from './sentryConfig';

export {
  CAPEWISE_SENTRY_DSN,
  beforeSendScrubber,
  getClientSentryConfig,
  isLocalHostname,
  resolveClientSentryEnvironment,
  resolveClientSentryRelease,
  scrubText,
  shouldEnableClientSentry,
  truncateCoordinates,
  type ClientSentryConfig,
  type ClientSentryEnv,
  type SentryCaptureContext,
  type SentryErrorReporter,
} from './sentryConfig';

export interface SentryRuntimeModule {
  initSentryRuntime: (
    env?: ClientSentryEnv,
    hostname?: string,
    onBeforeInit?: () => void
  ) => boolean;
  captureException: (
    exception: unknown,
    context?: SentryCaptureContext
  ) => unknown;
  reactErrorHandler?: () => (
    error: unknown,
    errorInfo: { componentStack?: string }
  ) => void;
}

export interface BufferedSentryError {
  error: unknown;
  context?: SentryCaptureContext;
}

export interface SentryLoaderOptions {
  env?: ClientSentryEnv;
  hostname?: string;
  loadRuntime?: () => Promise<SentryRuntimeModule>;
  win?: Window & typeof globalThis;
  doc?: Document;
  idleTimeoutMs?: number;
  fallbackDelayMs?: number;
}

export const MAX_BUFFERED_ERRORS = 20;

let loadedRuntime: SentryRuntimeModule | null = null;
let runtimeInitialized = false;
let runtimeLoadPromise: Promise<SentryRuntimeModule | null> | null = null;
let activeDetachEarlyListeners: (() => void) | null = null;
let cachedReactHandlers: Partial<
  Record<
    'onUncaughtError' | 'onRecoverableError',
    (error: unknown, errorInfo: { componentStack?: string }) => void
  >
> = {};
const bufferedErrors: BufferedSentryError[] = [];

/**
 * Returns true for benign Vite HMR websocket disconnection errors that
 * src/main.tsx suppresses during development.
 */
export function isBenignWebsocketError(
  message?: unknown,
  error?: unknown
): boolean {
  const messageStr = message ? String(message) : '';
  const errorStr = error ? String(error) : '';
  const nestedMessageStr =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message?: unknown }).message ?? '')
      : '';

  return (
    messageStr.toLowerCase().includes('websocket') ||
    errorStr.toLowerCase().includes('websocket') ||
    nestedMessageStr.toLowerCase().includes('websocket')
  );
}

function enqueueBufferedError(entry: BufferedSentryError): void {
  if (bufferedErrors.length >= MAX_BUFFERED_ERRORS) {
    bufferedErrors.shift();
  }
  bufferedErrors.push(entry);
}

function detachActiveEarlyListeners(): void {
  if (activeDetachEarlyListeners) {
    const detach = activeDetachEarlyListeners;
    activeDetachEarlyListeners = null;
    detach();
  }
}

function flushBufferedErrors(runtime: SentryRuntimeModule): void {
  if (bufferedErrors.length === 0) {
    return;
  }
  const toFlush = bufferedErrors.splice(0, bufferedErrors.length);
  for (const entry of toFlush) {
    try {
      runtime.captureException(entry.error, entry.context);
    } catch {
      // Never allow telemetry flush failures to crash the app
    }
  }
}

async function loadAndInitSentryRuntime(
  options?: SentryLoaderOptions
): Promise<SentryRuntimeModule | null> {
  if (!shouldEnableClientSentry(options?.env, options?.hostname)) {
    return null;
  }

  if (runtimeInitialized && loadedRuntime) {
    detachActiveEarlyListeners();
    flushBufferedErrors(loadedRuntime);
    return loadedRuntime;
  }

  if (!runtimeLoadPromise) {
    const importer =
      options?.loadRuntime ??
      (() => import('./sentryRuntime') as Promise<SentryRuntimeModule>);

    runtimeLoadPromise = importer()
      .then((runtime) => {
        const didInit = runtime.initSentryRuntime(
          options?.env,
          options?.hostname,
          detachActiveEarlyListeners
        );
        if (!didInit) {
          return null;
        }
        loadedRuntime = runtime;
        runtimeInitialized = true;
        flushBufferedErrors(runtime);
        return runtime;
      })
      .catch(() => {
        // Silently swallow network/ad-blocker chunk load failures so
        // telemetry never triggers secondary crashes.
        return null;
      })
      .finally(() => {
        runtimeLoadPromise = null;
      });
  }

  return runtimeLoadPromise;
}

/**
 * Install lightweight pre-hydration window `error` and `unhandledrejection`
 * listeners that buffer early failures in a bounded array and trigger
 * on-demand Sentry initialization. Automatically detaches right before
 * Sentry.init() attaches GlobalHandlers to prevent duplicate reports.
 */
export function installEarlyErrorBuffer(
  options?: SentryLoaderOptions
): () => void {
  const targetWindow =
    options?.win ?? (typeof window !== 'undefined' ? window : undefined);

  if (
    !targetWindow ||
    runtimeInitialized ||
    !shouldEnableClientSentry(options?.env, options?.hostname)
  ) {
    return () => {};
  }

  // Replace any previously registered temporary listeners cleanly.
  detachActiveEarlyListeners();

  const onWindowError = (event: Event) => {
    const errEvent = event as ErrorEvent;
    if (isBenignWebsocketError(errEvent.message, errEvent.error)) {
      return;
    }
    const err =
      errEvent.error ??
      (errEvent.message ? new Error(String(errEvent.message)) : null);
    if (!err) {
      return;
    }
    enqueueBufferedError({
      error: err,
      context: {
        tags: {
          capturePhase: 'pre-hydration',
          mechanism: 'window.onerror',
        },
      },
    });
    void loadAndInitSentryRuntime(options);
  };

  const onUnhandledRejection = (event: Event) => {
    const rejectionEvent = event as PromiseRejectionEvent;
    if (isBenignWebsocketError(undefined, rejectionEvent.reason)) {
      return;
    }
    if (rejectionEvent.reason === undefined || rejectionEvent.reason === null) {
      return;
    }
    enqueueBufferedError({
      error: rejectionEvent.reason,
      context: {
        tags: {
          capturePhase: 'pre-hydration',
          mechanism: 'window.onunhandledrejection',
        },
      },
    });
    void loadAndInitSentryRuntime(options);
  };

  targetWindow.addEventListener('error', onWindowError);
  targetWindow.addEventListener('unhandledrejection', onUnhandledRejection);

  let detached = false;
  const detach = () => {
    if (detached) return;
    detached = true;
    targetWindow.removeEventListener('error', onWindowError);
    targetWindow.removeEventListener('unhandledrejection', onUnhandledRejection);
    if (activeDetachEarlyListeners === detach) {
      activeDetachEarlyListeners = null;
    }
  };

  activeDetachEarlyListeners = detach;
  return detach;
}

/**
 * Create a lightweight React 19 `onUncaughtError` / `onRecoverableError`
 * forwarder for `createRoot` without importing @sentry/react eagerly.
 */
export function createDeferredReactErrorHandler(
  hookName: 'onUncaughtError' | 'onRecoverableError',
  options?: SentryLoaderOptions
): (error: unknown, errorInfo?: { componentStack?: string }) => void {
  return (error: unknown, errorInfo?: { componentStack?: string }) => {
    if (!shouldEnableClientSentry(options?.env, options?.hostname)) {
      return;
    }

    if (runtimeInitialized && loadedRuntime) {
      try {
        if (loadedRuntime.reactErrorHandler) {
          if (!cachedReactHandlers[hookName]) {
            cachedReactHandlers[hookName] = loadedRuntime.reactErrorHandler();
          }
          cachedReactHandlers[hookName]?.(error, errorInfo ?? {});
        } else {
          loadedRuntime.captureException(error, {
            tags: { reactErrorHook: hookName },
            extra: { componentStack: errorInfo?.componentStack },
          });
        }
      } catch {
        // Never allow telemetry forwarding to throw inside React error hooks
      }
      return;
    }

    enqueueBufferedError({
      error,
      context: {
        tags: {
          capturePhase: 'pre-hydration',
          reactErrorHook: hookName,
        },
        extra: {
          componentStack: errorInfo?.componentStack,
        },
      },
    });
    void loadAndInitSentryRuntime(options);
  };
}

/**
 * Lazily report an exception (e.g. from React error boundaries) by dynamically
 * loading src/lib/sentryRuntime.ts on demand only when Sentry is enabled.
 * Silently swallows rejected dynamic imports.
 */
export async function captureExceptionLazy(
  error: unknown,
  context?: SentryCaptureContext,
  options?: SentryLoaderOptions
): Promise<void> {
  if (!shouldEnableClientSentry(options?.env, options?.hostname)) {
    return;
  }

  if (runtimeInitialized && loadedRuntime) {
    try {
      loadedRuntime.captureException(error, context);
    } catch {
      // Silently ignore telemetry dispatch errors
    }
    return;
  }

  enqueueBufferedError({ error, context });
  await loadAndInitSentryRuntime(options);
}

/**
 * Schedule async Sentry runtime bootstrap after `window.load` and
 * `requestIdleCallback` (with a `setTimeout` fallback) only when
 * `shouldEnableClientSentry()` returns `true`.
 */
export function scheduleSentryInit(
  options?: SentryLoaderOptions
): Promise<boolean> {
  if (!shouldEnableClientSentry(options?.env, options?.hostname)) {
    return Promise.resolve(false);
  }

  const targetWindow =
    options?.win ?? (typeof window !== 'undefined' ? window : undefined);
  const targetDocument =
    options?.doc ?? (typeof document !== 'undefined' ? document : undefined);

  if (!targetWindow) {
    return Promise.resolve(false);
  }

  const idleTimeoutMs = options?.idleTimeoutMs ?? 4000;
  const fallbackDelayMs = options?.fallbackDelayMs ?? 1500;

  return new Promise<boolean>((resolve) => {
    const runBootstrap = () => {
      void loadAndInitSentryRuntime(options).then((runtime) => {
        resolve(runtime !== null);
      });
    };

    const scheduleIdle = () => {
      if (typeof targetWindow.requestIdleCallback === 'function') {
        targetWindow.requestIdleCallback(
          () => {
            runBootstrap();
          },
          { timeout: idleTimeoutMs }
        );
      } else {
        targetWindow.setTimeout(runBootstrap, fallbackDelayMs);
      }
    };

    if (!targetDocument || targetDocument.readyState === 'complete') {
      scheduleIdle();
      return;
    }

    targetWindow.addEventListener('load', scheduleIdle, { once: true });
  });
}

/**
 * Internal test-only helper to reset module-level loader state between unit tests.
 */
export function __resetSentryLoaderStateForTests(): void {
  detachActiveEarlyListeners();
  loadedRuntime = null;
  runtimeInitialized = false;
  runtimeLoadPromise = null;
  cachedReactHandlers = {};
  bufferedErrors.length = 0;
}
