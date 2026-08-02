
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

  for (let i = 0; i < MAX_RETRIES; i++) {
    try {
      const response = await fetch(url, options);

      // Retry on 429 (Too Many Requests), 503 (Service Unavailable), 500 (Internal Server Error)
      if (response.status === 429 || response.status === 503 || response.status === 500) {
        if (i < MAX_RETRIES - 1) {
          const delay = RETRY_DELAY_MS * Math.pow(2, i); // Exponential backoff
          console.warn(`Fetch to ${url} failed with status ${response.status}, retrying in ${delay}ms...`);
          await new Promise(resolve => setTimeout(resolve, delay));
          continue;
        } else {
          const latency = performance.now() - startTime;
          logFailedRequest(url, method, response.status, latency, `Max retries reached. Status: ${response.status}`);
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
