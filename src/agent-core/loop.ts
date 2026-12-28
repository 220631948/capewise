/**
 * ============================================================
 * FILE: src/agent-core/loop.ts
 * PURPOSE:
 *   The AgentEngine execution loop: plan -> execute -> observe -> reflect.
 *   Runs an AgentPlan's steps against the tool registry, captures per-step
 *   results and evidence, tracks cost against tenant budget (D10), and
 *   produces a bounded, badge-tagged AgentRunResult with real-time SSE
 *   streaming event dispatch (run_start, step_start, evidence_captured,
 *   step_complete, done, error).
 *
 * RESPONSIBILITIES:
 *   - Formulate plan using Dual-Mode Hybrid Planner (deterministic fast-path
 *     or gemini-3-flash-preview JSON DAG fallback).
 *   - Partition plan steps (capped at MAX_STEPS = 8) into ordered topological
 *     waves based on $step dependencies, pinning terminal evidence_compile to
 *     a final barrier wave.
 *   - Execute independent steps within each wave concurrently (bounded
 *     concurrency <= 4) using Promise.allSettled while merging results and
 *     deduplicating evidence in original planned step order.
 *   - Resolve step inputs against prior results ($step references).
 *   - Emit granular AgentStreamEvent callbacks at every phase boundary.
 *   - Track step durations in milliseconds.
 *   - Apply budget guard: reserve synchronously in planned step order, commit
 *     on success, roll back on failure/abort, and badge 'budget-limited' when
 *     total cost exceeds ctx.budgetRemainingCent.
 *
 * ARCHITECTURE ROLE:
 *   The core execution kernel of agent-core. Consumed by the Express server
 *   POST /api/agent/run and POST /api/agent/stream adapters, and by the
 *   standalone CLI / demo scripts.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_MAX_CONCURRENCY (4)
 *   - partitionStepsIntoWaves(steps): AgentPlanStep[][]
 *   - AgentEngine class
 *   - run(request, ctx, onEvent?): Promise<AgentRunResult>
 *   - answerFromSteps(steps, plannedSteps, badges): string
 *
 * DEPENDENCIES:
 *   - ./planner (planHybrid, planSync)
 *   - ./planner/dagValidator (extractStepReferences)
 *   - ./tools/registry (findTool)
 *   - ./types (all run, plan, tool, and streaming types)
 *
 * DATA FLOW:
 *   Input:
 *     RunRequest { query, center?, radiusMeters?, erfNo? }, AgentToolContext,
 *     optional onEvent callback.
 *   Output:
 *     AgentRunResult { traceId, plan, stepResults, answer, evidence, badges }
 *     and live streaming event dispatches.
 *
 * CHANGE NOTES:
 *   - 2026-09-06: V0 sequential loop with deterministic planner.
 *   - 2026-09-07: Added AgentStreamCallback support for live SSE streaming,
 *     step duration tracking, and Dual-Mode Hybrid Planner integration.
 *   - 2026-12-25: Propagated ctx.signal AbortSignal through planning and step
 *     execution to stop in-flight work and suppress events after cancellation.
 *   - 2026-12-27: Added wave-based topological DAG scheduler with bounded
 *     concurrency (default 4), synchronous per-wave BudgetGovernor reservation
 *     and rollback, and deterministic planned-order result/evidence merging.
 *
 * AI AGENT NOTES:
 *   - The $step input resolver must fail fast on missing references.
 *   - Never claim evidence that was not captured in the evidence block.
 *   - Costs are tracked as integer ZAR cents to prevent float drift.
 * ============================================================
 */

import { planHybrid, planSync } from './planner';
import { extractStepReferences } from './planner/dagValidator';
import { findTool } from './tools/registry';
import { BudgetGovernor, MAX_STEPS } from './governor/BudgetGovernor';
import type {
  AgentBadge,
  AgentPlanStep,
  AgentRunResult,
  AgentStepResult,
  AgentStreamCallback,
  AgentToolContext,
  AgentEngineDeps,
  CapeWiseTool,
  EvidenceItem,
  RunRequest,
  ToolResult,
} from './types';

export const DEFAULT_MAX_CONCURRENCY = 4;

export interface AgentEngineOptions {
  maxConcurrency?: number;
}

interface WaveExecutionEntry {
  step: AgentPlanStep;
  tool?: CapeWiseTool;
  handlerInput?: Record<string, unknown>;
  reservedCent: number;
  budgetSettled: boolean;
  ok: boolean;
  error?: string;
  result?: ToolResult;
  durationMs: number;
}

/**
 * Partition plan steps into ordered topological waves based on `$step`
 * references. Independent steps share a wave; dependent steps are placed in
 * strictly later waves than all referenced upstream steps. Any terminal
 * `evidence_compile` step is pinned to a final barrier wave after all
 * preceding data steps complete, even when its input has no `$step` references.
 */
