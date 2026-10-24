/**
 * ============================================================
 * FILE: scripts/learning/state.ts
 * PURPOSE:
 *   Shared, gitignored review-state store for the Agent Learning
 *   System. It owns the pending run, per-card progress and last-run
 *   summary so separate agent sessions see the same schedule.
 * RESPONSIBILITIES:
 *   - Create an empty versioned state document.
 *   - Load state, backing up a corrupt file instead of overwriting it.
 *   - Save via a temporary file and atomic rename.
 * ARCHITECTURE ROLE:
 *   Persistence adapter between recall.ts and the filesystem.
 * KEY ELEMENTS:
 *   - LearningState, PendingRun, LastRun
 *   - DEFAULT_STATE_PATH
 *   - createEmptyState(), loadState(), saveState()
 * DEPENDENCIES:
 *   - node:fs and node:path only
 * DATA FLOW:
 *   Input: a state path and an injected clock.
 *   Output: a validated in-memory state object or a persisted JSON file.
 * CHANGE NOTES:
 *   - 2026-10-21: implemented for TOOL-LEARN-001. Corrupt files are
 *     renamed to `state.corrupt-<timestamp>.json` before a fresh state
 *     is returned; writes use a `.tmp` file plus rename.
 * AI AGENT NOTES:
 *   - Never persist credentials, prompts, or raw user data here.
 *   - Never overwrite a corrupt state file; move it aside first.
 * ============================================================
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { CardProgress } from './schedule';

export interface PendingRun {
  runId: string;
  cardIds: string[];
  createdAt: string;
}

export interface LastRun {
  runId: string;
  at: string;
  total: number;
  correct: number;
}

export interface LearningState {
  version: 1;
  updatedAt: string;
  pending: PendingRun | null;
  cards: Record<string, CardProgress>;
  lastRun: LastRun | null;
}

export interface LoadStateOptions {
  statePath?: string;
  now?: Date;
  warn?: (message: string) => void;
}

export interface SaveStateOptions {
  statePath?: string;
  now?: Date;
}

export const DEFAULT_STATE_PATH = join('.learning', 'state.json');

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCardProgress(value: unknown): value is CardProgress {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.attempts === 'number' &&
    typeof value.correct === 'number' &&
    typeof value.streak === 'number' &&
    (value.lastResult === 'correct' || value.lastResult === 'incorrect') &&
    typeof value.lastReviewed === 'string' &&
    typeof value.nextDue === 'string'
  );
}

function isPendingRun(value: unknown): value is PendingRun {
  return (
    isRecord(value) &&
    typeof value.runId === 'string' &&
    Array.isArray(value.cardIds) &&
    value.cardIds.every((cardId) => typeof cardId === 'string') &&
    typeof value.createdAt === 'string'
  );
}

function isLastRun(value: unknown): value is LastRun {
  return (
    isRecord(value) &&
    typeof value.runId === 'string' &&
    typeof value.at === 'string' &&
    typeof value.total === 'number' &&
    typeof value.correct === 'number'
  );
}

function isLearningState(value: unknown): value is LearningState {
  if (!isRecord(value) || value.version !== 1 || typeof value.updatedAt !== 'string') {
    return false;
  }
  if (value.pending !== null && !isPendingRun(value.pending)) {
    return false;
  }
  if (value.lastRun !== null && !isLastRun(value.lastRun)) {
    return false;
  }
  if (!isRecord(value.cards)) {
    return false;
  }
  return Object.values(value.cards).every((progress) => isCardProgress(progress));
}

function corruptBackupPath(statePath: string, now: Date): string {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const base = statePath.endsWith('.json') ? statePath.slice(0, -'.json'.length) : statePath;
  return `${base}.corrupt-${stamp}.json`;
}

export function createEmptyState(now: Date = new Date()): LearningState {
  return {
    version: 1,
    updatedAt: now.toISOString(),
    pending: null,
    cards: {},
    lastRun: null,
  };
}

export function loadState(options: LoadStateOptions = {}): LearningState {
  const statePath = options.statePath ?? DEFAULT_STATE_PATH;
  const now = options.now ?? new Date();

  if (!existsSync(statePath)) {
    return createEmptyState(now);
  }

  try {
    const parsed: unknown = JSON.parse(readFileSync(statePath, 'utf8'));
    if (!isLearningState(parsed)) {
      throw new Error('state file has an unsupported shape or version');
    }
    return parsed;
  } catch (error) {
    const backupPath = corruptBackupPath(statePath, now);
    try {
      renameSync(statePath, backupPath);
    } catch (renameError) {
      const originalError = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Could not back up corrupt learning state at ${statePath}: ${
          renameError instanceof Error ? renameError.message : String(renameError)
        }. Original load error: ${originalError}`,
        { cause: renameError },
      );
    }
    options.warn?.(
      `Learning state was corrupt; moved it to ${backupPath} and started a fresh state.`,
    );
    return createEmptyState(now);
  }
}

export function saveState(state: LearningState, options: SaveStateOptions = {}): void {
  const statePath = options.statePath ?? DEFAULT_STATE_PATH;
  const now = options.now ?? new Date();
  state.updatedAt = now.toISOString();

  mkdirSync(dirname(statePath), { recursive: true });
  const temporaryPath = `${statePath}.tmp`;

  try {
    writeFileSync(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    renameSync(temporaryPath, statePath);
  } catch (error) {
    if (existsSync(temporaryPath)) {
      try {
        unlinkSync(temporaryPath);
      } catch {
        // Best-effort cleanup; the original write/rename error is more useful.
      }
    }
    throw error;
  }
}
