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

import { planHybrid, planSync } from './planner';
import { findTool } from './tools/registry';
import { BudgetGovernor, MAX_STEPS } from './governor/BudgetGovernor';
import { verifyRunEvidence } from './evidenceGuardian';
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
  VerificationReport,
} from './types';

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
      for (const step of planned.steps.slice(0, MAX_STEPS)) {
        this.throwIfAborted(ctx.signal);

        const toolName = step.toolName;
        let ok = false;
        let error: string | undefined;
        let result;
        const startTime = Date.now();

        await onEvent?.({
          type: 'step_start',
          runId,
          stepId: step.stepId,
          toolName,
          input: step.input,
          rationale: step.rationale,
          timestamp: this.deps.now().toISOString(),
        });

        try {
          const resolvedInput = this.resolveInput(step, stepResults);
          const tool = findTool(this.registry, toolName);

          // Pre-flight budget verification
          const stepCheck = governor.checkStep(stepResults.length, tool.costEstimateCent);
          if (!stepCheck.allowed) {
            badges.push('budget-limited');
            error = stepCheck.reason || 'Step exceeded budget limits';
            break;
          }

          const reservation = governor.reserve(tool.costEstimateCent);
          const baseInput =
            resolvedInput && typeof resolvedInput === 'object'
              ? (resolvedInput as Record<string, unknown>)
              : {};
          const handlerInput: Record<string, unknown> =
            toolName === 'evidence_compile'
              ? {
                  ...baseInput,
                  stepResults: [...stepResults],
                  collectedEvidence: [...collectedEvidence],
                }
              : baseInput;
          result = await tool.handler(
            handlerInput,
            { ...ctx, traceId }
          );
          this.throwIfAborted(ctx.signal);
          ok = true;
          governor.commit(reservation.reservedCent);

          for (const item of result.evidence ?? []) {
            this.throwIfAborted(ctx.signal);
            if (!collectedEvidence.find((e) => e.id === item.id)) {
              collectedEvidence.push(item);
              await onEvent?.({
                type: 'evidence_captured',
                runId,
                stepId: step.stepId,
                evidence: item,
                timestamp: this.deps.now().toISOString(),
              });
            }
          }
        } catch (err) {
          if (this.isAbortError(err, ctx.signal)) {
            throw err;
          }
          error = err instanceof Error ? err.message : String(err);
          badges.push('partial');
        }

        this.throwIfAborted(ctx.signal);

        const durationMs = Date.now() - startTime;
        stepResults.push({ stepId: step.stepId, toolName, ok, error, result });

        await onEvent?.({
          type: 'step_complete',
          runId,
          stepId: step.stepId,
          toolName,
          ok,
          durationMs,
          result,
          error,
          evidenceCount: result?.evidence?.length ?? 0,
          timestamp: this.deps.now().toISOString(),
        });

        if (governor.isExhausted()) {
          badges.push('budget-limited');
          break;
        }
      }

      this.throwIfAborted(ctx.signal);

      if (planned.steps.length > MAX_STEPS) {
        badges.push('partial');
      }

      const compileStep = [...stepResults]
        .reverse()
        .find((s) => s.toolName === 'evidence_compile' && s.ok && s.result);
      const compiledReport = compileStep?.result?.annotations?.verificationReport as
        | VerificationReport
        | undefined;
      const verification =
        compiledReport ??
        verifyRunEvidence({
          stepResults,
          collectedEvidence,
        });

      const finalEvidence = verification.verifiedEvidence;
      if (
        verification.generalKnowledgeRequired &&
        !badges.includes('general-knowledge')
      ) {
        badges.push('general-knowledge');
      }

      const answer = this.answerFromSteps(
        stepResults,
        planned.steps,
        badges,
        verification
      );

      const runResult: AgentRunResult = {
        traceId,
        plan: planned,
        stepResults,
        answer,
        evidence: finalEvidence,
        totalCostCent: governor.getSpentCents(),
        converged: stepResults.length > 0 && stepResults.every((s) => s.ok),
        badges: [...new Set(badges)],
        verification,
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
    verification: VerificationReport
  ): string {
    const successes = steps.filter((s) => s.ok);
    const uniqueBadges = [...new Set(badges)];
    if (successes.length === 0) {
      return `I could not complete the request with the available tools. ${
        uniqueBadges.includes('general-knowledge')
          ? 'This is general knowledge, not city data.'
          : ''
      }`;
    }

    // D9: the agent must not present a figure as verified unless EvidenceGuardian
    // confirms Tier 0 or Tier 1 evidence backs every protected claim.
    const grounded = verification.verifiedEvidence.filter(
      (e) => e.tier === 0 || e.tier === 1
    );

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
      uniqueBadges.length > 0 ? ` [${uniqueBadges.join(', ')}]` : '';
    const answer = lines.join('\n') + badgeSuffix;

    // Source line: what the answer rests on, with tier, so a figure can be traced.
    let sourceLine: string;
    if (verification.hasVerifiedGrounding) {
      sourceLine =
        `\n\nSources (${grounded.length}): ` +
        [...new Set(grounded.map((e) => `${e.source} [tier ${e.tier}]`))].join('; ');
    } else if (grounded.length === 0) {
      sourceLine =
        '\n\nSources: none. No tier-0 (computed) or tier-1 (open data) evidence was produced for this answer, so treat every figure above as unverified and confirm it against the municipal source.';
    } else {
      const warningSummary =
        verification.warnings.length > 0
          ? ` (${verification.warnings.join(' ')})`
          : '';
      sourceLine =
        `\n\nSources: unverified. One or more protected claims lacked verified tier-0 (computed) or tier-1 (open data) evidence${warningSummary}, so treat every figure above as unverified and confirm it against the municipal source.`;
    }

    const composed = answer + sourceLine;
    if (verification.hasTier2Content) {
      const tier2Label =
        '\n\nAI-generated insight: Tier 2 commentary is indicative and advisory. Always verify against official municipal certificates.';
      return composed.includes('AI-generated insight')
        ? composed
        : composed + tier2Label;
    }

    const certificateNote =
      '\n\nAlways verify against official municipal certificates.';
    return composed.includes('Always verify against official municipal certificates')
      ? composed
      : composed + certificateNote;
  }
}

export { planSync as plan };