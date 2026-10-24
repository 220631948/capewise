/**
 * ============================================================
 * FILE: scripts/learning/recall.ts
 * PURPOSE:
 *   Command-line surface for the Agent Learning System. It exposes
 *   `check`, `submit` and `status` commands over the deterministic
 *   deck, selector, scheduler and shared state store.
 * RESPONSIBILITIES:
 *   - Parse the small CLI flag set without a dependency.
 *   - Create a pending run, validate answers, grade and persist progress.
 *   - Keep answers hidden until a valid submission is accepted.
 * ARCHITECTURE ROLE:
 *   Composition root for scripts/learning; invoked by npm scripts.
 * KEY ELEMENTS:
 *   - CliContext
 *   - runCheck(), runSubmit(), runStatus(), runCli()
 * DEPENDENCIES:
 *   - deck.ts, select.ts, schedule.ts and state.ts
 *   - node:crypto, node:path and node:url for run IDs and direct-run detection
 * DATA FLOW:
 *   Input: argv, cwd, clock and optional state path.
 *   Output: stdout/stderr text and process exit codes 0/1/2.
 * CHANGE NOTES:
 *   - 2026-10-21: implemented for TOOL-LEARN-001. Validation happens
 *     before any state mutation; a failed submit leaves the pending run
 *     intact so the agent can retry.
 * AI AGENT NOTES:
 *   - Never print explanations or correct options during `check`.
 *   - Validate every answer before mutating state.
 *   - Keep exit codes stable: 0 success, 1 usage/validation, 2 wrong answers.
 * ============================================================
 */

import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DECK, validateDeck, type Domain, type LearningCard, type OptionId } from './deck';
import { normalizePaths, selectCards } from './select';
import { isDue, nextProgress } from './schedule';
import { loadState, saveState, type LearningState } from './state';

export interface CliContext {
  cwd: string;
  now: Date;
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  statePath?: string;
  newRunId?: () => string;
}

interface ParsedFlags {
  values: Record<string, string>;
  booleans: Set<string>;
  errors: string[];
}

const DOMAINS: Domain[] = ['security', 'spatial', 'workflow'];

const USAGE = [
  'Usage:',
  '  npm run learn:check -- [--paths "server.ts,docs/" | --all] [--domain security|spatial|workflow] [--limit N]',
  '  npm run learn:submit -- --run <run-id> --answers "card-id=a,card-id=b"',
  '  npm run learn:status',
].join('\n');

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function createRunId(now: Date): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, '');
  return `${stamp}-${randomBytes(3).toString('hex')}`;
}

function fail(ctx: CliContext, errors: string[], showUsage: boolean): number {
  for (const error of errors) {
    ctx.stderr(`Error: ${error}`);
  }
  if (showUsage) {
    ctx.stderr(USAGE);
  }
  return 1;
}

function parseFlags(argv: string[], booleanFlags: readonly string[] = []): ParsedFlags {
  const values: Record<string, string> = {};
  const booleans = new Set<string>();
  const errors: string[] = [];
  const allowedBooleans = new Set(booleanFlags);

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!argument.startsWith('--')) {
      errors.push(`Unexpected argument: ${argument}`);
      continue;
    }

    const body = argument.slice(2);
    if (body.length === 0) {
      errors.push('Invalid option: --');
      continue;
    }

    const equalsAt = body.indexOf('=');
    if (equalsAt >= 0) {
      const name = body.slice(0, equalsAt);
      const value = body.slice(equalsAt + 1);
      if (allowedBooleans.has(name)) {
        if (value === 'true' || value === '1') {
          booleans.add(name);
        } else {
          errors.push(`Option --${name} does not take a value.`);
        }
      } else if (name === 'paths' && values.paths) {
        values.paths = `${values.paths},${value}`;
      } else {
        values[name] = value;
      }
      continue;
    }

    if (allowedBooleans.has(body)) {
      booleans.add(body);
      continue;
    }

    const next = argv[index + 1];
    if (!next || next.startsWith('--')) {
      errors.push(`Missing value for --${body}.`);
      continue;
    }

    if (body === 'paths' && values.paths) {
      values.paths = `${values.paths},${next}`;
    } else {
      values[body] = next;
    }
    index += 1;
  }

  return { values, booleans, errors };
}

