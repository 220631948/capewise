import { performance } from 'node:perf_hooks';
import { robustFetch } from '../src/lib/robustFetch.js';

// Setup mock server responses in memory
async function runBenchmark() {
  console.log('=== Running robustFetch Benchmark ===');

  const originalFetch = globalThis.fetch;

  // Scenario 1: Cancellation during delay backoff
  {
    let cancelledAttempts = 0;
    globalThis.fetch = async (url: RequestInfo | URL, init?: RequestInit) => {
      cancelledAttempts++;
      return new Response('Too Many Requests', { status: 429 });
    };

    const controller = new AbortController();
    const start = performance.now();

    // Abort after 50ms while waiting in retry delay
    setTimeout(() => controller.abort(), 50);

    let caught = false;
    try {
      await robustFetch('https://mock.api/test', { signal: controller.signal });
    } catch (err: any) {
      caught = true;
    }
    const elapsed = performance.now() - start;
    console.log(
      `[Scenario 1 - Abort Responsiveness]: Elapsed=${elapsed.toFixed(2)}ms, CaughtAbort=${caught}, FetchCalls=${cancelledAttempts}`
    );
  }

  // Scenario 2: Body resource consumption / body cancel tracking
  {
    let canceledBodyCount = 0;
    globalThis.fetch = async () => {
      let canceled = false;
      const stream = new ReadableStream({
        cancel() {
          canceled = true;
          canceledBodyCount++;
        },
      });
      return new Response(stream, { status: 429 });
    };

    const start = performance.now();
    try {
      // Short test with fast retries if any or single attempt
      await robustFetch('https://mock.api/test');
    } catch (err) {}
    const elapsed = performance.now() - start;
    console.log(
      `[Scenario 2 - Unused Body Stream Cancel]: Elapsed=${elapsed.toFixed(2)}ms, CanceledBodies=${canceledBodyCount}`
    );
  }

  // Restore
  globalThis.fetch = originalFetch;
}

runBenchmark().catch(console.error);