export function partitionStepsIntoWaves(steps: AgentPlanStep[]): AgentPlanStep[][] {
  if (steps.length === 0) return [];

  const waveByStepId = new Map<string, number>();
  const waves: AgentPlanStep[][] = [];
  let maxWaveSoFar = -1;

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const refs = extractStepReferences(step.input);
    let waveIndex = 0;

    for (const ref of refs) {
      const depWave = waveByStepId.get(ref);
      if (depWave !== undefined) {
        waveIndex = Math.max(waveIndex, depWave + 1);
      }
    }

    const isTerminalEvidenceCompile =
      step.toolName === 'evidence_compile' && i === steps.length - 1 && i > 0;
    if (isTerminalEvidenceCompile) {
      waveIndex = Math.max(waveIndex, maxWaveSoFar + 1);
    }

    waveByStepId.set(step.stepId, waveIndex);
    maxWaveSoFar = Math.max(maxWaveSoFar, waveIndex);

    while (waves.length <= waveIndex) {
      waves.push([]);
    }
    waves[waveIndex].push(step);
  }

  return waves.filter((wave) => wave.length > 0);
}

export class AgentEngine {
  private readonly registry: CapeWiseTool[];
  private readonly deps: AgentEngineDeps;
  private readonly maxConcurrency: number;

  constructor(
    registry: CapeWiseTool[],
    deps: AgentEngineDeps,
    options?: AgentEngineOptions
  ) {
    this.registry = registry;
    this.deps = deps;
    const requested = options?.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY;
    const normalized = Number.isFinite(requested) ? Math.floor(requested) : DEFAULT_MAX_CONCURRENCY;
    this.maxConcurrency = Math.max(1, Math.min(DEFAULT_MAX_CONCURRENCY, normalized));
  }