function validateFlags(
  parsed: ParsedFlags,
  allowedValues: readonly string[],
  allowedBooleans: readonly string[],
): string[] {
  const errors = [...parsed.errors];
  for (const name of Object.keys(parsed.values)) {
    if (!allowedValues.includes(name)) {
      errors.push(`Unknown option: --${name}`);
    }
  }
  for (const name of parsed.booleans) {
    if (!allowedBooleans.includes(name)) {
      errors.push(`Unknown option: --${name}`);
    }
  }
  return errors;
}

function deckProblem(ctx: CliContext): string | null {
  try {
    validateDeck(DECK, ctx.cwd);
    return null;
  } catch (error) {
    return toMessage(error);
  }
}

function parseDomain(value: string): Domain | null {
  return DOMAINS.includes(value as Domain) ? (value as Domain) : null;
}

function parseLimit(value: string): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function printCard(ctx: CliContext, card: LearningCard, index: number): void {
  ctx.stdout(`${index + 1}. [${card.domain}] ${card.title}`);
  ctx.stdout(`   ${card.question}`);
  for (const option of card.options) {
    ctx.stdout(`   ${option.id}) ${option.text}`);
  }
  ctx.stdout('');
}

function printResult(
  ctx: CliContext,
  card: LearningCard,
  correct: boolean,
  index: number,
): void {
  const verdict = correct ? 'CORRECT' : `INCORRECT (correct: ${card.correct})`;
  ctx.stdout(`${index + 1}. [${card.domain}] ${card.title} — ${verdict}`);
  ctx.stdout(`   Explanation: ${card.explanation}`);
  ctx.stdout(`   Source: ${card.source}`);
  ctx.stdout(`   Evidence: ${card.evidence}`);
  ctx.stdout(`   Failure: ${card.failure}`);
  ctx.stdout('');
}

export function runCheck(argv: string[], ctx: CliContext): number {
  const parsed = parseFlags(argv, ['all']);
  const flagErrors = validateFlags(parsed, ['paths', 'domain', 'limit'], ['all']);
  if (flagErrors.length > 0) {
    return fail(ctx, flagErrors, true);
  }

  const invalidDeck = deckProblem(ctx);
  if (invalidDeck) {
    return fail(ctx, [invalidDeck], false);
  }

  const domainValue = parsed.values.domain;
  const domain = domainValue ? parseDomain(domainValue) : undefined;
  if (domainValue && !domain) {
    return fail(
      ctx,
      [`Invalid domain: ${domainValue}. Expected security, spatial or workflow.`],
      true,
    );
  }

  const limitValue = parsed.values.limit;
  const limit = limitValue ? parseLimit(limitValue) : undefined;
  if (limitValue && limit === null) {
    return fail(ctx, [`Invalid limit: ${limitValue}. Expected a positive integer.`], true);
  }

  const rawPaths = parsed.values.paths
    ? parsed.values.paths.split(',').map((path) => path.trim()).filter(Boolean)
    : [];
  const normalized = normalizePaths(rawPaths, ctx.cwd);
  for (const warning of normalized.warnings) {
    ctx.stderr(`Warning: ${warning}`);
  }

  let state: LearningState;
  try {
    state = loadState({
      statePath: ctx.statePath,
      now: ctx.now,
      warn: (message) => ctx.stderr(`Warning: ${message}`),
    });
  } catch (error) {
    return fail(ctx, [toMessage(error)], false);
  }

  const selected = selectCards(DECK, {
    paths: normalized.paths,
    domain: domain ?? undefined,
    all: parsed.booleans.has('all'),
    limit: limit ?? undefined,
    now: ctx.now,
    progress: state.cards,
    repoRoot: ctx.cwd,
  });

  if (selected.length === 0) {
    ctx.stdout('No cards are due or relevant. Nothing to review.');
    return 0;
  }

  const runId = ctx.newRunId?.() ?? createRunId(ctx.now);
  state.pending = {
    runId,
    cardIds: selected.map((card) => card.id),
    createdAt: ctx.now.toISOString(),
  };

  try {
    saveState(state, { statePath: ctx.statePath, now: ctx.now });
  } catch (error) {
    return fail(ctx, [toMessage(error)], false);
  }

  ctx.stdout(`Run: ${runId}`);
  ctx.stdout(`Selected: ${selected.length} card(s)`);
  ctx.stdout('');
  selected.forEach((card, index) => printCard(ctx, card, index));
  ctx.stdout('Submit with:');
  ctx.stdout(
    `  npm run learn:submit -- --run ${runId} --answers "card-id=a,card-id=b"`,
  );
  return 0;
}

