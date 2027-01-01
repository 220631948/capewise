/**
 * ============================================================
 * FILE: src/hooks/__tests__/useClassificationWorker.unit.test.tsx
 * PURPOSE:
 *   Unit tests for `useClassificationWorker` verifying debounced worker
 *   dispatches, monotonic `requestId` out-of-order response discarding,
 *   clean worker termination on unmount, and inline synchronous fallback
 *   when `Worker` is undefined.
 *
 * RESPONSIBILITIES:
 *   - Assert rapid non-immediate `classify()` calls debounce to a single postMessage
 *   - Assert out-of-order worker responses with older `requestId` values are discarded
 *   - Assert inline synchronous fallback runs when `Worker` is undefined
 *   - Assert `worker.terminate()` is invoked when the host component unmounts
 *
 * HARNESS: jsdom + React 19 createRoot + act.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Web Worker classification offload verification.
 *   - 2027-01-01: Switched debounce verification from wall-clock setTimeout sleeps
 *     to node:test mock.timers so shard 1/4 does not flake under parallel CPU load.
 * ============================================================
 */

import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  useClassificationWorker,
  type UseClassificationWorkerReturn,
  type WorkerLike,
} from '../useClassificationWorker';
import {
  ClassificationMethod,
  type ClassificationResult,
} from '@/services/classificationService';
import {
  handleClassificationWorkerMessage,
  type ClassificationWorkerRequest,
  type ClassificationWorkerResponse,
} from '@/workers/classificationWorker';

class MockClassificationWorker implements WorkerLike {
  public posted: ClassificationWorkerRequest[] = [];
  public terminated = false;
  public onmessage: ((event: MessageEvent<ClassificationWorkerResponse>) => void) | null = null;
  public onerror: ((event: Event | ErrorEvent) => void) | null = null;

  postMessage(message: ClassificationWorkerRequest): void {
    this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  emitResponse(response: ClassificationWorkerResponse): void {
    this.onmessage?.({ data: response } as MessageEvent<ClassificationWorkerResponse>);
  }
}

async function withDom(fn: (mount: (el: React.ReactElement) => Promise<void>, unmount: () => Promise<void>) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };
  g.window = dom.window;
  g.document = dom.window.document;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const mount = async (el: React.ReactElement) => {
    await act(async () => {
      root.render(el);
    });
  };
  const unmount = async () => {
    await act(async () => {
      root.unmount();
    });
  };

  try {
    await fn(mount, unmount);
  } finally {
    await unmount().catch(() => {});
    g.window = prev.window;
    g.document = prev.document;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    dom.window.close();
  }
}

