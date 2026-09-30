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
 *
 * AI AGENT NOTES:
 *   - The $step input resolver must fail fast on missing references.
 *   - Never claim evidence that was not captured in the evidence block.
 *   - Costs are tracked as integer ZAR cents to prevent float drift.
 * ============================================================
 */

import { planHybrid, planSync } from './planner';
import { findTool } from './tools/registry';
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
} from './types';

const MAX_STEPS = 8;

export class AgentEngine {
  private readonly registry: CapeWiseTool[];
  private readonly deps: AgentEngineDeps;

  constructor(registry: CapeWiseTool[], deps: AgentEngineDeps) {
    this.registry = registry;
    this.deps = deps;
  }

  async run(
    request: RunRequest,
    ctx: AgentToolContext,
    onEvent?: AgentStreamCallback
  ): Promise<AgentRunResult> {
    const traceId = ctx.traceId || `${this.deps.newId()}`;
    const runId = ctx.sessionId ? `${ctx.sessionId}-${traceId.slice(0, 8)}` : traceId;

    let planned;
    try {
      planned = await planHybrid(request);
    } catch {
      planned = planSync(request);
    }

    const stepResults: AgentStepResult[] = [];
    const collectedEvidence: EvidenceItem[] = [];
    const badges: AgentBadge[] = [];
    let totalCostCent = 0;

    await onEvent?.({
      type: 'run_start',
      runId,
      traceId,
      plan: planned,
      timestamp: this.deps.now().toISOString(),
    });

    try {
      for (const step of planned.steps.slice(0, MAX_STEPS)) {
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
          const handlerInput = resolvedInput as Record<string, unknown>;
          result = await tool.handler(
            handlerInput,
            { ...ctx, traceId }
          );
          ok = true;
          totalCostCent += tool.costEstimateCent;

          for (const item of result.evidence ?? []) {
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

          // Relaxed-constraint fallback for spatial intersections returning 0 matches
          if (
            ok &&
            toolName === 'spatial_intersection' &&
            result &&
            !badges.includes('relaxed-constraint')
          ) {
            const summaryPayload = result.content.find((c) => c.type === 'json')?.data as Record<string, unknown> | undefined;
            if (summaryPayload && (summaryPayload.matched === 0 || summaryPayload.matchedParcels === 0)) {
              const bufferStepResult = stepResults.find((s) => s.toolName === 'spatial_buffer' && s.ok);
              if (bufferStepResult && bufferStepResult.result) {
                const bufferStepPlan = planned.steps.find((s) => s.stepId === bufferStepResult.stepId);
                const bufferInput = bufferStepPlan?.input as Record<string, unknown> | undefined;
                const originalRadius = Number(bufferInput?.radiusMeters || 500);
                const relaxedRadius = Math.min(originalRadius * 2, 2000);

                try {
                  const bufferTool = findTool(this.registry, 'spatial_buffer');
                  const relaxedBufferResult = await bufferTool.handler(
                    {
                      center: bufferInput?.center,
                      radiusMeters: relaxedRadius,
                    },
                    { ...ctx, traceId }
                  );

                  // Update buffer step result in place so subsequent references resolve to relaxed buffer
                  bufferStepResult.result = relaxedBufferResult;

                  // Retry spatial intersection with the relaxed buffer
                  const reResolvedInput = this.resolveInput(step, stepResults) as Record<string, unknown>;
                  const relaxedIntersectionResult = await tool.handler(
                    reResolvedInput,
                    { ...ctx, traceId }
                  );

                  const relaxedSummary = relaxedIntersectionResult.content.find((c) => c.type === 'json')?.data as Record<string, unknown> | undefined;
                  const matchedCount = Number(relaxedSummary?.matched ?? relaxedSummary?.matchedParcels ?? 0);
                  if (matchedCount > 0) {
                    badges.push('relaxed-constraint');
                    result = relaxedIntersectionResult;

                    const relaxEvidence: EvidenceItem = {
                      id: `${traceId}:relaxation`,
                      source: 'agent-core:planner',
                      sourceUrl: '',
                      toolName: 'spatial_intersection',
                      capturedAt: this.deps.now().toISOString(),
                      geometryType: 'polygon',
                      confidence: 'high',
                      tier: 0,
                      assertions: [
                        `Initial ${originalRadius}m query yielded 0 intersecting parcels; autonomously relaxed buffer to ${relaxedRadius}m (${matchedCount} matches found).`,
                      ],
                    };

                    collectedEvidence.push(relaxEvidence);
                    await onEvent?.({
                      type: 'evidence_captured',
                      runId,
                      stepId: step.stepId,
                      evidence: relaxEvidence,
                      timestamp: this.deps.now().toISOString(),
                    });
                  }
                } catch (relaxErr) {
                  // Fall-soft: keep original 0-match result if relaxation throws
                  console.warn('[AgentEngine] Constraint relaxation error:', relaxErr);
                }
              }
            }
          }
        } catch (err) {
          error = err instanceof Error ? err.message : String(err);
          badges.push('partial');
        }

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

        if (totalCostCent > ctx.budgetRemainingCent) {
          badges.push('budget-limited');
          break;
        }
      }

      if (planned.steps.length > MAX_STEPS) {
        badges.push('partial');
      }

      const answer = this.answerFromSteps(stepResults, planned.steps, badges);

      const runResult: AgentRunResult = {
        traceId,
        plan: planned,
        stepResults,
        answer,
        evidence: collectedEvidence,
        totalCostCent,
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
    badges: AgentBadge[]
  ): string {
    const successes = steps.filter((s) => s.ok);
    if (successes.length === 0) {
      return `I could not complete the request with the available tools. ${
        badges.includes('general-knowledge')
          ? 'This is general knowledge, not city data.'
          : ''
      }`;
    }
    const lines = successes.map((s) => {
      const text = s.result?.content.find((c) => c.type === 'text');
      return text && text.type === 'text' ? text.text : `${s.toolName} completed`;
    });
    if (badges.includes('relaxed-constraint')) {
      lines.push('Note: Initial spatial catchment yielded 0 matching parcels; search radius was autonomously expanded to locate intersecting features.');
    }
    const badgeSuffix =
      badges.length > 0 ? ` [${[...new Set(badges)].join(', ')}]` : '';
    return lines.join('\n') + badgeSuffix;
  }
}

export { planSync as plan };