export function runSubmit(argv: string[], ctx: CliContext): number {
  const parsed = parseFlags(argv);
  const flagErrors = validateFlags(parsed, ['run', 'answers'], []);
  if (flagErrors.length > 0) {
    return fail(ctx, flagErrors, true);
  }

  const runId = parsed.values.run;
  const answerText = parsed.values.answers;
  if (!runId) {
    return fail(ctx, ['Missing --run.'], true);
  }
  if (!answerText) {
    return fail(ctx, ['Missing --answers.'], true);
  }

  const invalidDeck = deckProblem(ctx);
  if (invalidDeck) {
    return fail(ctx, [invalidDeck], false);
  }

  let state: LearningState;
  try {
    state = loadState({
      statePath: ctx.statePath,
      now: ctx.now,
      warn: (message) => ctx.stderr(`Warning: ${message}`),
    });
  } catch (error) {
    return fail(ctx, [toMessage(error)], false);
  }

  if (!state.pending) {
    return fail(
      ctx,
      ['No pending learning run. Start one with npm run learn:check.'],
      false,
    );
  }
  if (state.pending.runId !== runId) {
    return fail(
      ctx,
      [`Run "${runId}" is not the pending run. Start a new check.`],
      false,
    );
  }

  const pending = state.pending;
  const expected = new Set(pending.cardIds);
  const answers = new Map<string, OptionId>();
  const answerErrors: string[] = [];

  for (const rawEntry of answerText.split(',')) {
    const entry = rawEntry.trim();
    if (entry.length === 0) {
      continue;
    }
    const equalsAt = entry.indexOf('=');
    if (equalsAt < 0) {
      answerErrors.push(`Invalid answer entry "${entry}"; expected card-id=option.`);
      continue;
    }
    const cardId = entry.slice(0, equalsAt).trim();
    const optionId = entry.slice(equalsAt + 1).trim();
    if (!cardId || !optionId) {
      answerErrors.push(`Invalid answer entry "${entry}"; expected card-id=option.`);
      continue;
    }
    if (answers.has(cardId)) {
      answerErrors.push(`Duplicate answer for card: ${cardId}.`);
      continue;
    }

    const card = DECK.find((candidate) => candidate.id === cardId);
    if (!card) {
      answerErrors.push(`Unknown card in answers: ${cardId}.`);
      continue;
    }
    if (!card.options.some((option) => option.id === optionId)) {
      answerErrors.push(`Invalid option for card ${cardId}: ${optionId}.`);
      continue;
    }
    if (!expected.has(cardId)) {
      answerErrors.push(`Unknown card in answers: ${cardId}.`);
      continue;
    }
    answers.set(cardId, optionId as OptionId);
  }

  for (const cardId of pending.cardIds) {
    if (!answers.has(cardId)) {
      answerErrors.push(`Missing answer for card: ${cardId}.`);
    }
  }

  if (answerErrors.length > 0) {
    return fail(ctx, answerErrors, false);
  }

  const results: { card: LearningCard; correct: boolean }[] = [];
  for (const cardId of pending.cardIds) {
    const card = DECK.find((candidate) => candidate.id === cardId);
    if (!card) {
      return fail(ctx, [`Deck no longer contains pending card: ${cardId}.`], false);
    }
    const chosen = answers.get(cardId);
    if (!chosen) {
      return fail(ctx, [`Missing answer for card: ${cardId}.`], false);
    }
    const correct = chosen === card.correct;
    state.cards[cardId] = nextProgress(state.cards[cardId], correct, ctx.now);
    results.push({ card, correct });
  }

  const correctCount = results.filter((result) => result.correct).length;
  state.pending = null;
  state.lastRun = {
    runId,
    at: ctx.now.toISOString(),
    total: results.length,
    correct: correctCount,
  };

  try {
    saveState(state, { statePath: ctx.statePath, now: ctx.now });
  } catch (error) {
    return fail(ctx, [toMessage(error)], false);
  }

  results.forEach((result, index) => {
    printResult(ctx, result.card, result.correct, index);
  });
  ctx.stdout(`Result: ${correctCount}/${results.length} correct. State updated.`);
  return correctCount === results.length ? 0 : 2;
}