  private throwIfAborted(signal?: AbortSignal): void {
    if (signal?.aborted) {
      const abortErr = new Error('Agent run aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
  }

  private isAbortError(err: unknown, signal?: AbortSignal): boolean {
    return Boolean(
      signal?.aborted ||
      (err instanceof Error && err.name === 'AbortError')
    );
  }

  async run(
    request: RunRequest,
    ctx: AgentToolContext,
    onEvent?: AgentStreamCallback
  ): Promise<AgentRunResult> {
    this.throwIfAborted(ctx.signal);

    const traceId = ctx.traceId || `${this.deps.newId()}`;
    const runId = ctx.sessionId ? `${ctx.sessionId}-${traceId.slice(0, 8)}` : traceId;

    let planned;
    try {
      planned = await planHybrid(request, undefined, ctx.signal);
    } catch (planErr) {
      if (this.isAbortError(planErr, ctx.signal)) {
        throw planErr;
      }
      planned = planSync(request);
    }

    this.throwIfAborted(ctx.signal);

    const stepResults: AgentStepResult[] = [];
    const collectedEvidence: EvidenceItem[] = [];
    const badges: AgentBadge[] = [];
    const governor = new BudgetGovernor(ctx.budgetRemainingCent, MAX_STEPS);

    await onEvent?.({
      type: 'run_start',
      runId,
      traceId,
      plan: planned,
      timestamp: this.deps.now().toISOString(),
    });

    try {
      const waves = partitionStepsIntoWaves(planned.steps.slice(0, MAX_STEPS));

      for (const wave of waves) {
        this.throwIfAborted(ctx.signal);

        const waveEntries: WaveExecutionEntry[] = [];
        let reservedStepsInWave = 0;
        let budgetLimited = false;

        const rollbackUnsettled = (): void => {
          for (const entry of waveEntries) {
            if (!entry.budgetSettled) {
              entry.budgetSettled = true;
              governor.rollback(entry.reservedCent);
            }
          }
        };

        // Phase A: Synchronous pre-flight resolution and budget reservation in planned order
        try {
          for (const step of wave) {
            this.throwIfAborted(ctx.signal);

            try {
              const resolvedInput = this.resolveInput(step, stepResults);
              const tool = findTool(this.registry, step.toolName);

              const stepCheck = governor.checkStep(
                stepResults.length + reservedStepsInWave,
                tool.costEstimateCent
              );
              if (!stepCheck.allowed) {
                if (!badges.includes('budget-limited')) {
                  badges.push('budget-limited');
                }
                budgetLimited = true;
                break;
              }

              const reservation = governor.reserve(tool.costEstimateCent);
              if (!reservation.allowed) {
                if (!badges.includes('budget-limited')) {
                  badges.push('budget-limited');
                }
                budgetLimited = true;
                break;
              }

              reservedStepsInWave += 1;
              waveEntries.push({
                step,
                tool,
                handlerInput: resolvedInput as Record<string, unknown>,
                reservedCent: reservation.reservedCent,
                budgetSettled: false,
                ok: false,
                durationMs: 0,
              });
            } catch (preflightErr) {
              if (this.isAbortError(preflightErr, ctx.signal)) {
                throw preflightErr;
              }
              waveEntries.push({
                step,
                reservedCent: 0,
                budgetSettled: true,
                ok: false,
                error: preflightErr instanceof Error ? preflightErr.message : String(preflightErr),
                durationMs: 0,
              });
            }
          }
        } catch (phaseAErr) {
          rollbackUnsettled();
          throw phaseAErr;
        }

        // Phase B: Emit step_start events in planned order before launching wave tools
        try {
          for (const entry of waveEntries) {
            this.throwIfAborted(ctx.signal);
            await onEvent?.({
              type: 'step_start',
              runId,
              stepId: entry.step.stepId,
              toolName: entry.step.toolName,
              input: entry.step.input,
              rationale: entry.step.rationale,
              timestamp: this.deps.now().toISOString(),
            });
          }
        } catch (startErr) {
          rollbackUnsettled();
          throw startErr;
        }

        // Phase C: Execute runnable steps concurrently up to maxConcurrency via Promise.allSettled
        const runnableEntries = waveEntries.filter((entry) => entry.tool !== undefined);
        let waveAbortError: unknown;

        if (runnableEntries.length > 0) {
          let nextIndex = 0;
          const workerCount = Math.min(this.maxConcurrency, runnableEntries.length);

          const runWorker = async (): Promise<void> => {
            while (true) {
              if (ctx.signal?.aborted) {
                return;
              }
              const currentIndex = nextIndex;
              nextIndex += 1;
              if (currentIndex >= runnableEntries.length) {
                return;
              }

              const entry = runnableEntries[currentIndex];
              const startTime = Date.now();

              try {
                this.throwIfAborted(ctx.signal);
                const toolResult = await entry.tool!.handler(
                  entry.handlerInput!,
                  { ...ctx, traceId }
                );
                entry.durationMs = Date.now() - startTime;

                if (ctx.signal?.aborted) {
                  if (!entry.budgetSettled) {
                    entry.budgetSettled = true;
                    governor.rollback(entry.reservedCent);
                  }
                  return;
                }

                entry.result = toolResult;
                entry.ok = true;
                if (!entry.budgetSettled) {
                  entry.budgetSettled = true;
                  governor.commit(entry.reservedCent);
                }
              } catch (err) {
                entry.durationMs = Date.now() - startTime;
                if (!entry.budgetSettled) {
                  entry.budgetSettled = true;
                  governor.rollback(entry.reservedCent);
                }
                if (this.isAbortError(err, ctx.signal)) {
                  if (waveAbortError === undefined) {
                    waveAbortError = err;
                  }
                  return;
                }
                entry.ok = false;
                entry.error = err instanceof Error ? err.message : String(err);
              }
            }
          };

          await Promise.allSettled(
            Array.from({ length: workerCount }, () => runWorker())
          );
        }

        rollbackUnsettled();

        if (waveAbortError !== undefined) {
          throw waveAbortError;
        }
        this.throwIfAborted(ctx.signal);

        // Phase D: Merge stepResults, deduplicate evidence, and emit completion events in planned order
        for (const entry of waveEntries) {
          this.throwIfAborted(ctx.signal);

          if (!entry.ok) {
            badges.push('partial');
          } else if (entry.result) {
            for (const item of entry.result.evidence ?? []) {
              this.throwIfAborted(ctx.signal);
              if (!collectedEvidence.find((e) => e.id === item.id)) {
                collectedEvidence.push(item);
                await onEvent?.({
                  type: 'evidence_captured',
                  runId,
                  stepId: entry.step.stepId,
                  evidence: item,
                  timestamp: this.deps.now().toISOString(),
                });
              }
            }
          }

          stepResults.push({
            stepId: entry.step.stepId,
            toolName: entry.step.toolName,
            ok: entry.ok,
            error: entry.error,
            result: entry.result,
          });

          await onEvent?.({
            type: 'step_complete',
            runId,
            stepId: entry.step.stepId,
            toolName: entry.step.toolName,
            ok: entry.ok,
            durationMs: entry.durationMs,
            result: entry.result,
            error: entry.error,
            evidenceCount: entry.result?.evidence?.length ?? 0,
            timestamp: this.deps.now().toISOString(),
          });
        }

        if (budgetLimited || governor.isExhausted()) {
          if (!badges.includes('budget-limited')) {
            badges.push('budget-limited');
          }
          break;
        }
      }

      this.throwIfAborted(ctx.signal);

      if (planned.steps.length > MAX_STEPS) {
        badges.push('partial');
      }

      const answer = this.answerFromSteps(stepResults, planned.steps, badges, collectedEvidence);

      const runResult: AgentRunResult = {
        traceId,
        plan: planned,
        stepResults,
        answer,
        evidence: collectedEvidence,
        totalCostCent: governor.getSpentCents(),
        converged: stepResults.length > 0 && stepResults.every((s) => s.ok),
        badges,
      };

      await onEvent?.({
        type: 'done',
        runId,
        result: runResult,
        timestamp: this.deps.now().toISOString(),
      });

      return runResult;
    } catch (loopErr) {
      if (this.isAbortError(loopErr, ctx.signal)) {
        throw loopErr;
      }
      const message = loopErr instanceof Error ? loopErr.message : String(loopErr);
      await onEvent?.({
        type: 'error',
        runId,
        message,
        code: 'LOOP_EXECUTION_FAILURE',
        timestamp: this.deps.now().toISOString(),
      });
      throw loopErr;
    }
  }

  private resolveInput(
    step: AgentPlanStep,
    prior: AgentStepResult[]
  ): unknown {
    if (!step.input || typeof step.input !== 'object') {
      return step.input;
    }
    const input = step.input as Record<string, unknown>;
    const resolved: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input)) {
      if (
        value &&
        typeof value === 'object' &&
        '$step' in (value as Record<string, unknown>)
      ) {
        resolved[key] = this.resolveReference(value as { $step: string; field?: string }, prior);
      } else {
        resolved[key] = value;
      }
    }
    return resolved;
  }

