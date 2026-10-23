/**
 * ============================================================
 * FILE: scripts/learning/learning.test.ts
 * PURPOSE:
 *   Regression suite for the Agent Learning System deck, selector,
 *   scheduler, state store and CLI. Tests use node:test so the suite
 *   runs without adding a test framework.
 * RESPONSIBILITIES:
 *   - Prove the nine-card deck and its validation invariants.
 *   - Exercise path-aware selection, review scheduling and state recovery.
 *   - Exercise the CLI contract with an injected clock and temp state path.
 * ARCHITECTURE ROLE:
 *   Manual and implementation gate for scripts/learning; run by npm run learn:test.
 * KEY ELEMENTS:
 *   - Deck, selector, scheduler, state and CLI test groups
 * DEPENDENCIES:
 *   - node:test, node:assert/strict and the learning module
 * DATA FLOW:
 *   Input: synthetic cards, injected dates and temporary state directories.
 *   Output: assertions and a non-zero exit on failure.
 * CHANGE NOTES:
 *   - 2026-10-21: deck assertions added first (TDD RED).
 * AI AGENT NOTES:
 *   - Keep tests deterministic; inject dates and run IDs, never sleep.
 *   - Temporary state must live under the OS temp directory, never the repo.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DECK, validateDeck, type LearningCard } from './deck';
import { isRelevant, normalizePaths, selectCards } from './select';
import { isDue, nextProgress, REVIEW_INTERVALS_DAYS, type CardProgress } from './schedule';
import { createEmptyState, loadState, saveState } from './state';
import { runCheck, runCli, runStatus, runSubmit, type CliContext } from './recall';

function cloneDeck(): LearningCard[] {
  return DECK.map((card) => ({
    ...card,
    paths: [...card.paths],
    options: card.options.map((option) => ({ ...option })),
  }));
}

test('deck contains nine cards, three per domain', () => {
  assert.equal(DECK.length, 9);
  for (const domain of ['security', 'spatial', 'workflow'] as const) {
    assert.equal(DECK.filter((card) => card.domain === domain).length, 3);
  }
});

test('deck card IDs and option IDs are unique, and every correct answer exists', () => {
  assert.equal(new Set(DECK.map((card) => card.id)).size, DECK.length);
  for (const card of DECK) {
    assert.ok(card.options.length >= 3 && card.options.length <= 4, card.id);
    assert.equal(new Set(card.options.map((option) => option.id)).size, card.options.length, card.id);
    assert.ok(card.options.some((option) => option.id === card.correct), card.id);
    assert.ok(card.paths.length > 0, card.id);
  }
});

test('deck validation accepts the canonical deck and its source paths', () => {
  assert.doesNotThrow(() => validateDeck());
});

test('deck validation rejects duplicate card IDs', () => {
  const cards = cloneDeck();
  cards[1] = { ...cards[1], id: cards[0].id };
  assert.throws(() => validateDeck(cards), /duplicate card id/i);
});

test('deck validation rejects a wrong domain count', () => {
  const cards = cloneDeck();
  const spatialIndex = cards.findIndex((card) => card.domain === 'spatial');
  cards[spatialIndex] = { ...cards[spatialIndex], domain: 'security' };
  assert.throws(() => validateDeck(cards), /security.*3|3.*security/i);
});

test('deck validation rejects a missing primary source', () => {
  const cards = cloneDeck();
  cards[0] = { ...cards[0], source: 'docs/does-not-exist.md' };
  assert.throws(() => validateDeck(cards), /source/i);
});

test('deck validation rejects a correct option that is absent', () => {
  const cards = cloneDeck();
  cards[0] = {
    ...cards[0],
    options: cards[0].options.slice(0, 3).map((option, index) => ({
      ...option,
      id: (['a', 'b', 'c'] as const)[index],
    })),
    correct: 'd',
  };
  assert.throws(() => validateDeck(cards), /correct/i);
});

test('deck validation rejects duplicate option IDs', () => {
  const cards = cloneDeck();
  cards[0] = {
    ...cards[0],
    options: cards[0].options.map((option, index) => ({
      ...option,
      id: index === 1 ? cards[0].options[0].id : option.id,
    })),
  };
  assert.throws(() => validateDeck(cards), /duplicate option/i);
});

test('deck validation rejects empty trigger paths', () => {
  const cards = cloneDeck();
  cards[0] = { ...cards[0], paths: [] };
  assert.throws(() => validateDeck(cards), /paths/i);
});

const NOW = new Date('2026-10-21T12:00:00.000Z');

function futureProgress(nextDue: string): CardProgress {
  return {
    attempts: 1,
    correct: 1,
    streak: 1,
    lastResult: 'correct',
    lastReviewed: '2026-10-21T00:00:00.000Z',
    nextDue,
  };
}

test('selector returns the whole deck with --all', () => {
  assert.equal(selectCards(DECK, { all: true, now: NOW }).length, 9);
});

test('selector filters by domain before applying --all', () => {
  const selected = selectCards(DECK, { all: true, domain: 'security', now: NOW });
  assert.equal(selected.length, 3);
  assert.ok(selected.every((card) => card.domain === 'security'));
});

test('selector caps ordinary checks at five and honors a smaller limit', () => {
  const defaultSelection = selectCards(DECK, { paths: ['server.ts'], now: NOW });
  assert.equal(defaultSelection.length, 5);
  assert.ok(defaultSelection.every((card) => card.paths.includes('server.ts')));

  const limited = selectCards(DECK, { paths: ['server.ts'], now: NOW, limit: 2 });
  assert.equal(limited.length, 2);
});

test('selector lets --all bypass the cap', () => {
  assert.equal(selectCards(DECK, { all: true, limit: 2, now: NOW }).length, 9);
});

test('selector matches exact files and directory prefixes', () => {
  const rules = selectCards(DECK, { paths: ['firestore.rules'], now: NOW });
  assert.ok(rules.some((card) => card.id === 'tenant-isolation-triangle'));
  assert.ok(rules.some((card) => card.id === 'role-escalation-write'));

  const mapPage = selectCards(DECK, { paths: ['src/pages/app/MapPage.tsx'], now: NOW });
  assert.ok(mapPage.some((card) => card.id === 'coordinate-order'));
  assert.ok(mapPage.some((card) => card.id === 'tenant-isolation-triangle'));
});

test('isRelevant returns false for an unrelated path and true for a directory prefix', () => {
  const card = cardById('vite-secret-boundary');
  assert.equal(isRelevant(card, ['docs/README.md']), false);
  assert.equal(isRelevant(card, ['src/pages/app/MapPage.tsx']), true);
});

test('selector puts due cards before non-due cards', () => {
  const future = '2026-10-30T00:00:00.000Z';
  const progress = Object.fromEntries(
    DECK.map((card) => [card.id, futureProgress(future)]),
  ) as Record<string, CardProgress>;
  delete progress['vite-secret-boundary'];

  const selected = selectCards(DECK, { now: NOW, progress, limit: 1 });
  assert.deepEqual(selected.map((card) => card.id), ['vite-secret-boundary']);
});

test('selector includes relevant cards that are not due yet', () => {
  const future = '2026-10-30T00:00:00.000Z';
  const progress = Object.fromEntries(
    DECK.map((card) => [card.id, futureProgress(future)]),
  ) as Record<string, CardProgress>;

  const selected = selectCards(DECK, {
    paths: ['src/pages/app/MapPage.tsx'],
    now: NOW,
    progress,
  });
  assert.ok(selected.some((card) => card.id === 'coordinate-order'));
});

test('selector never duplicates a card', () => {
  const selected = selectCards(DECK, {
    paths: ['server.ts', 'src/', 'firestore.rules'],
    now: NOW,
    limit: 9,
  });
  assert.equal(new Set(selected.map((card) => card.id)).size, selected.length);
});

test('normalizePaths handles relative, Windows-style and absolute in-repo paths', () => {
  const repoRoot = process.cwd();
  const normalized = normalizePaths(
    [
      './src/pages/app/MapPage.tsx',
      'src\\services\\SpatialComputationService.ts',
      join(repoRoot, 'server.ts'),
    ],
    repoRoot,
  );

  assert.deepEqual(normalized.paths, [
    'src/pages/app/MapPage.tsx',
    'src/services/SpatialComputationService.ts',
    'server.ts',
  ]);
  assert.deepEqual(normalized.warnings, []);
});

test('normalizePaths warns and drops paths outside the repository', () => {
  const outsideAbsolute = join(tmpdir(), 'capewise-outside-learning.ts');
  const normalized = normalizePaths([outsideAbsolute, '../escape.ts'], process.cwd());

  assert.deepEqual(normalized.paths, []);
  assert.equal(normalized.warnings.length, 2);
});

const DAY_MS = 24 * 60 * 60 * 1000;

test('scheduler advances through 1/3/7/14/30/60 days and caps at sixty', () => {
  const start = new Date('2026-10-21T08:00:00.000Z');
  let progress = nextProgress(undefined, true, start);

  assert.equal(progress.streak, 1);
  assert.equal(progress.attempts, 1);
  assert.equal(progress.correct, 1);
  assert.equal(progress.nextDue, new Date(start.getTime() + DAY_MS).toISOString());

  for (let streak = 2; streak <= REVIEW_INTERVALS_DAYS.length; streak += 1) {
    const reviewedAt = new Date(start.getTime() + streak * DAY_MS);
    progress = nextProgress(progress, true, reviewedAt);
    assert.equal(progress.streak, streak);
    assert.equal(
      progress.nextDue,
      new Date(reviewedAt.getTime() + REVIEW_INTERVALS_DAYS[streak - 1] * DAY_MS).toISOString(),
    );
  }

  const seventhReview = new Date(start.getTime() + 7 * DAY_MS);
  const capped = nextProgress(progress, true, seventhReview);
  assert.equal(capped.streak, 6);
  assert.equal(
    capped.nextDue,
    new Date(seventhReview.getTime() + 60 * DAY_MS).toISOString(),
  );
});

test('scheduler makes an incorrect card due immediately and resets its streak', () => {
  const start = new Date('2026-10-21T08:00:00.000Z');
  let progress = nextProgress(undefined, true, start);
  progress = nextProgress(progress, true, new Date(start.getTime() + DAY_MS));

  const wrongAt = new Date('2026-10-25T08:00:00.000Z');
  const missed = nextProgress(progress, false, wrongAt);

  assert.equal(missed.streak, 0);
  assert.equal(missed.lastResult, 'incorrect');
  assert.equal(missed.nextDue, wrongAt.toISOString());
  assert.equal(missed.attempts, 3);
  assert.equal(missed.correct, 2);
});

test('isDue treats missing, malformed and past dates as due', () => {
  const now = new Date('2026-10-21T12:00:00.000Z');
  assert.equal(isDue(undefined, now), true);
  assert.equal(isDue(futureProgress('2026-10-30T00:00:00.000Z'), now), false);
  assert.equal(isDue(futureProgress('2026-10-20T00:00:00.000Z'), now), true);
  assert.equal(isDue(futureProgress('not-a-date'), now), true);
});

test('createEmptyState returns the versioned empty shape', () => {
  const now = new Date('2026-10-21T12:00:00.000Z');
  assert.deepEqual(createEmptyState(now), {
    version: 1,
    updatedAt: now.toISOString(),
    pending: null,
    cards: {},
    lastRun: null,
  });
});

test('saveState and loadState round-trip through an atomic file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'capewise-learning-state-'));
  const statePath = join(dir, 'state.json');
  try {
    const t0 = new Date('2026-10-21T12:00:00.000Z');
    const t1 = new Date('2026-10-21T13:00:00.000Z');
    const state = createEmptyState(t0);
    state.cards['vite-secret-boundary'] = nextProgress(undefined, true, t0);
    state.pending = {
      runId: 'run-1',
      cardIds: ['vite-secret-boundary'],
      createdAt: t0.toISOString(),
    };

    saveState(state, { statePath, now: t1 });

    assert.ok(existsSync(statePath));
    assert.ok(!existsSync(`${statePath}.tmp`));

    const loaded = loadState({ statePath, now: t1 });
    assert.equal(loaded.version, 1);
    assert.equal(loaded.updatedAt, t1.toISOString());
    assert.equal(loaded.pending?.runId, 'run-1');
    assert.equal(loaded.cards['vite-secret-boundary'].streak, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadState returns a fresh empty state when the file is missing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'capewise-learning-missing-'));
  try {
    const now = new Date('2026-10-21T12:00:00.000Z');
    const state = loadState({ statePath: join(dir, 'missing.json'), now });
    assert.equal(state.updatedAt, now.toISOString());
    assert.equal(state.pending, null);
    assert.deepEqual(state.cards, {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadState backs up a corrupt file instead of overwriting it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'capewise-learning-corrupt-'));
  const statePath = join(dir, 'state.json');
  try {
    writeFileSync(statePath, '{not valid json', 'utf8');
    const warnings: string[] = [];
    const now = new Date('2026-10-21T12:00:00.000Z');

    const state = loadState({
      statePath,
      now,
      warn: (message) => warnings.push(message),
    });

    assert.equal(state.pending, null);
    assert.deepEqual(state.cards, {});
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /corrupt|backup/i);
    assert.equal(existsSync(statePath), false);

    const backups = readdirSync(dir).filter((name) => name.startsWith('state.corrupt-'));
    assert.equal(backups.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const CLI_NOW = new Date('2026-10-21T12:00:00.000Z');

interface TestHarness {
  ctx: CliContext;
  out: string[];
  err: string[];
  statePath: string;
  dir: string;
}

function makeHarness(runIds: string[] = ['run-1', 'run-2', 'run-3']): TestHarness {
  const dir = mkdtempSync(join(tmpdir(), 'capewise-learning-cli-'));
  const out: string[] = [];
  const err: string[] = [];
  const queue = [...runIds];
  const statePath = join(dir, 'state.json');
  return {
    dir,
    statePath,
    out,
    err,
    ctx: {
      cwd: process.cwd(),
      now: CLI_NOW,
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
      statePath,
      newRunId: () => queue.shift() ?? 'run-fallback',
    },
  };
}

function cleanup(harness: TestHarness): void {
  rmSync(harness.dir, { recursive: true, force: true });
}

function cardById(id: string): LearningCard {
  const card = DECK.find((candidate) => candidate.id === id);
  if (!card) {
    throw new Error(`Unknown test card: ${id}`);
  }
  return card;
}

function answersFor(ids: string[], overrides: Record<string, string> = {}): string {
  return ids
    .map((id) => `${id}=${overrides[id] ?? cardById(id).correct}`)
    .join(',');
}

test('check creates a pending run and does not reveal answers', (t) => {
  const harness = makeHarness(['run-1']);
  t.after(() => cleanup(harness));

  assert.equal(runCheck([], harness.ctx), 0);
  const output = harness.out.join('\n');
  assert.match(output, /Run: run-1/);
  assert.doesNotMatch(output, /Explanation:/);
  assert.doesNotMatch(output, /Source:/);
  assert.doesNotMatch(output, /Evidence:/);

  const state = loadState({ statePath: harness.statePath });
  assert.equal(state.pending?.runId, 'run-1');
  assert.equal(state.pending?.cardIds.length, 5);
});

test('check --all selects nine cards and --domain limits the deck', (t) => {
  const harness = makeHarness(['run-1', 'run-2']);
  t.after(() => cleanup(harness));

  assert.equal(runCheck(['--all'], harness.ctx), 0);
  assert.equal(loadState({ statePath: harness.statePath }).pending?.cardIds.length, 9);

  assert.equal(runCheck(['--all', '--domain', 'security'], harness.ctx), 0);
  assert.equal(loadState({ statePath: harness.statePath }).pending?.cardIds.length, 3);
});

test('check --paths server.ts caps a path-aware run at five cards', (t) => {
  const harness = makeHarness(['run-1']);
  t.after(() => cleanup(harness));

  assert.equal(runCheck(['--paths', 'server.ts'], harness.ctx), 0);
  const pending = loadState({ statePath: harness.statePath }).pending;
  assert.equal(pending?.cardIds.length, 5);
  assert.ok(pending?.cardIds.every((id) => cardById(id).paths.includes('server.ts')));
});

test('submit grades correct answers, advances state and exits zero', (t) => {
  const harness = makeHarness(['run-1']);
  t.after(() => cleanup(harness));

  assert.equal(runCheck(['--all'], harness.ctx), 0);
  const pending = loadState({ statePath: harness.statePath }).pending;
  assert.ok(pending);
  const answers = answersFor(pending.cardIds);

  assert.equal(runSubmit(['--run', 'run-1', '--answers', answers], harness.ctx), 0);
  const output = harness.out.join('\n');
  assert.match(output, /Result: 9\/9 correct/);
  assert.match(output, /Explanation:/);
  assert.match(output, /Source:/);
  assert.match(output, /Evidence:/);

  const state = loadState({ statePath: harness.statePath });
  assert.equal(state.pending, null);
  assert.equal(state.lastRun?.total, 9);
  assert.equal(state.lastRun?.correct, 9);
  assert.ok(state.cards['vite-secret-boundary'].nextDue > CLI_NOW.toISOString());
  assert.equal(state.cards['vite-secret-boundary'].streak, 1);
});

test('submit makes an incorrect card due immediately and exits two', (t) => {
  const harness = makeHarness(['run-1']);
  t.after(() => cleanup(harness));

  assert.equal(runCheck(['--paths', 'firestore.rules'], harness.ctx), 0);
  const pending = loadState({ statePath: harness.statePath }).pending;
  assert.ok(pending);
  const first = cardById(pending.cardIds[0]);
  const wrongOption = first.options.find((option) => option.id !== first.correct)?.id;
  assert.ok(wrongOption);
  const answers = answersFor(pending.cardIds, { [first.id]: wrongOption });

  assert.equal(runSubmit(['--run', 'run-1', '--answers', answers], harness.ctx), 2);
  const state = loadState({ statePath: harness.statePath });
  assert.equal(state.pending, null);
  assert.equal(state.cards[first.id].streak, 0);
  assert.equal(state.cards[first.id].nextDue, CLI_NOW.toISOString());
  assert.equal(state.lastRun?.correct, pending.cardIds.length - 1);
});

test('submit rejects incomplete, unknown, malformed and duplicate answers without changing state', (t) => {
  const harness = makeHarness(['run-1']);
  t.after(() => cleanup(harness));

  assert.equal(runCheck(['--paths', 'firestore.rules'], harness.ctx), 0);
  const pending = loadState({ statePath: harness.statePath }).pending;
  assert.ok(pending);
  const first = pending.cardIds[0];

  assert.equal(
    runSubmit(['--run', 'run-1', '--answers', answersFor([first])], harness.ctx),
    1,
  );
  assert.match(harness.err.join('\n'), /Missing answer/i);

  assert.equal(
    runSubmit(
      ['--run', 'run-1', '--answers', `${answersFor([first])},not-a-card=a`],
      harness.ctx,
    ),
    1,
  );
  assert.match(harness.err.join('\n'), /Unknown card/i);

  assert.equal(runSubmit(['--run', 'run-1', '--answers', `${first}=z`], harness.ctx), 1);
  assert.match(harness.err.join('\n'), /Invalid option/i);

  assert.equal(
    runSubmit(['--run', 'run-1', '--answers', `${first}=a,${first}=b`], harness.ctx),
    1,
  );
  assert.match(harness.err.join('\n'), /Duplicate answer/i);

  const state = loadState({ statePath: harness.statePath });
  assert.equal(state.pending?.runId, 'run-1');
  assert.deepEqual(state.cards, {});
});

test('submit rejects a stale run id and keeps the current pending run', (t) => {
  const harness = makeHarness(['run-1', 'run-2']);
  t.after(() => cleanup(harness));

  assert.equal(runCheck(['--all'], harness.ctx), 0);
  assert.equal(runCheck(['--all'], harness.ctx), 0);
  const pending = loadState({ statePath: harness.statePath }).pending;
  assert.ok(pending);
  assert.equal(pending.runId, 'run-2');

  assert.equal(
    runSubmit(
      ['--run', 'run-1', '--answers', answersFor(pending.cardIds)],
      harness.ctx,
    ),
    1,
  );
  assert.match(harness.err.join('\n'), /not the pending run/i);
  assert.equal(loadState({ statePath: harness.statePath }).pending?.runId, 'run-2');
});

test('status reports empty, populated and pending state', (t) => {
  const harness = makeHarness(['run-1']);
  t.after(() => cleanup(harness));

  assert.equal(runStatus([], harness.ctx), 0);
  assert.match(harness.out.join('\n'), /Cards: 9/);
  assert.match(harness.out.join('\n'), /Due now: 9/);
  assert.match(harness.out.join('\n'), /Accuracy: n\/a/);
  assert.match(harness.out.join('\n'), /Last run: none/);

  assert.equal(runCheck(['--all'], harness.ctx), 0);
  harness.out.length = 0;
  assert.equal(runStatus([], harness.ctx), 0);
  assert.match(harness.out.join('\n'), /Pending run: run-1/);

  const pending = loadState({ statePath: harness.statePath }).pending;
  assert.ok(pending);
  harness.out.length = 0;
  assert.equal(
    runSubmit(
      ['--run', 'run-1', '--answers', answersFor(pending.cardIds)],
      harness.ctx,
    ),
    0,
  );
  harness.out.length = 0;
  assert.equal(runStatus([], harness.ctx), 0);
  const output = harness.out.join('\n');
  assert.match(output, /Accuracy: 9\/9 \(100%\)/);
  assert.match(output, /Last run: .*9\/9/);
  assert.match(output, /security:/);
});

test('check returns cleanly when no cards are due or relevant', (t) => {
  const harness = makeHarness(['run-1']);
  t.after(() => cleanup(harness));

  const state = createEmptyState(CLI_NOW);
  for (const card of DECK) {
    state.cards[card.id] = futureProgress('2026-11-01T00:00:00.000Z');
  }
  saveState(state, { statePath: harness.statePath, now: CLI_NOW });

  assert.equal(runCheck([], harness.ctx), 0);
  assert.match(harness.out.join('\n'), /No cards are due or relevant/);
  assert.equal(loadState({ statePath: harness.statePath }).pending, null);
});

test('cli rejects invalid flags, unknown commands and submit without a pending run', (t) => {
  const harness = makeHarness();
  t.after(() => cleanup(harness));

  assert.equal(runCheck(['--domain', 'unknown'], harness.ctx), 1);
  assert.match(harness.err.join('\n'), /domain/i);
  assert.equal(runCheck(['--limit', '0'], harness.ctx), 1);
  assert.equal(runCheck(['--nope'], harness.ctx), 1);
  assert.equal(runSubmit(['--run', 'run-x', '--answers', 'x=a'], harness.ctx), 1);
  assert.match(harness.err.join('\n'), /No pending learning run/i);
  assert.equal(runCli(['bogus'], harness.ctx), 1);
  assert.match(harness.err.join('\n'), /Usage:/);
});
