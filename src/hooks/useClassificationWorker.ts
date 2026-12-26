/**
 * ============================================================
 * FILE: src/hooks/useClassificationWorker.ts
 * PURPOSE:
 *   React hook managing the dedicated classification Web Worker with
 *   debounced request scheduling, monotonic `requestId` stale-response
 *   discarding, clean unmount termination, and an inline synchronous
 *   fallback when `Worker` is unavailable (Node tests / SSR).
 *
 * RESPONSIBILITIES:
 *   - Lazily spawn `src/workers/classificationWorker.ts` as an ES module worker
 *   - Debounce rapid classification requests (e.g. classCount slider drags)
 *   - Discard out-of-order worker responses with older `requestId` values
 *   - Fall back to inline synchronous `calculateBreaks` when `Worker` is undefined
 *   - Terminate the worker and clear pending timers cleanly on unmount
 *
 * ARCHITECTURE ROLE:
 *   Consumed by `SymbologyPanel` so choropleth break recalculations never
 *   block main-thread interaction frames.
 *
 * KEY ELEMENTS:
 *   - useClassificationWorker()
 *   - WorkerLike, ClassificationWorkerRequestParams, UseClassificationWorkerOptions
 *
 * DEPENDENCIES:
 *   - react
 *   - @/services/classificationService
 *   - ../workers/classificationWorker
 *
 * DATA FLOW:
 *   Input:  ClassificationWorkerRequestParams passed to `classify()`
 *   Output: `{ result, isClassifying, error, classify, cancel }`
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Web Worker classification offload with debouncing
 *     and requestId race protection.
 * ============================================================
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  calculateBreaks,
  type ClassificationMethod,
  type ClassificationResult,
  type ManualBreaksOptions,
} from '@/services/classificationService';
import type {
  ClassificationWorkerRequest,
  ClassificationWorkerResponse,
} from '@/workers/classificationWorker';

export const DEFAULT_CLASSIFICATION_DEBOUNCE_MS = 120;

export interface WorkerLike {
  postMessage: (message: ClassificationWorkerRequest) => void;
  terminate: () => void;
  onmessage: ((event: MessageEvent<ClassificationWorkerResponse>) => void) | null;
  onerror: ((event: Event | ErrorEvent) => void) | null;
}

export interface ClassificationWorkerRequestParams {
  sampleValues: (number | null | undefined)[];
  method: ClassificationMethod;
  classCount: number;
  options?: ManualBreaksOptions;
}

export interface ClassifyDispatchOptions {
  /** Skip the debounce timer (e.g., for discrete dropdown changes). */
  immediate?: boolean;
  /** Invoked with the classification result only if this request is still latest. */
  onResult?: (result: ClassificationResult) => void;
}

export interface UseClassificationWorkerOptions {
  /** Debounce delay in ms for non-immediate requests. Defaults to 120ms. */
  debounceMs?: number;
  /** Optional worker factory override for deterministic testing. */
  createWorker?: () => WorkerLike;
}

export interface UseClassificationWorkerReturn {
  result: ClassificationResult | null;
  isClassifying: boolean;
  error: string | null;
  classify: (
    params: ClassificationWorkerRequestParams,
    options?: ClassifyDispatchOptions
  ) => number;
  cancel: () => void;
}

function defaultCreateWorker(): WorkerLike | null {
  if (typeof Worker === 'undefined') return null;
  try {
    return new Worker(
      new URL('../workers/classificationWorker.ts', import.meta.url),
      { type: 'module' }
    ) as unknown as WorkerLike;
  } catch {
    return null;
  }
}

