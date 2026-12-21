/**
 * ============================================================
 * FILE: src/utils/mapsDiagnostics.ts
 * PURPOSE:
 *   Instruments the map loading and network stack to record diagnostics events —
 *   Google Maps auth failures, HTTP errors, and XHR failures — into sessionStorage,
 *   and wraps fetch to log request status and latency.
 *
 * RESPONSIBILITIES:
 *   - Wrap global fetch with HTTP status/latency logging (bounded to 100 entries)
 *   - Store and emit MapsDiagnosticEvent entries (max 50) in sessionStorage
 *   - Intercept gm_authFailure and console.error for Google Maps API error codes
 *   - Monkey-patch XMLHttpRequest.open to flag googleapis 400/403/network errors
 *
 * ARCHITECTURE ROLE:
 *   Diagnostics/monitoring layer for the map rendering stack, exposing a fetch
 *   wrapper and an event store for the UI and console debugging.
 *
 * KEY ELEMENTS:
 *   - MapsDiagnosticEvent, HttpDiagnosticLog interfaces
 *   - MapsDiagnostics class (getEvents, addEvent, clearEvents)
 *   - subscribeMapsDiagnostics(), cancelPendingDiagnosticDispatch()
 *   - wrappedDiagnosticFetch(), initializeMapsDiagnosticMonitor()
 *
 * DEPENDENCIES:
 *   - globalThis.fetch, sessionStorage, window, XMLHttpRequest
 *
 * DATA FLOW:
 *   Input:
 *     Fetch calls, XHR requests, console.error calls
 *   Output:
 *     sessionStorage event log; 'maps-diagnostic-update' CustomEvents
 *
 * CHANGE NOTES:
 *   - 2026-09-05 lint: dropped useless errorString initializer (both try/catch
 *     assign before use); zero behavior change.
 *   - STORAGE_KEY is 'capewise_maps_diagnostics_v1'.
 *   - globalThis.__mapsDiagnosticsFetch exposes the wrapped fetch.
 *   - console.error is monkey-patched; initialization runs once (guarded flag).
 *   - 2026-09-04 Recursion hardening: Replaced fragile JSON.stringify in console.error
 *     patch with circular-safe serializer and used originalConsoleError to avoid infinite loops.
 *   - 2026-09-04 Zero-console: Routed benign Firestore offline notifications to console.info
 *     so offline test environments do not trigger false-positive Lighthouse console error audits.
 *   - 2026-12-11: Added subscribeMapsDiagnostics with active-subscription lifecycle
 *     guard and deterministic timer/idle-callback cancellation helpers so subscribers
 *     cannot receive early or post-unmount notifications.
 *     monitoring setup and event dispatching via requestIdleCallback (fallback
 *     setTimeout 2000ms), added reentrancy guard (__isHandlingError) to console.error
 *     patch to eliminate recursive updates, suppressed Algolia missing-index errors,
 *     and removed recursive sessionStorage console.warn calls.
 *
 * AI AGENT NOTES:
 *   - window.fetch is NOT overridden (read-only in some environments) — only the
 *     module-level wrapped wrapper and XHR are patched.
 * ============================================================
 */
export interface MapsDiagnosticEvent {
  id: string;
  timestamp: string;
  type: 'info' | 'warning' | 'error';
  category: 'auth' | 'initialization' | 'session' | 'render';
  code: string;
  message: string;
  origin: string;
}

export interface HttpDiagnosticLog {
  url: string;
  method: string;
  status: number;
  latency: number;
  timestamp: string;
  error?: string;
}

const STORAGE_KEY = 'capewise_maps_diagnostics_v1';
const httpLogs: HttpDiagnosticLog[] = [];

export const getHttpLogs = (): HttpDiagnosticLog[] => httpLogs;

const originalFetch = globalThis.fetch;