  private resolveReference(
    ref: { $step: string; field?: string },
    prior: AgentStepResult[]
  ): unknown {
    const priorStep = prior.find((s) => s.stepId === ref.$step);
    if (!priorStep || !priorStep.ok || !priorStep.result) {
      throw new Error(`input references step ${ref.$step} which is unavailable`);
    }
    const payload = priorStep.result.content.find((c) => c.type === 'json');
    if (!payload || payload.type !== 'json') {
      throw new Error(`step ${ref.$step} produced no json content to reference`);
    }
    if (ref.field) {
      const data = payload.data as Record<string, unknown>;
      return data[ref.field];
    }
    return payload.data;
  }

  private answerFromSteps(
    steps: AgentStepResult[],
    _plannedSteps: AgentPlanStep[],
    badges: AgentBadge[],
    evidence: EvidenceItem[] = []
  ): string {
    const successes = steps.filter((s) => s.ok);
    if (successes.length === 0) {
      return `I could not complete the request with the available tools. ${
        badges.includes('general-knowledge')
          ? 'This is general knowledge, not city data.'
          : ''
      }`;
    }

    // D9: the agent must not present a figure as verified unless some tier-0 or
    // tier-1 evidence backs it. A run whose only support is tier 2, or which
    // produced no evidence at all, says so instead of reading as authoritative.
    const grounded = evidence.filter((e) => e.tier === 0 || e.tier === 1);

    // Only steps that produced human-readable text belong in the answer. A
    // json-only step (evidence_compile aggregates; the spatial tools return
    // geometry) has nothing to say in prose, and naming it produced
    // "evidence_compile completed" as a dangling line under the real findings.
    const textLines = successes
      .map((s) => s.result?.content.find((c) => c.type === 'text'))
      .filter((c): c is { type: 'text'; text: string } => c != null && c.type === 'text')
      .map((c) => c.text);
    const lines =
      textLines.length > 0
        ? textLines
        : [`Completed ${successes.length} ${successes.length === 1 ? 'step' : 'steps'} with no prose output; see the sources below.`];
    const badgeSuffix =
      badges.length > 0 ? ` [${[...new Set(badges)].join(', ')}]` : '';
    const answer = lines.join('\n') + badgeSuffix;

    // Source line: what the answer rests on, with tier, so a figure can be traced.
    const sourceLine =
      grounded.length > 0
        ? `\n\nSources (${grounded.length}): ` +
          [...new Set(grounded.map((e) => `${e.source} [tier ${e.tier}]`))].join('; ')
        : `\n\nSources: none. No tier-0 (computed) or tier-1 (open data) evidence was produced for this answer, so treat every figure above as unverified and confirm it against the municipal source.`;

    const advisory = '\n\nAdvisory: AI-generated insights are indicative and advisory. Always verify against official municipal certificates.';
    const composed = answer + sourceLine;
    return composed.includes('AI-generated insights are indicative and advisory')
      ? composed
      : composed + advisory;
  }
}

export { planSync as plan };