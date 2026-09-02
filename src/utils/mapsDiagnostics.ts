/**
 * ============================================================
 * FILE: src/utils/mapsDiagnostics.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's utils layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *   - STORAGE_KEY is 'capewise_maps_diagnostics_v1'.
 *   - globalThis.__mapsDiagnosticsFetch exposes the wrapped fetch.
 *   - console.error is monkey-patched; initialization runs once (guarded flag).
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

export const wrappedDiagnosticFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : (input instanceof URL ? input.href : input.url);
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
      timestamp: new Date().toISOString()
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
         origin: window.location.origin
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
      error: errorMessage
    });
    
    if (httpLogs.length > 100) {
      httpLogs.shift();
    }
    
    MapsDiagnostics.addEvent({
      type: 'error',
      category: 'session',
      code: 'FETCH_ERROR',
      message: `Failed request to ${url.split('?')[0]}. Error: ${errorMessage}`,
      origin: window.location.origin
    });
    
    throw error;
  }
};

// Store this wrapper in globalThis.__mapsDiagnosticsFetch
(globalThis as any).__mapsDiagnosticsFetch = wrappedDiagnosticFetch;

let dispatchDebounceTimer: any = null;
function scheduleDiagnosticDispatch(detail?: any) {
  if (typeof window === 'undefined') return;
  if (dispatchDebounceTimer) return;
  dispatchDebounceTimer = setTimeout(() => {
    dispatchDebounceTimer = null;
    window.dispatchEvent(new CustomEvent('maps-diagnostic-update', { detail }));
  }, 100);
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
      timestamp: new Date().toISOString()
    };
    events.unshift(newEvent); // newest first
    // Limit to 50 items
    if (events.length > 50) {
      events.pop();
    }
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(events));
    } catch (e) {
      console.warn("sessionStorage failed for maps diagnostics:", e);
    }
    // Dispatch event asynchronously and debounced to avoid rapid React re-render cascades
    scheduleDiagnosticDispatch(newEvent);
  }

  static clearEvents() {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
      scheduleDiagnosticDispatch();
    } catch (e) {
      console.warn("Failed to clear sessionStorage diagnostics", e);
    }
  }
}

export function initializeMapsDiagnosticMonitor() {
  if ((window as any).__mapsDiagnosticsInitialized) return;
  (window as any).__mapsDiagnosticsInitialized = true;

  // Log initial starting sequence
  MapsDiagnostics.addEvent({
    type: 'info',
    category: 'initialization',
    code: 'INIT_START',
    message: 'Google Maps JavaScript API loading sequence initiated.',
    origin: window.location.origin
  });

  // Intercept authentication failures
  const originalAuthFailure = (window as any).gm_authFailure;
  (window as any).gm_authFailure = () => {
    // Record RefererNotAllowedMapError or other key issues
    MapsDiagnostics.addEvent({
      type: 'error',
      category: 'auth',
      code: 'RefererNotAllowedMapError',
      message: 'Google Maps API Authorization Denied: Unauthorized request URL (RefererNotAllowedMapError). Ensure this environment origin is added under Google Maps Console Referers list.',
      origin: window.location.origin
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
  // wrap diagnostic capture in setTimeout to avoid React state update errors when
  // console.error is called during render phase; deferring to event loop ensures
  // we are past any active component render so CustomEvent dispatching cannot
  // interfere with React state.
  const originalConsoleError = console.error;
  console.error = function (...args: any[]) {
    // Call original first to preserve existing error logging
    const result = originalConsoleError.apply(this, args);
    
    // Defer diagnostic capture via setTimeout to avoid React state update errors
    // that can occur when console.error is called during render phase.
    try {
      const errorString = args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
      
      if (errorString.includes('Google Maps JavaScript API error: RefererNotAllowedMapError') || 
          errorString.includes('RefererNotAllowedMapError')) {
        setTimeout(() => {
          MapsDiagnostics.addEvent({
            type: 'error',
            category: 'auth',
            code: 'RefererNotAllowedMapError',
            message: 'Google Maps Console Violation: RefererNotAllowedMapError. The domain of your application is not in the HTTP referers allowlist of the current API key.',
            origin: window.location.origin
          });
        }, 0);
      } else if (errorString.includes('ApiNotActivatedMapError')) {
        setTimeout(() => {
          MapsDiagnostics.addEvent({
            type: 'error',
            category: 'auth',
            code: 'ApiNotActivatedMapError',
            message: 'Google Maps API is not activated for this API key in your GCP Console.',
            origin: window.location.origin
          });
        }, 0);
      } else if (errorString.includes('InvalidKeyMapError') || errorString.includes('Google Maps API error: InvalidKeyMapError')) {
        setTimeout(() => {
          MapsDiagnostics.addEvent({
            type: 'error',
            category: 'auth',
            code: 'InvalidKeyMapError',
            message: 'The Google Maps Key provided is syntactically invalid or inactive.',
            origin: window.location.origin
          });
        }, 0);
      } else if (errorString.includes('QuotaExceededMapError')) {
        setTimeout(() => {
          MapsDiagnostics.addEvent({
            type: 'warning',
            category: 'session',
            code: 'QuotaExceededMapError',
            message: 'Google Maps API daily quota limits exceeded.',
            origin: window.location.origin
          });
        }, 0);
      }
    } catch (e) {
      // Prevent diagnostic errors from masking the original console error
      console.error('Diagnostic capture failed:', e);
    }
    
    return result;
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
          origin: window.location.origin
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
          origin: window.location.origin
        });
      }
    });

    return originalOpen.apply(this, [method, url, ...rest] as any);
  };
}