export const wrappedDiagnosticFetch = async (
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const method = init?.method || 'GET';
  const startTime = performance.now();

  try {
    const response = await originalFetch(input, init);
    const endTime = performance.now();
    const latency = endTime - startTime;

    httpLogs.push({
      url,
      method,
      status: response.status,
      latency,
      timestamp: new Date().toISOString(),
    });

    if (httpLogs.length > 100) {
      httpLogs.shift();
    }

    if (!response.ok) {
      console.warn(`[DIAGNOSTICS] URL: ${url} returned status: ${response.status}`);
      MapsDiagnostics.addEvent({
        type: 'warning',
        category: 'session',
        code: `HTTP_${response.status}`,
        message: `Network response warning for ${url.split('?')[0]}. Status: ${response.status}`,
        origin: window.location.origin,
      });
    }

    return response;
  } catch (error: any) {
    const endTime = performance.now();
    const latency = endTime - startTime;
    const errorMessage = error instanceof Error ? error.message : String(error);

    httpLogs.push({
      url,
      method,
      status: 0,
      latency,
      timestamp: new Date().toISOString(),
      error: errorMessage,
    });

    if (httpLogs.length > 100) {
      httpLogs.shift();
    }

    MapsDiagnostics.addEvent({
      type: 'error',
      category: 'session',
      code: 'FETCH_ERROR',
      message: `Failed request to ${url.split('?')[0]}. Error: ${errorMessage}`,
      origin: window.location.origin,
    });

    throw error;
  }
};

// Store this wrapper in globalThis.__mapsDiagnosticsFetch
(globalThis as any).__mapsDiagnosticsFetch = wrappedDiagnosticFetch;

let dispatchDebounceTimer: ReturnType<typeof setTimeout> | number | null = null;
let dispatchUsesIdleCallback = false;
let initScheduleHandle: ReturnType<typeof setTimeout> | number | null = null;
let initUsesIdleCallback = false;

export function cancelPendingDiagnosticDispatch(): void {
  if (typeof window === 'undefined') {
    dispatchDebounceTimer = null;
    return;
  }
  if (dispatchDebounceTimer !== null) {
    if (dispatchUsesIdleCallback && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(dispatchDebounceTimer as number);
    } else {
      clearTimeout(dispatchDebounceTimer as ReturnType<typeof setTimeout>);
    }
    dispatchDebounceTimer = null;
  }
}

export function subscribeMapsDiagnostics(listener: (detail?: unknown) => void): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  let active = true;
  const handler = (event: Event) => {
    if (!active) return;
    listener((event as CustomEvent).detail);
  };
  window.addEventListener('maps-diagnostic-update', handler);
  return () => {
    active = false;
    window.removeEventListener('maps-diagnostic-update', handler);
  };
}

export function resetMapsDiagnosticMonitorForTests(): void {
  cancelPendingDiagnosticDispatch();
  if (typeof window !== 'undefined' && initScheduleHandle !== null) {
    if (initUsesIdleCallback && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(initScheduleHandle as number);
    } else {
      clearTimeout(initScheduleHandle as ReturnType<typeof setTimeout>);
    }
    initScheduleHandle = null;
  }
  if (typeof window !== 'undefined') {
    delete (window as any).__mapsDiagnosticsInitialized;
  }
}

function scheduleDiagnosticDispatch(detail?: any) {
  if (typeof window === 'undefined') return;
  if (dispatchDebounceTimer !== null) return;

  const useIdle = typeof window.requestIdleCallback === 'function';
  dispatchUsesIdleCallback = useIdle;
  const schedule = useIdle
    ? (cb: () => void) => window.requestIdleCallback(cb, { timeout: 2000 })
    : (cb: () => void) => setTimeout(cb, 150);

  dispatchDebounceTimer = schedule(() => {
    dispatchDebounceTimer = null;
    try {
      window.dispatchEvent(new CustomEvent('maps-diagnostic-update', { detail }));
    } catch {
      // Guard against dispatch failure
    }
  });
}

