/**
 * ============================================================
 * FILE: scripts/learning/schedule.ts
 * PURPOSE:
 *   Pure spaced-review scheduler for the Agent Learning System.
 *   It converts a correct or incorrect answer into the next review
 *   date using the approved 1/3/7/14/30/60-day interval ladder.
 * RESPONSIBILITIES:
 *   - Define the persisted per-card progress shape.
 *   - Decide whether a card is due at an injected clock time.
 *   - Advance or reset progress without reading files or environment.
 * ARCHITECTURE ROLE:
 *   Pure leaf module consumed by select.ts and recall.ts.
 * KEY ELEMENTS:
 *   - REVIEW_INTERVALS_DAYS, CardProgress
 *   - isDue(), nextProgress(), addDays()
 * DEPENDENCIES:
 *   - None at runtime; dates are injected by callers.
 * DATA FLOW:
 *   Input: previous progress, correctness, current Date.
 *   Output: next progress with ISO-8601 timestamps.
 * CHANGE NOTES:
 *   - 2026-10-21: created for TOOL-LEARN-001. Incorrect answers are
 *     due immediately; correct answers use the next ladder interval.
 * AI AGENT NOTES:
 *   - Keep this module pure and deterministic; never call Date.now() here.
 *   - UTC arithmetic is intentional; review intervals are day counts, not
 *     wall-clock reminders.
 * ============================================================
 */

export const REVIEW_INTERVALS_DAYS = [1, 3, 7, 14, 30, 60] as const;

export interface CardProgress {
  attempts: number;
  correct: number;
  streak: number;
  lastResult: 'correct' | 'incorrect';
  lastReviewed: string;
  nextDue: string;
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

export function isDue(progress: CardProgress | undefined, now: Date): boolean {
  if (!progress) {
    return true;
  }
  const dueAt = Date.parse(progress.nextDue);
  return Number.isNaN(dueAt) || dueAt <= now.getTime();
}

export function nextProgress(
  previous: CardProgress | undefined,
  correct: boolean,
  now: Date,
): CardProgress {
  const attempts = (previous?.attempts ?? 0) + 1;
  const correctCount = (previous?.correct ?? 0) + (correct ? 1 : 0);
  const reviewedAt = now.toISOString();

  if (!correct) {
    return {
      attempts,
      correct: correctCount,
      streak: 0,
      lastResult: 'incorrect',
      lastReviewed: reviewedAt,
      nextDue: reviewedAt,
    };
  }

  const streak = Math.min((previous?.streak ?? 0) + 1, REVIEW_INTERVALS_DAYS.length);
  const intervalDays = REVIEW_INTERVALS_DAYS[streak - 1];
  return {
    attempts,
    correct: correctCount,
    streak,
    lastResult: 'correct',
    lastReviewed: reviewedAt,
    nextDue: addDays(now, intervalDays).toISOString(),
  };
}