describe('useClassificationWorker', () => {
  const sampleValues = Array.from({ length: 100 }, (_, i) => i * 10);

  it('debounces rapid calls and discards out-of-order responses with older requestIds', async () => {
    const worker = new MockClassificationWorker();
    let api!: UseClassificationWorkerReturn;

    const Harness = () => {
      api = useClassificationWorker({
        debounceMs: 40,
        createWorker: () => worker,
      });
      return null;
    };

    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      await withDom(async (mount, unmount) => {
        await mount(React.createElement(Harness));

        const received: number[] = [];

        // Rapid debounced slider drags -> only the last one should post to worker
        await act(async () => {
          api.classify(
            { sampleValues, method: ClassificationMethod.NATURAL_BREAKS, classCount: 3 },
            { onResult: (r) => received.push(r.classCount) }
          );
          api.classify(
            { sampleValues, method: ClassificationMethod.NATURAL_BREAKS, classCount: 4 },
            { onResult: (r) => received.push(r.classCount) }
          );
          api.classify(
            { sampleValues, method: ClassificationMethod.NATURAL_BREAKS, classCount: 6 },
            { onResult: (r) => received.push(r.classCount) }
          );
        });

        assert.equal(worker.posted.length, 0, 'should not post synchronously during debounce');

        await act(async () => {
          mock.timers.tick(70);
        });

        assert.equal(worker.posted.length, 1, 'debounced burst must emit exactly one worker message');
        const firstPosted = worker.posted[0];
        assert.equal(firstPosted.classCount, 6);

        // Now dispatch an immediate request (e.g. method switch) before firstPosted completes
        await act(async () => {
          api.classify(
            { sampleValues, method: ClassificationMethod.QUANTILE, classCount: 5 },
            { immediate: true, onResult: (r) => received.push(r.classCount) }
          );
        });

        assert.equal(worker.posted.length, 2);
        const secondPosted = worker.posted[1];
        assert.ok(secondPosted.requestId > firstPosted.requestId);

        // Compute real worker responses via handleClassificationWorkerMessage
        let resp1!: ClassificationWorkerResponse;
        let resp2!: ClassificationWorkerResponse;
        handleClassificationWorkerMessage(firstPosted, (m) => { resp1 = m; });
        handleClassificationWorkerMessage(secondPosted, (m) => { resp2 = m; });

        // Deliver responses OUT OF ORDER: newer response arrives first, stale response arrives second
        await act(async () => {
          worker.emitResponse(resp2);
        });
        assert.equal(api.result?.method, ClassificationMethod.QUANTILE);
        assert.equal(api.result?.classCount, 5);
        assert.deepEqual(received, [5]);

        await act(async () => {
          worker.emitResponse(resp1);
        });
        // Stale response must be ignored!
        assert.equal(api.result?.method, ClassificationMethod.QUANTILE);
        assert.equal(api.result?.classCount, 5);
        assert.deepEqual(received, [5]);

        // Unmount must terminate the worker cleanly
        assert.equal(worker.terminated, false);
        await unmount();
        assert.equal(worker.terminated, true, 'worker must be terminated on unmount');
      });
    } finally {
      mock.timers.reset();
    }
  });

  it('falls back cleanly to synchronous calculateBreaks when Worker is undefined', async () => {
    const g = globalThis as Record<string, unknown>;
    const prevWorker = g.Worker;
    g.Worker = undefined;

    let api!: UseClassificationWorkerReturn;
    const Harness = () => {
      api = useClassificationWorker({ debounceMs: 0 });
      return null;
    };

    try {
      await withDom(async (mount) => {
        await mount(React.createElement(Harness));

        let callbackResult: ClassificationResult | null = null;
        await act(async () => {
          api.classify(
            { sampleValues, method: ClassificationMethod.NATURAL_BREAKS, classCount: 4 },
            { immediate: true, onResult: (r) => { callbackResult = r; } }
          );
        });

        assert.ok(api.result, 'fallback should populate result');
        assert.equal(api.result.classCount, 4);
        assert.equal(api.result.breaks.length, 4);
        assert.equal(api.isClassifying, false);
        assert.equal(api.error, null);
        assert.ok(callbackResult, 'fallback should invoke onResult');
        assert.deepEqual((callbackResult as ClassificationResult).breaks, api.result.breaks);
      });
    } finally {
      g.Worker = prevWorker;
    }
  });

  it('rejects invalid worker payloads with an error response', () => {
    const responses: ClassificationWorkerResponse[] = [];
    handleClassificationWorkerMessage(
      {
        requestId: 7,
        sampleValues: 'not-an-array' as unknown as number[],
        method: ClassificationMethod.NATURAL_BREAKS,
        classCount: 5,
      },
      (msg) => responses.push(msg)
    );
    handleClassificationWorkerMessage(
      {
        requestId: 8,
        sampleValues: [1, 2, 3, 4, 5],
        method: ClassificationMethod.NATURAL_BREAKS,
        classCount: Number.NaN,
      },
      (msg) => responses.push(msg)
    );

    assert.equal(responses.length, 2);
    assert.equal(responses[0].requestId, 7);
    assert.ok(responses[0].error);
    assert.equal(responses[1].requestId, 8);
    assert.ok(responses[1].error);
  });
});
