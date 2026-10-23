/**
 * ============================================================
 * FILE: scripts/learning/select.ts
 * PURPOSE:
 *   Path-aware deterministic card selector for the Agent Learning
 *   System. It combines changed-path relevance with due dates and a
 *   bounded review cap, without invoking an LLM or reading the clock.
 * RESPONSIBILITIES:
 *   - Normalise repository-relative and absolute input paths.
 *   - Match card trigger paths by exact-file or directory prefix.
 *   - Rank relevant/due cards before other due cards and relevant-not-due cards.
 * ARCHITECTURE ROLE:
 *   Pure selection layer between deck.ts/schedule.ts and recall.ts.
 * KEY ELEMENTS:
 *   - SelectOptions, NormalizedPaths
 *   - normalizePaths(), isRelevant(), selectCards()
 * DEPENDENCIES:
 *   - node:path for path normalisation
 *   - deck.ts types and schedule.ts due predicate
 * DATA FLOW:
 *   Input: cards, optional changed paths, domain, clock and progress map.
 *   Output: ordered, deduplicated card list capped by limit.
 * CHANGE NOTES:
 *   - 2026-10-21: implemented for TOOL-LEARN-001 with deterministic
 *     due/relevance buckets and an explicit outside-repository warning.
 * AI AGENT NOTES:
 *   - Never let an absolute path outside the repository silently match.
 *   - `all` bypasses the cap; every other mode honors the default five.
 * ============================================================
 */

import { isAbsolute, normalize, relative, resolve, sep } from 'node:path';
import type { Domain, LearningCard } from './deck';
import { isDue, type CardProgress } from './schedule';

export const DEFAULT_SELECTION_LIMIT = 5;

export interface SelectOptions {
  paths?: string[];
  domain?: Domain;
  all?: boolean;
  limit?: number;
  now?: Date;
  progress?: Record<string, CardProgress>;
  repoRoot?: string;
}

export interface NormalizedPaths {
  paths: string[];
  warnings: string[];
}

function toPosixPath(value: string): string {
  return sep === '/' ? value : value.split(sep).join('/');
}

export function normalizePaths(input: string[], repoRoot = process.cwd()): NormalizedPaths {
  const root = resolve(repoRoot);
  const paths: string[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();

  for (const raw of input) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      continue;
    }

    const slashed = trimmed.replace(/\\/g, '/');
    let candidate: string;

    if (isAbsolute(slashed)) {
      const relativeToRoot = toPosixPath(relative(root, resolve(slashed)));
      if (
        relativeToRoot.length === 0 ||
        relativeToRoot === '..' ||
        relativeToRoot.startsWith('../')
      ) {
        warnings.push(`ignored path outside repository: ${trimmed}`);
        continue;
      }
      candidate = relativeToRoot;
    } else {
      candidate = toPosixPath(normalize(slashed));
      if (
        candidate === '.' ||
        candidate === '..' ||
        candidate.startsWith('../')
      ) {
        warnings.push(`ignored path outside repository: ${trimmed}`);
        continue;
      }
    }

    candidate = candidate.replace(/^\.\//, '').replace(/\/+$/, '');
    if (candidate.length === 0 || seen.has(candidate)) {
      continue;
    }
    seen.add(candidate);
    paths.push(candidate);
  }

  return { paths, warnings };
}

export function isRelevant(card: LearningCard, changedPaths: string[]): boolean {
  return card.paths.some((trigger) => {
    const prefix = trigger.replace(/\\/g, '/').replace(/\/+$/, '');
    return changedPaths.some(
      (changed) => changed === prefix || changed.startsWith(`${prefix}/`),
    );
  });
}

function dueRank(progress: CardProgress | undefined): number {
  if (!progress) {
    return 0;
  }
  const parsed = Date.parse(progress.nextDue);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function selectCards(cards: LearningCard[], options: SelectOptions = {}): LearningCard[] {
  const now = options.now ?? new Date();
  const progress = options.progress ?? {};
  const domainCards = options.domain
    ? cards.filter((card) => card.domain === options.domain)
    : [...cards];

  if (options.all) {
    return domainCards;
  }

  const changedPaths = normalizePaths(options.paths ?? [], options.repoRoot).paths;
  const deckOrder = new Map(cards.map((card, index) => [card.id, index]));

  const dueRelevant: LearningCard[] = [];
  const dueOther: LearningCard[] = [];
  const relevantNotDue: LearningCard[] = [];
  const seen = new Set<string>();

  for (const card of domainCards) {
    if (seen.has(card.id)) {
      continue;
    }
    seen.add(card.id);

    const relevant = isRelevant(card, changedPaths);
    const due = isDue(progress[card.id], now);

    if (due && relevant) {
      dueRelevant.push(card);
    } else if (due) {
      dueOther.push(card);
    } else if (relevant) {
      relevantNotDue.push(card);
    }
  }

  const byDueThenDeck = (left: LearningCard, right: LearningCard): number => {
    const dueDifference = dueRank(progress[left.id]) - dueRank(progress[right.id]);
    if (dueDifference !== 0) {
      return dueDifference;
    }
    return (deckOrder.get(left.id) ?? 0) - (deckOrder.get(right.id) ?? 0);
  };

  const selected = [
    ...dueRelevant.sort(byDueThenDeck),
    ...dueOther.sort(byDueThenDeck),
    ...relevantNotDue.sort(byDueThenDeck),
  ];

  return selected.slice(0, options.limit ?? DEFAULT_SELECTION_LIMIT);
}
