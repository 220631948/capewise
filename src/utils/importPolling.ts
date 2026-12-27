/**
 * ============================================================
 * FILE: src/utils/importPolling.ts
 * PURPOSE:
 *   Pure progress-aware stall-tracking helpers for bulk CSV import
 *   job status polling. Replaces fixed poll-attempt ceilings with
 *   stall-duration detection that resets whenever processedRows
 *   advances.
 *
 * RESPONSIBILITIES:
 *   - Export POLL_INTERVAL_MS and STALL_TIMEOUT_MS constants.
 *   - Track lastProcessedRows and lastProgressAt timestamps.
 *   - Reset stall timer on any forward progress in processedRows.
 *
 * ARCHITECTURE ROLE:
 *   Pure utility consumed by src/pages/app/ImportPage.tsx and
 *   verified directly in DOM-free unit tests.
 *
 * KEY ELEMENTS:
 *   - createStallTracker(stallTimeoutMs, now)
 *
 * DEPENDENCIES:
 *   - None (zero external dependencies)
 *
 * DATA FLOW:
 *   Input: polled processedRows counts and timestamps
 *   Output: progress/stall decisions
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created to replace fixed MAX_POLL_ATTEMPTS = 90
 *     polling cap with progress-aware stall detection.
 *
 * AI AGENT NOTES:
 *   - Keep pure and DOM-free so unit tests run under tsx --test.
 * ============================================================
 */

export const POLL_INTERVAL_MS = 1200;
export const STALL_TIMEOUT_MS = 90_000;

export interface StallTrackerDecision {
  stalled: boolean;
  progressed: boolean;
  stalledForMs: number;
  lastProcessedRows: number;
}

export interface StallTracker {
  record: (processedRows: number) => StallTrackerDecision;
  reset: (initialProcessedRows?: number) => void;
}

/**
 * Tracks whether a long-running import job is still making forward progress.
 * Whenever processedRows increases, the stall timer resets to `now()`.
 * Only reports `stalled: true` when `now() - lastProgressAt >= stallTimeoutMs`
 * without processedRows advancing.
 */
export function createStallTracker(
  stallTimeoutMs: number = STALL_TIMEOUT_MS,
  now: () => number = () => Date.now(),
  initialProcessedRows = -1,
): StallTracker {
  let lastProcessedRows = initialProcessedRows;
  let lastProgressAt = now();

  return {
    record(processedRows: number): StallTrackerDecision {
      const currentNow = now();
      if (processedRows > lastProcessedRows) {
        lastProcessedRows = processedRows;
        lastProgressAt = currentNow;
        return {
          stalled: false,
          progressed: true,
          stalledForMs: 0,
          lastProcessedRows,
        };
      }
      const stalledForMs = Math.max(0, currentNow - lastProgressAt);
      return {
        stalled: stalledForMs >= stallTimeoutMs,
        progressed: false,
        stalledForMs,
        lastProcessedRows,
      };
    },
    reset(nextInitialProcessedRows = -1): void {
      lastProcessedRows = nextInitialProcessedRows;
      lastProgressAt = now();
    },
  };
}