export function runStatus(argv: string[], ctx: CliContext): number {
  const parsed = parseFlags(argv);
  const flagErrors = validateFlags(parsed, [], []);
  if (flagErrors.length > 0) {
    return fail(ctx, flagErrors, true);
  }

  const invalidDeck = deckProblem(ctx);
  if (invalidDeck) {
    return fail(ctx, [invalidDeck], false);
  }

  let state: LearningState;
  try {
    state = loadState({
      statePath: ctx.statePath,
      now: ctx.now,
      warn: (message) => ctx.stderr(`Warning: ${message}`),
    });
  } catch (error) {
    return fail(ctx, [toMessage(error)], false);
  }

  let dueTotal = 0;
  let overdueTotal = 0;
  const domainLines: string[] = [];

  for (const domain of DOMAINS) {
    const cards = DECK.filter((card) => card.domain === domain);
    let due = 0;
    for (const card of cards) {
      const progress = state.cards[card.id];
      if (isDue(progress, ctx.now)) {
        due += 1;
        dueTotal += 1;
      }
      if (progress && Date.parse(progress.nextDue) < ctx.now.getTime()) {
        overdueTotal += 1;
      }
    }
    domainLines.push(`  ${domain}: ${cards.length} cards, ${due} due`);
  }

  const attempts = Object.values(state.cards).reduce(
    (total, progress) => total + progress.attempts,
    0,
  );
  const correct = Object.values(state.cards).reduce(
    (total, progress) => total + progress.correct,
    0,
  );
  const accuracy =
    attempts === 0 ? 'n/a' : `${correct}/${attempts} (${Math.round((correct / attempts) * 100)}%)`;
  const lastRun = state.lastRun
    ? `${state.lastRun.at} (${state.lastRun.correct}/${state.lastRun.total})`
    : 'none';

  ctx.stdout('Learning status');
  ctx.stdout(`Cards: ${DECK.length}`);
  ctx.stdout(`Due now: ${dueTotal}`);
  ctx.stdout(`Overdue: ${overdueTotal}`);
  ctx.stdout(`Accuracy: ${accuracy}`);
  ctx.stdout(`Last run: ${lastRun}`);
  if (state.pending) {
    ctx.stdout(`Pending run: ${state.pending.runId} (${state.pending.cardIds.length} cards)`);
  }
  ctx.stdout('By domain:');
  for (const line of domainLines) {
    ctx.stdout(line);
  }
  return 0;
}

export function runCli(argv: string[], ctx: CliContext): number {
  const [command, ...rest] = argv;
  try {
    if (command === 'check') {
      return runCheck(rest, ctx);
    }
    if (command === 'submit') {
      return runSubmit(rest, ctx);
    }
    if (command === 'status') {
      return runStatus(rest, ctx);
    }
    ctx.stderr(USAGE);
    return 1;
  } catch (error) {
    ctx.stderr(`Error: ${toMessage(error)}`);
    return 1;
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  process.exitCode = runCli(process.argv.slice(2), {
    cwd: process.cwd(),
    now: new Date(),
    stdout: (line) => console.log(line),
    stderr: (line) => console.error(line),
  });
}
