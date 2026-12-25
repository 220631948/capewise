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
 *   - Provide a testable stall-aware polling loop runner.
 *
 * ARCHITECTURE ROLE:
 *   Pure utility consumed by src/pages/app/ImportPage.tsx and
 *   verified directly in DOM-free unit tests.
 *
 * KEY ELEMENTS:
 *   - createStallTracker(stallTimeoutMs, now)
 *   - runStallAwarePolling(options)
 *
 * DEPENDENCIES:
 *   - None (zero external dependencies)
 *
 * DATA FLOW:
 *   Input: polled processedRows counts and timestamps
 *   Output: progress/stall decisions and terminal poll outcome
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

export interface PollStatusSnapshot {
  status?: string;
  processedRows: number;
}

export interface StallAwarePollingOptions<T extends PollStatusSnapshot> {
  fetchStatus: () => Promise<T>;
  onUpdate?: (snapshot: T, attempt: number) => void;
  intervalMs?: number;
  stallTimeoutMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  isCancelled?: () => boolean;
}

export interface StallAwarePollingResult<T extends PollStatusSnapshot> {
  outcome: 'completed' | 'failed' | 'stalled' | 'cancelled';
  attempts: number;
  lastSnapshot: T | null;
}

/**
 * Executes a stall-aware polling loop until the job completes/fails,
 * progress stalls past `stallTimeoutMs`, or polling is cancelled.
 * Unlike a fixed attempt cap, this continues past 90+ attempts as long
 * as `processedRows` keeps advancing.
 */
export async function runStallAwarePolling<T extends PollStatusSnapshot>(
  options: StallAwarePollingOptions<T>,
): Promise<StallAwarePollingResult<T>> {
  const {
    fetchStatus,
    onUpdate,
    intervalMs = POLL_INTERVAL_MS,
    stallTimeoutMs = STALL_TIMEOUT_MS,
    now = () => Date.now(),
    sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
    isCancelled = () => false,
  } = options;

  const tracker = createStallTracker(stallTimeoutMs, now);
  let attempts = 0;
  let lastSnapshot: T | null = null;

  while (!isCancelled()) {
    const snapshot = await fetchStatus();
    if (isCancelled()) {
      return { outcome: 'cancelled', attempts, lastSnapshot };
    }
    attempts += 1;
    lastSnapshot = snapshot;
    onUpdate?.(snapshot, attempts);

    if (snapshot.status === 'completed' || snapshot.status === 'failed') {
      return { outcome: snapshot.status, attempts, lastSnapshot };
    }

    const decision = tracker.record(snapshot.processedRows);
    if (decision.stalled) {
      return { outcome: 'stalled', attempts, lastSnapshot };
    }

    await sleep(intervalMs);
  }

  return { outcome: 'cancelled', attempts, lastSnapshot };
}
