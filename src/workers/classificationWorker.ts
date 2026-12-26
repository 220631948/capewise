/**
 * ============================================================
 * FILE: src/workers/classificationWorker.ts
 * PURPOSE:
 *   Dedicated Vite Web Worker for offloading choropleth class break
 *   calculations (Jenks Natural Breaks, Quantile, Equal Interval,
 *   Geometric Interval, Standard Deviation, Manual Breaks) off the
 *   browser main thread.
 *
 * RESPONSIBILITIES:
 *   - Receive `{ requestId, sampleValues, method, classCount, options }` messages
 *   - Run `calculateBreaks` from classificationService inside the worker thread
 *   - Post back `{ requestId, result }` (or `{ requestId, error }` on failure)
 *
 * ARCHITECTURE ROLE:
 *   Spawned as an ES module Web Worker by `useClassificationWorker` for
 *   `SymbologyPanel` so slider drags and method changes never block the UI.
 *
 * KEY ELEMENTS:
 *   - ClassificationWorkerRequest, ClassificationWorkerResponse
 *   - handleClassificationWorkerMessage() — pure testable message handler
 *   - self.onmessage binding when running inside a Web Worker global scope
 *
 * DEPENDENCIES:
 *   - ../services/classificationService
 *
 * DATA FLOW:
 *   Input:  ClassificationWorkerRequest posted from main thread
 *   Output: ClassificationWorkerResponse posted back with matching requestId
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to offload synchronous classification from SymbologyPanel.
 *   - 2026-12-26: Added message origin check and payload validation for CodeQL compliance.
 * ============================================================
 */

import {
  calculateBreaks,
  type ClassificationMethod,
  type ClassificationResult,
  type ManualBreaksOptions,
} from '../services/classificationService';

export interface ClassificationWorkerRequest {
  requestId: number;
  sampleValues: (number | null | undefined)[];
  method: ClassificationMethod;
  classCount: number;
  options?: ManualBreaksOptions;
}

export interface ClassificationWorkerResponse {
  requestId: number;
  result?: ClassificationResult;
  error?: string;
}

export function handleClassificationWorkerMessage(
  data: ClassificationWorkerRequest,
  post: (message: ClassificationWorkerResponse) => void
): void {
  if (!data || typeof data.requestId !== 'number' || !Number.isFinite(data.requestId)) {
    return;
  }

  const safeClassCount = Math.trunc(Number(data.classCount));
  if (!Array.isArray(data.sampleValues) || !Number.isFinite(safeClassCount)) {
    post({ requestId: data.requestId, error: 'Invalid classification request payload' });
    return;
  }

  try {
    const result = calculateBreaks(
      data.sampleValues,
      data.method,
      safeClassCount,
      data.options
    );
    post({ requestId: data.requestId, result });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Classification calculation failed';
    post({ requestId: data.requestId, error: message });
  }
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function') {
  self.onmessage = (event: MessageEvent<ClassificationWorkerRequest>) => {
    // Dedicated Worker messages from the owning same-origin document carry an
    // empty `event.origin` (""); reject any non-empty cross-origin message.
    if (event.origin !== '' && event.origin !== self.location?.origin) {
      return;
    }
    handleClassificationWorkerMessage(event.data, (message) => {
      self.postMessage(message);
    });
  };
}