export function useClassificationWorker(
  hookOptions: UseClassificationWorkerOptions = {}
): UseClassificationWorkerReturn {
  const debounceMs = hookOptions.debounceMs ?? DEFAULT_CLASSIFICATION_DEBOUNCE_MS;
  const createWorkerRef = useRef(hookOptions.createWorker);
  createWorkerRef.current = hookOptions.createWorker;

  const [result, setResult] = useState<ClassificationResult | null>(null);
  const [isClassifying, setIsClassifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const workerRef = useRef<WorkerLike | null>(null);
  const workerUnavailableRef = useRef(false);
  const latestRequestIdRef = useRef(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestCallbackRef = useRef<{
    requestId: number;
    onResult?: (res: ClassificationResult) => void;
  } | null>(null);

  const handleWorkerResponse = useCallback((data: ClassificationWorkerResponse) => {
    if (!data || data.requestId !== latestRequestIdRef.current) {
      return;
    }

    setIsClassifying(false);

    if (data.error) {
      setError(data.error);
      return;
    }

    if (data.result) {
      setError(null);
      setResult(data.result);
      const pending = latestCallbackRef.current;
      if (pending && pending.requestId === data.requestId) {
        latestCallbackRef.current = null;
        pending.onResult?.(data.result);
      }
    }
  }, []);

  const getOrCreateWorker = useCallback((): WorkerLike | null => {
    if (workerRef.current) return workerRef.current;
    if (workerUnavailableRef.current) return null;

    const factory = createWorkerRef.current;
    const instance = factory ? factory() : defaultCreateWorker();
    if (!instance) {
      workerUnavailableRef.current = true;
      return null;
    }

    instance.onmessage = (event: MessageEvent<ClassificationWorkerResponse>) => {
      handleWorkerResponse(event.data);
    };

    instance.onerror = (event: Event | ErrorEvent) => {
      const message =
        'message' in event && typeof event.message === 'string' && event.message
          ? event.message
          : 'Classification worker encountered an error';
      setIsClassifying(false);
      setError(message);
    };

    workerRef.current = instance;
    return instance;
  }, [handleWorkerResponse]);

  const cancel = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    latestRequestIdRef.current += 1;
    latestCallbackRef.current = null;
    setIsClassifying(false);
  }, []);

  const executeRequest = useCallback(
    (requestId: number, params: ClassificationWorkerRequestParams) => {
      if (requestId !== latestRequestIdRef.current) return;

      const worker = getOrCreateWorker();
      if (worker) {
        worker.postMessage({
          requestId,
          sampleValues: params.sampleValues,
          method: params.method,
          classCount: params.classCount,
          options: params.options,
        });
        return;
      }

      // Inline synchronous fallback when Web Worker is unavailable (Node / SSR).
      try {
        const computed = calculateBreaks(
          params.sampleValues,
          params.method,
          params.classCount,
          params.options
        );
        handleWorkerResponse({ requestId, result: computed });
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message : 'Classification calculation failed';
        handleWorkerResponse({ requestId, error: message });
      }
    },
    [getOrCreateWorker, handleWorkerResponse]
  );

  const classify = useCallback(
    (
      params: ClassificationWorkerRequestParams,
      dispatchOptions?: ClassifyDispatchOptions
    ): number => {
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      const requestId = latestRequestIdRef.current + 1;
      latestRequestIdRef.current = requestId;
      latestCallbackRef.current = {
        requestId,
        onResult: dispatchOptions?.onResult,
      };
      setIsClassifying(true);
      setError(null);

      const immediate = dispatchOptions?.immediate ?? false;
      if (immediate || debounceMs <= 0) {
        executeRequest(requestId, params);
      } else {
        debounceTimerRef.current = setTimeout(() => {
          debounceTimerRef.current = null;
          executeRequest(requestId, params);
        }, debounceMs);
      }

      return requestId;
    },
    [debounceMs, executeRequest]
  );

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      latestRequestIdRef.current += 1;
      latestCallbackRef.current = null;
      if (workerRef.current) {
        workerRef.current.onmessage = null;
        workerRef.current.onerror = null;
        workerRef.current.terminate();
        workerRef.current = null;
      }
    };
  }, []);

  return {
    result,
    isClassifying,
    error,
    classify,
    cancel,
  };
}

export default useClassificationWorker;
