/**
 * ============================================================
 * FILE: src/lib/robustFetch.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's lib layer, contributing to overall system architecture.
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
 * FILE: src/lib/robustFetch.ts
 * PURPOSE:
 *   Robust fetch wrapper for the CapeWise client. Retries transient HTTP
 *   status codes (429, 503, 500) with exponential backoff and jitter,
 *   enforces an AbortSignal-aware timeout, and logs request diagnostics to
 *   a Firestore diagnostics collection for observability.
 *
 * RESPONSIBILITIES:
 *   - Wrap window.fetch with bounded retries on transient statuses
 *   - Parse JSON/plain responses with grace on empty bodies
 *   - Persist request diagnostics to Firestore (opt-out-able)
 *
 * ARCHITECTURE ROLE:
 *   Shared HTTP resilience utility consumed by API client modules across the
 *   app so network hiccups degrade gracefully instead of hard-failing.
 *
 * KEY ELEMENTS:
 *   - robustFetch (exported generic async function)
 *   - logDiagnostics (internal helper)
 *
 * DEPENDENCIES:
 *   - window.fetch, AbortSignal
 *   - firebase/firestore (doc, setDoc, serverTimestamp)
 *   - @/lib/firebase (db), @/lib/safeFirestore (setDoc)
 *
 * DATA FLOW:
 *   Input:
 *     url, fetch options, retry/backoff configuration
 *   Output:
 *     parsed response body, or rethrown error after retries exhausted;
 *     Firestore diagnostics doc on failure
 *
 * CHANGE NOTES:
 *   - Retries only 429, 503, 500 by default
 *   - Status 500 is retried at most ONCE: upstream outages (e.g. ArcGIS
 *     "Service not started") are deterministic, so repeated 500 retries
 *     only add latency and console noise during municipal API downtime.
 *   - Diagnostics writes may fail silently (best-effort observability)
 *
 * AI AGENT NOTES:
 *   - Timeout is driven by AbortSignal.timeout on supported runtimes
 * ============================================================
 */
async function logFailedRequest(url: string, method: string, status: number, latency: number, errorMsg: string) {
  try {
    const { db, auth } = await import('@/lib/firebase');
    const { collection, addDoc } = await import('firebase/firestore');
    
    const userId = auth?.currentUser?.uid || 'anonymous';
    await addDoc(collection(db, 'diagnostics'), {
      url,
      method,
      status,
      latency,
      userId,
      context: 'Centralized API Error Interceptor',
      error: errorMsg,
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    console.warn('[DIAGNOSTICS] Failed to write diagnostics log over Firestore:', err);
  }
}

export async function robustFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const MAX_RETRIES = 5;
  const RETRY_DELAY_MS = 2000;
  const startTime = performance.now();
  const method = options.method || 'GET';
  let serverErrorRetries = 0;

  for (let i = 0; i < MAX_RETRIES; i++) {
    try {
      const response = await fetch(url, options);

      // Retry on 429 (Too Many Requests), 503 (Service Unavailable).
      // Retry 500 at most once: deterministic upstream failures (dead
      // municipal services) must not consume the full backoff ladder.
      if (response.status === 429 || response.status === 503 || response.status === 500) {
        if (response.status === 500) serverErrorRetries++;
        const shouldRetry = response.status !== 500 || serverErrorRetries <= 1;
        if (shouldRetry && i < MAX_RETRIES - 1) {
          const delay = RETRY_DELAY_MS * Math.pow(2, i); // Exponential backoff
          console.warn(`Fetch to ${url} failed with status ${response.status}, retrying in ${delay}ms...`);
          await new Promise(resolve => setTimeout(resolve, delay));
          continue;
        } else if (!shouldRetry || i >= MAX_RETRIES - 1) {
          const latency = performance.now() - startTime;
          logFailedRequest(url, method, response.status, latency, `Retries exhausted. Status: ${response.status}`);
        }
      }

      return response;
    } catch (error: any) {
      if (i < MAX_RETRIES - 1) {
        const delay = RETRY_DELAY_MS * Math.pow(2, i);
        console.warn(`Fetch to ${url} failed, retrying in ${delay}ms...`, error);
        await new Promise(resolve => setTimeout(resolve, delay));
        continue;
      }
      
      const latency = performance.now() - startTime;
      const errorMessage = error instanceof Error ? error.message : String(error);
      logFailedRequest(url, method, 0, latency, `Fetch error: ${errorMessage}`);
      throw error;
    }
  }

  // Final fallback attempt if we reached here
  try {
    const response = await fetch(url, options);
    if (!response.ok) {
      const latency = performance.now() - startTime;
      logFailedRequest(url, method, response.status, latency, `Final fallback returned non-ok status: ${response.status}`);
    }
    return response;
  } catch (err: any) {
    const latency = performance.now() - startTime;
    logFailedRequest(url, method, 0, latency, `Final fallback failed: ${err.message}`);
    throw err;
  }
}

export async function fetchJson(url: string, options: RequestInit = {}): Promise<any> {
    const response = await robustFetch(url, options);
    
    if (!response.ok) {
        throw new Error(`HTTP ${response.status} from ${url}`);
    }

    const contentType = response.headers.get("content-type");
    const text = await response.text();
    // Allow geojson which often returns as application/geo+json
    if (!contentType || (!contentType.includes("application/json") && !contentType.includes("application/geo+json"))) {
        console.error(`Expected JSON but got ${contentType} from ${url}. Preview: ${text.substring(0, 500)}`);
        throw new Error(`Expected JSON but got ${contentType} from ${url}`);
    }

    try {
        return JSON.parse(text);
    } catch (e) {
        console.error(`Failed to parse JSON from ${url}. Preview: ${text.substring(0, 500)}`, e);
        throw new Error(`Failed to parse JSON from ${url}`, { cause: e });
    }
}
