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
 *   - Execute plan steps sequentially with a per-run step cap (MAX_STEPS = 8).
 *   - Resolve step inputs against prior results ($step references).
 *   - Emit granular AgentStreamEvent callbacks at every phase boundary.
 *   - Track step durations in milliseconds.
 *   - Merge and de-duplicate evidence into run evidence block.
 *   - Apply budget guard: stop and badge 'budget-limited' when total cost
 *     exceeds ctx.budgetRemainingCent.
 *
 * ARCHITECTURE ROLE:
 *   The core execution kernel of agent-core. Consumed by the Express server
 *   POST /api/agent/run and POST /api/agent/stream adapters, and by the
 *   standalone CLI / demo scripts.
 *
 * KEY ELEMENTS:
 *   - AgentEngine class
 *   - run(request, ctx, onEvent?): Promise<AgentRunResult>
 *   - answerFromSteps(steps, plannedSteps, badges): string
 *
 * DEPENDENCIES:
 *   - ./planner (planHybrid, planSync)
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
 *
 * AI AGENT NOTES:
 *   - The $step input resolver must fail fast on missing references.
 *   - Never claim evidence that was not captured in the evidence block.
 *   - Costs are tracked as integer ZAR cents to prevent float drift.
 * ============================================================
 */

import {
  planHybrid,
  planSync,
  partitionPlanIntoWaves,
  validateDagPlan,
  reflectWithLlm,
} from './planner';
import { findTool } from './tools/registry';
import { BudgetGovernor, MAX_STEPS } from './governor/BudgetGovernor';
import { scrubPayloadForLlm } from './synthesis/piiScrubber';
import {
  composeDeterministicSummary,
  formatEvidenceFooter,
  getGroundedEvidence,
  verifyD9Grounding,
} from './synthesis/d9Grounding';
import { synthesizeWithGemini } from './synthesis/geminiSynthesizer';
import type {
  AgentBadge,
  AgentPlan,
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

export const MAX_REFLECTION_ITERATIONS = 2;

interface PreparedWaveStep {
  step: AgentPlanStep;
  tool: CapeWiseTool;
  reservedCent: number;
  startTime: number;
}

export class AgentEngine {
  private readonly registry: CapeWiseTool[];
  private readonly deps: AgentEngineDeps;

  constructor(registry: CapeWiseTool[], deps: AgentEngineDeps) {
    this.registry = registry;
    this.deps = deps;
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

  private addBadge(badges: AgentBadge[], badge: AgentBadge): void {
    if (!badges.includes(badge)) {
      badges.push(badge);
    }
  }

  private async emitReasoningToken(
    onEvent: AgentStreamCallback | undefined,
    runId: string,
    token: string,
    signal?: AbortSignal
  ): Promise<void> {
    this.throwIfAborted(signal);
    if (!token) return;
    await onEvent?.({
      type: 'reasoning_token',
      runId,
      token,
      timestamp: this.deps.now().toISOString(),
    });
  }

  private isStepResultEmpty(step: AgentStepResult): boolean {
    if (!step.ok || !step.result) return false;
    if (step.toolName === 'evidence_compile') return false;

    const hasEvidence = (step.result.evidence?.length ?? 0) > 0;
    const content = step.result.content ?? [];
    if (content.length === 0) return !hasEvidence;

    for (const entry of content) {
      if (entry.type === 'json') {
        const data = entry.data;
        if (data === null || data === undefined) return true;
        if (Array.isArray(data) && data.length === 0) return true;
        if (typeof data === 'object') {
          const rec = data as Record<string, unknown>;
          if (Array.isArray(rec.features) && rec.features.length === 0) {
            return true;
          }
          if (Array.isArray(rec.parcels) && rec.parcels.length === 0) {
            return true;
          }
          if (Array.isArray(rec.results) && rec.results.length === 0) {
            return true;
          }
          if (typeof rec.count === 'number' && rec.count === 0) {
            return true;
          }
        }
      }
    }

    return false;
  }

  private detectReflectionReasons(
    batchResults: AgentStepResult[],
    collectedEvidence: EvidenceItem[]
  ): string[] {
    const reasons: string[] = [];
    for (const step of batchResults) {
      if (!step.ok) {
        reasons.push(
          `Step ${step.stepId} (${step.toolName}) failed: ${step.error ?? 'unknown error'}`
        );
      } else if (this.isStepResultEmpty(step)) {
        reasons.push(
          `Step ${step.stepId} (${step.toolName}) returned empty data`
        );
      }
    }

    const nonCompileSteps = batchResults.filter(
      (s) => s.toolName !== 'evidence_compile'
    );
    if (
      reasons.length === 0 &&
      nonCompileSteps.length > 0 &&
      getGroundedEvidence(collectedEvidence).length === 0
    ) {
      reasons.push('No Tier-0 or Tier-1 grounded evidence was captured');
    }

    return reasons;
  }

  private async executePlanWaves(
    steps: AgentPlanStep[],
    runId: string,
    traceId: string,
    ctx: AgentToolContext,
    governor: BudgetGovernor,
    stepResults: AgentStepResult[],
    collectedEvidence: EvidenceItem[],
    badges: AgentBadge[],
    onEvent?: AgentStreamCallback
  ): Promise<{ batchResults: AgentStepResult[]; budgetHalted: boolean }> {
    const waves = partitionPlanIntoWaves(steps);
    const batchResults: AgentStepResult[] = [];
    let budgetHalted = false;

    for (const wave of waves) {
      this.throwIfAborted(ctx.signal);

      const prepared: PreparedWaveStep[] = [];
      const preflightFailures: Array<{
        step: AgentPlanStep;
        error: string;
        startTime: number;
      }> = [];

      // Atomically verify step cap & reserve budget for every step in the wave
      // BEFORE dispatching concurrent promises so parallel steps can never
      // exceed ctx.budgetRemainingCent or MAX_STEPS.
      for (const step of wave) {
        this.throwIfAborted(ctx.signal);
        const startTime = Date.now();

        let tool: CapeWiseTool;
        try {
          tool = findTool(this.registry, step.toolName);
        } catch (err) {
          preflightFailures.push({
            step,
            error: err instanceof Error ? err.message : String(err),
            startTime,
          });
          continue;
        }

        const projectedStepIndex =
          stepResults.length + prepared.length + preflightFailures.length;
        const stepCheck = governor.checkStep(
          projectedStepIndex,
          tool.costEstimateCent
        );
        if (!stepCheck.allowed) {
          this.addBadge(badges, 'budget-limited');
          budgetHalted = true;
          break;
        }

        const reservation = governor.reserve(tool.costEstimateCent);
        if (!reservation.allowed) {
          this.addBadge(badges, 'budget-limited');
          budgetHalted = true;
          break;
        }

        prepared.push({
          step,
          tool,
          reservedCent: reservation.reservedCent,
          startTime,
        });
      }

      // Record any unknown-tool preflight failures cleanly.
      for (const failure of preflightFailures) {
        this.throwIfAborted(ctx.signal);
        await onEvent?.({
          type: 'step_start',
          runId,
          stepId: failure.step.stepId,
          toolName: failure.step.toolName,
          input: failure.step.input,
          rationale: failure.step.rationale,
          timestamp: this.deps.now().toISOString(),
        });
        this.addBadge(badges, 'partial');
        const failedResult: AgentStepResult = {
          stepId: failure.step.stepId,
          toolName: failure.step.toolName,
          ok: false,
          error: failure.error,
        };
        stepResults.push(failedResult);
        batchResults.push(failedResult);
        await onEvent?.({
          type: 'step_complete',
          runId,
          stepId: failure.step.stepId,
          toolName: failure.step.toolName,
          ok: false,
          durationMs: Date.now() - failure.startTime,
          error: failure.error,
          evidenceCount: 0,
          timestamp: this.deps.now().toISOString(),
        });
      }

      if (prepared.length > 0) {
        for (const item of prepared) {
          this.throwIfAborted(ctx.signal);
          await onEvent?.({
            type: 'step_start',
            runId,
            stepId: item.step.stepId,
            toolName: item.step.toolName,
            input: item.step.input,
            rationale: item.step.rationale,
            timestamp: this.deps.now().toISOString(),
          });
        }

        const priorSnapshot = [...stepResults];
        const settled = await Promise.allSettled(
          prepared.map(async (item): Promise<ToolResult> => {
            this.throwIfAborted(ctx.signal);
            const resolvedInput = this.resolveInput(item.step, priorSnapshot);
            const handlerInput = resolvedInput as Record<string, unknown>;
            const res = await item.tool.handler(handlerInput, {
              ...ctx,
              traceId,
            });
            this.throwIfAborted(ctx.signal);
            return res;
          })
        );

        // Check for aborts first and roll back all un-committed reservations
        let abortError: unknown = null;
        for (let i = 0; i < settled.length; i++) {
          const outcome = settled[i];
          if (
            outcome.status === 'rejected' &&
            this.isAbortError(outcome.reason, ctx.signal)
          ) {
            abortError = outcome.reason;
          }
        }
        if (abortError || ctx.signal?.aborted) {
          for (const item of prepared) {
            governor.rollback(item.reservedCent);
          }
          if (abortError) {
            throw abortError;
          }
          this.throwIfAborted(ctx.signal);
        }

        // Commit successful reservations and roll back failed reservations
        for (let i = 0; i < settled.length; i++) {
          const item = prepared[i];
          const outcome = settled[i];
          const durationMs = Date.now() - item.startTime;

          if (outcome.status === 'fulfilled') {
            const toolResult = outcome.value;
            governor.commit(item.reservedCent);

            for (const ev of toolResult.evidence ?? []) {
              this.throwIfAborted(ctx.signal);
              if (!collectedEvidence.find((e) => e.id === ev.id)) {
                collectedEvidence.push(ev);
                await onEvent?.({
                  type: 'evidence_captured',
                  runId,
                  stepId: item.step.stepId,
                  evidence: ev,
                  timestamp: this.deps.now().toISOString(),
                });
              }
            }

            const stepRes: AgentStepResult = {
              stepId: item.step.stepId,
              toolName: item.step.toolName,
              ok: true,
              result: toolResult,
            };
            stepResults.push(stepRes);
            batchResults.push(stepRes);

            await onEvent?.({
              type: 'step_complete',
              runId,
              stepId: item.step.stepId,
              toolName: item.step.toolName,
              ok: true,
              durationMs,
              result: toolResult,
              evidenceCount: toolResult.evidence?.length ?? 0,
              timestamp: this.deps.now().toISOString(),
            });
          } else {
            governor.rollback(item.reservedCent);
            const errorMsg =
              outcome.reason instanceof Error
                ? outcome.reason.message
                : String(outcome.reason);
            this.addBadge(badges, 'partial');

            const stepRes: AgentStepResult = {
              stepId: item.step.stepId,
              toolName: item.step.toolName,
              ok: false,
              error: errorMsg,
            };
            stepResults.push(stepRes);
            batchResults.push(stepRes);

            await onEvent?.({
              type: 'step_complete',
              runId,
              stepId: item.step.stepId,
              toolName: item.step.toolName,
              ok: false,
              durationMs,
              error: errorMsg,
              evidenceCount: 0,
              timestamp: this.deps.now().toISOString(),
            });
          }
        }
      }

      if (budgetHalted || governor.isExhausted()) {
        if (budgetHalted || governor.getRemainingCents() <= 0) {
          this.addBadge(badges, 'budget-limited');
        }
        budgetHalted = true;
        break;
      }
    }

    return { batchResults, budgetHalted };
  }

  private async synthesizeAnswer(
    request: RunRequest,
    stepResults: AgentStepResult[],
    collectedEvidence: EvidenceItem[],
    badges: AgentBadge[],
    runId: string,
    ctx: AgentToolContext,
    onEvent?: AgentStreamCallback
  ): Promise<string> {
    this.throwIfAborted(ctx.signal);

    const grounded = getGroundedEvidence(collectedEvidence);
    if (grounded.length === 0 && !badges.includes('partial')) {
      this.addBadge(badges, 'general-knowledge');
    }

    const scrubbedSteps = scrubPayloadForLlm(stepResults, this.deps.scrubPayload);
    const scrubbedEvidence = scrubPayloadForLlm(
      collectedEvidence,
      this.deps.scrubPayload
    );

    const synthesizer = this.deps.synthesizer ?? synthesizeWithGemini;
    let streamedAnyToken = false;
    let synthesizedText: string | null = null;

    try {
      synthesizedText = await synthesizer({
        query: request.query,
        stepResults: scrubbedSteps,
        evidence: scrubbedEvidence,
        badges: [...badges],
        conversationHistory: request.conversationHistory,
        workingParcelIds: request.workingParcelIds,
        signal: ctx.signal,
        onToken: async (token: string) => {
          streamedAnyToken = true;
          await this.emitReasoningToken(onEvent, runId, token, ctx.signal);
        },
      });
    } catch (err) {
      if (this.isAbortError(err, ctx.signal)) {
        throw err;
      }
      synthesizedText = null;
    }

    this.throwIfAborted(ctx.signal);

    if (synthesizedText && synthesizedText.trim().length > 0) {
      const groundingCheck = verifyD9Grounding(
        synthesizedText,
        collectedEvidence
      );
      if (groundingCheck.ok) {
        if (!streamedAnyToken) {
          await this.emitReasoningToken(
            onEvent,
            runId,
            synthesizedText,
            ctx.signal
          );
        }
        return formatEvidenceFooter(synthesizedText, collectedEvidence, badges);
      }
    }

    // Fallback to deterministic prose composition (also consumes scrubbed JSON outputs)
    const fallbackAnswer = composeDeterministicSummary(
      scrubbedSteps,
      collectedEvidence,
      badges
    );
    if (!streamedAnyToken) {
      await this.emitReasoningToken(
        onEvent,
        runId,
        fallbackAnswer.split('\n\n')[0] ?? fallbackAnswer,
        ctx.signal
      );
    }
    return fallbackAnswer;
  }

  async run(
    request: RunRequest,
    ctx: AgentToolContext,
    onEvent?: AgentStreamCallback
  ): Promise<AgentRunResult> {
    this.throwIfAborted(ctx.signal);

    const traceId = ctx.traceId || `${this.deps.newId()}`;
    const runId = ctx.sessionId ? `${ctx.sessionId}-${traceId.slice(0, 8)}` : traceId;

    let planned: AgentPlan;
    try {
      planned = this.deps.planner
        ? await this.deps.planner(request, ctx.signal)
        : await planHybrid(request, undefined, ctx.signal);
    } catch (planErr) {
      if (this.isAbortError(planErr, ctx.signal)) {
        throw planErr;
      }
      planned = planSync(request);
    }

    this.throwIfAborted(ctx.signal);

    const executedSteps: AgentPlanStep[] = [...planned.steps.slice(0, MAX_STEPS)];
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
      if (planned.steps.length > MAX_STEPS) {
        this.addBadge(badges, 'partial');
      }

      let latestWave = await this.executePlanWaves(
        executedSteps,
        runId,
        traceId,
        ctx,
        governor,
        stepResults,
        collectedEvidence,
        badges,
        onEvent
      );

      // Bounded observe-reflect-replan loop (at most MAX_REFLECTION_ITERATIONS = 2)
      for (
        let iteration = 1;
        iteration <= MAX_REFLECTION_ITERATIONS;
        iteration += 1
      ) {
        this.throwIfAborted(ctx.signal);

        const reflectionReasons = this.detectReflectionReasons(
          latestWave.batchResults,
          collectedEvidence
        );
        if (reflectionReasons.length === 0) {
          break;
        }

        const remainingSteps = MAX_STEPS - stepResults.length;
        if (
          latestWave.budgetHalted ||
          governor.isExhausted() ||
          remainingSteps <= 0
        ) {
          this.addBadge(
            badges,
            remainingSteps <= 0 || governor.isExhausted()
              ? 'budget-limited'
              : 'partial'
          );
          break;
        }

        await this.emitReasoningToken(
          onEvent,
          runId,
          `Reflecting on step results (iteration ${iteration}/${MAX_REFLECTION_ITERATIONS}): ${reflectionReasons[0]}`,
          ctx.signal
        );

        const reflectPlanner = this.deps.reflect ?? reflectWithLlm;
        const scrubbedSteps = scrubPayloadForLlm(
          stepResults,
          this.deps.scrubPayload
        );
        const scrubbedEvidence = scrubPayloadForLlm(
          collectedEvidence,
          this.deps.scrubPayload
        );

        let proposed: AgentPlan | null = null;
        try {
          proposed = await reflectPlanner({
            request,
            priorPlan: { ...planned, steps: [...executedSteps] },
            stepResults: scrubbedSteps,
            evidence: scrubbedEvidence,
            iteration,
            remainingSteps,
            remainingBudgetCent: governor.getRemainingCents(),
            reasons: reflectionReasons,
            signal: ctx.signal,
          });
        } catch (reflectErr) {
          if (this.isAbortError(reflectErr, ctx.signal)) {
            throw reflectErr;
          }
          proposed = null;
        }

        this.throwIfAborted(ctx.signal);

        if (!proposed || proposed.steps.length === 0) {
          break;
        }

        const priorStepIds = new Set(stepResults.map((s) => s.stepId));
        const validated = validateDagPlan(proposed, priorStepIds);
        if (!validated.valid || !validated.plan) {
          this.addBadge(badges, 'partial');
          break;
        }

        const followUpSteps = validated.plan.steps.slice(0, remainingSteps);
        if (validated.plan.steps.length > remainingSteps) {
          this.addBadge(badges, 'budget-limited');
        }
        if (followUpSteps.length === 0) {
          break;
        }

        executedSteps.push(...followUpSteps);
        latestWave = await this.executePlanWaves(
          followUpSteps,
          runId,
          traceId,
          ctx,
          governor,
          stepResults,
          collectedEvidence,
          badges,
          onEvent
        );
      }

      this.throwIfAborted(ctx.signal);

      const answer = await this.synthesizeAnswer(
        request,
        stepResults,
        collectedEvidence,
        badges,
        runId,
        ctx,
        onEvent
      );

      const finalPlan: AgentPlan = {
        ...planned,
        steps: executedSteps,
      };

      const runResult: AgentRunResult = {
        traceId,
        plan: finalPlan,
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
}

export { planSync as plan };