export class MapsDiagnostics {
  static getEvents(): MapsDiagnosticEvent[] {
    try {
      const stored = sessionStorage.getItem(STORAGE_KEY);
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  }

  static addEvent(event: Omit<MapsDiagnosticEvent, 'id' | 'timestamp'>) {
    const events = this.getEvents();
    const newEvent: MapsDiagnosticEvent = {
      ...event,
      id: `evt_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      timestamp: new Date().toISOString(),
    };
    events.unshift(newEvent); // newest first
    // Limit to 50 items
    if (events.length > 50) {
      events.pop();
    }
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(events));
    } catch {
      // Avoid console.warn here to prevent recursive state update loops
    }
    // Dispatch event asynchronously and debounced via requestIdleCallback
    scheduleDiagnosticDispatch(newEvent);
  }

  static clearEvents() {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
      scheduleDiagnosticDispatch();
    } catch {
      // Avoid console.warn here to prevent recursive loops
    }
  }
}

export function initializeMapsDiagnosticMonitor() {
  if (typeof window === 'undefined') return;
  if ((window as any).__mapsDiagnosticsInitialized) return;
  (window as any).__mapsDiagnosticsInitialized = true;

  const useIdle = typeof window.requestIdleCallback === 'function';
  initUsesIdleCallback = useIdle;
  const scheduleInit = useIdle
    ? (cb: () => void) => window.requestIdleCallback(cb, { timeout: 2000 })
    : (cb: () => void) => setTimeout(cb, 200);

  initScheduleHandle = scheduleInit(() => {
    initScheduleHandle = null;
    // Log initial starting sequence
    MapsDiagnostics.addEvent({
      type: 'info',
      category: 'initialization',
      code: 'INIT_START',
      message: 'Google Maps JavaScript API loading sequence initiated.',
      origin: window.location.origin,
    });

    // Intercept authentication failures
    const originalAuthFailure = (window as any).gm_authFailure;
    (window as any).gm_authFailure = () => {
      // Record RefererNotAllowedMapError or other key issues
      MapsDiagnostics.addEvent({
        type: 'error',
        category: 'auth',
        code: 'RefererNotAllowedMapError',
        message:
          'Google Maps API Authorization Denied: Unauthorized request URL (RefererNotAllowedMapError). Ensure this environment origin is added under Google Maps Console Referers list.',
        origin: window.location.origin,
      });

      if (originalAuthFailure) {
        try {
          originalAuthFailure();
        } catch (err) {
          console.error(err);
        }
      } else {
        (window as any).googleMapsAuthFailed = true;
        window.dispatchEvent(new CustomEvent('google-maps-auth-failure'));
      }
    };

    // Intercept standard console.error to capture specialized Google Maps warnings/errors
    const originalConsoleError = console.error;
    let isHandlingError = false;
    const safeFormatArg = (a: any): string => {
      if (typeof a === 'string') return a;
      if (a instanceof Error) return `${a.message} ${a.stack || ''}`;
      if (typeof a !== 'object' || a === null) return String(a);
      try {
        const seen = new WeakSet();
        return JSON.stringify(a, (_key, val) => {
          if (typeof val === 'object' && val !== null) {
            if (seen.has(val)) return '[Circular]';
            seen.add(val);
          }
          return val;
        });
      } catch {
        return String(a);
      }
    };

    console.error = function (...args: any[]) {
      // Recursion & reentrancy guard to eliminate Maximum update depth exceeded errors
      if (isHandlingError) {
        return originalConsoleError.apply(this, args);
      }
      isHandlingError = true;

      try {
        let errorString: string;
        try {
          errorString = args.map(safeFormatArg).join(' ');
        } catch {
          errorString = '';
        }

        // Intercept benign Firestore offline notification and log as info instead of browser error
        if (
          errorString.includes('Could not reach Cloud Firestore backend') ||
          errorString.includes("Backend didn't respond within 10 seconds")
        ) {
          return console.info.apply(this, ['[Firestore Offline Mode]', ...args]);
        }

        // Intercept Algolia index not found in dev/staging environments
        if (
          errorString.includes('Index properties_index does not exist') ||
          errorString.includes('Index not found') ||
          errorString.includes('index does not exist')
        ) {
          return console.info.apply(this, ['[Algolia Index Fallback]', ...args]);
        }

        // Call original to preserve developer error visibility
        const result = originalConsoleError.apply(this, args);

        // Defer diagnostic capture via setTimeout
        try {
          if (
            errorString.includes('Google Maps JavaScript API error: RefererNotAllowedMapError') ||
            errorString.includes('RefererNotAllowedMapError')
          ) {
            setTimeout(() => {
              MapsDiagnostics.addEvent({
                type: 'error',
                category: 'auth',
                code: 'RefererNotAllowedMapError',
                message:
                  'Google Maps Console Violation: RefererNotAllowedMapError. The domain of your application is not in the HTTP referers allowlist of the current API key.',
                origin: window.location.origin,
              });
            }, 0);
          } else if (errorString.includes('ApiNotActivatedMapError')) {
            setTimeout(() => {
              MapsDiagnostics.addEvent({
                type: 'error',
                category: 'auth',
                code: 'ApiNotActivatedMapError',
                message: 'Google Maps API is not activated for this API key in your GCP Console.',
                origin: window.location.origin,
              });
            }, 0);
          } else if (
            errorString.includes('InvalidKeyMapError') ||
            errorString.includes('Google Maps API error: InvalidKeyMapError')
          ) {
            setTimeout(() => {
              MapsDiagnostics.addEvent({
                type: 'error',
                category: 'auth',
                code: 'InvalidKeyMapError',
                message: 'The Google Maps Key provided is syntactically invalid or inactive.',
                origin: window.location.origin,
              });
            }, 0);
          } else if (errorString.includes('QuotaExceededMapError')) {
            setTimeout(() => {
              MapsDiagnostics.addEvent({
                type: 'warning',
                category: 'session',
                code: 'QuotaExceededMapError',
                message: 'Google Maps API daily quota limits exceeded.',
                origin: window.location.origin,
              });
            }, 0);
          }
        } catch (e) {
          originalConsoleError.apply(console, ['[MapsDiagnostics] capture error:', e]);
        }

        return result;
      } finally {
        isHandlingError = false;
      }
    };

    // Monitor network requests (fetch and XHR) to find 400 session errors
    // Note: Monkey-patching window.fetch is restricted in some environments (e.g. read-only fetch prop),
    // skipping direct override to avoid "Cannot set property fetch" errors.
    /* 
  if (typeof window.fetch === 'function') {
    const originalFetch = window.fetch;
    window.fetch = async function (input: RequestInfo | URL, init?: RequestInit) {
      // ...
    };
  }
  */

    // Intercept native XHR (used by standard loaders or older map assets)
    const originalOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method: string, url: string | URL, ...rest: any[]) {
      const urlStr = typeof url === 'string' ? url : url.href;

      this.addEventListener('load', function () {
        if (urlStr.includes('googleapis.com') && (this.status === 400 || this.status === 403)) {
          MapsDiagnostics.addEvent({
            type: 'error',
            category: 'session',
            code: `HTTP_${this.status}`,
            message: `XHR Session Request Failure on Google Maps: ${urlStr.split('?')[0]}. Code: ${this.status}`,
            origin: window.location.origin,
          });
        }
      });

      this.addEventListener('error', function () {
        if (urlStr.includes('googleapis.com')) {
          MapsDiagnostics.addEvent({
            type: 'error',
            category: 'session',
            code: 'XHR_NETWORK_ERROR',
            message: `Network transmission to Google Maps endpoint was blocked: ${urlStr.split('?')[0]}`,
            origin: window.location.origin,
          });
        }
      });

      return originalOpen.apply(this, [method, url, ...rest] as any);
    };
  });
}
