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

export type ProtectedClaimCategory =
  | 'valuation'
  | 'zoning_code'
  | 'area'
  | 'coordinate';

const VALUATION_CLAIM_RE =
  /(?:\bR\s?\d[\d,\s]*(?:\.\d+)?(?:\s?(?:[mkMK]|million|billion|thousand))?\b|\bZAR\s?\d[\d,\s]*(?:\.\d+)?(?:\s?(?:[mkMK]|million|billion|thousand))?\b)/;

const ZONING_CODE_CLAIM_RE =
  /\b(?:SR[12]|GR[1-6]|GB[1-7]|LB[12]|MU[1-3]|GI[12]|OS[1-3]|CO[12]|TR[12]|RI[12]|LI[12]|AG|RU|UT)\b/;

const AREA_CLAIM_RE =
  /\b\d[\d,]*(?:\.\d+)?\s*(?:m²(?![a-zA-Z0-9])|(?:m2|sqm|sq\.?\s*m|square\s+met(?:re|er)s?|hectares?|ha)\b)/i;

const COORDINATE_CLAIM_RE =
  /(?:\[\s*-?\d{1,3}\.\d{2,}\s*,\s*-?\d{1,3}\.\d{2,}\s*\]|-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}|-?\d{1,3}\.\d{2,}\s*°\s*[NSEW])/i;

export function detectProtectedClaims(text: string): ProtectedClaimCategory[] {
  const found: ProtectedClaimCategory[] = [];
  if (VALUATION_CLAIM_RE.test(text)) found.push('valuation');
  if (ZONING_CODE_CLAIM_RE.test(text)) found.push('zoning_code');
  if (AREA_CLAIM_RE.test(text)) found.push('area');
  if (COORDINATE_CLAIM_RE.test(text)) found.push('coordinate');
  return found;
}

function extractReferencedStepIds(value: unknown, out: Set<string>): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const entry of value) {
      extractReferencedStepIds(entry, out);
    }
    return;
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj.$step === 'string' && obj.$step.length > 0) {
    out.add(obj.$step);
  }
  for (const nested of Object.values(obj)) {
    extractReferencedStepIds(nested, out);
  }
}

function isGroundedEvidence(item: EvidenceItem): boolean {
  return item.tier === 0 || item.tier === 1;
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
          const rawHandlerInput = resolvedInput as Record<string, unknown>;
          const handlerInput =
            toolName === 'evidence_compile' &&
            (!Array.isArray(rawHandlerInput?.items) || rawHandlerInput.items.length === 0)
              ? { ...(rawHandlerInput ?? {}), items: [...collectedEvidence] }
              : rawHandlerInput;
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

  private stepHasGroundedEvidence(
    step: AgentStepResult,
    plannedSteps: AgentPlanStep[],
    allSteps: AgentStepResult[]
  ): boolean {
    if (step.result?.evidence?.some(isGroundedEvidence)) {
      return true;
    }

    const plannedById = new Map(plannedSteps.map((p) => [p.stepId, p]));
    const resultById = new Map(allSteps.map((s) => [s.stepId, s]));
    const visited = new Set<string>([step.stepId]);
    const queue: string[] = [];

    const initialPlanned = plannedById.get(step.stepId);
    if (initialPlanned) {
      const refs = new Set<string>();
      extractReferencedStepIds(initialPlanned.input, refs);
      for (const refId of refs) {
        if (!visited.has(refId)) {
          visited.add(refId);
          queue.push(refId);
        }
      }
    }

    while (queue.length > 0) {
      const currentId = queue.shift()!;
      const refResult = resultById.get(currentId);
      if (refResult?.ok && refResult.result?.evidence?.some(isGroundedEvidence)) {
        return true;
      }
      const refPlanned = plannedById.get(currentId);
      if (refPlanned) {
        const nestedRefs = new Set<string>();
        extractReferencedStepIds(refPlanned.input, nestedRefs);
        for (const nextId of nestedRefs) {
          if (!visited.has(nextId)) {
            visited.add(nextId);
            queue.push(nextId);
          }
        }
      }
    }

    return false;
  }

  private answerFromSteps(
    steps: AgentStepResult[],
    plannedSteps: AgentPlanStep[],
    badges: AgentBadge[],
    evidence: EvidenceItem[] = []
  ): string {
    const addBadge = (badge: AgentBadge): void => {
      if (!badges.includes(badge)) {
        badges.push(badge);
      }
    };

    // D9: the agent must not present a figure as verified unless verifiable
    // tier-0 or tier-1 evidence backs it.
    const grounded = evidence.filter(isGroundedEvidence);
    const hasTier2 = evidence.some((e) => e.tier === 2);

    const successes = steps.filter((s) => s.ok);
    if (successes.length === 0) {
      if (grounded.length === 0) {
        addBadge('general-knowledge');
      }
      return `I could not complete the request with the available tools. ${
        badges.includes('general-knowledge')
          ? 'This is general knowledge, not city data.'
          : ''
      }`;
    }

    // D9 claim checker: verify every step emitting protected cadastral figures
    // (valuations, zoning codes, areas, coordinates) has tier-0 or tier-1
    // evidence from that step or a referenced $step.
    const ungroundedSteps: Array<{
      stepId: string;
      toolName: string;
      categories: ProtectedClaimCategory[];
    }> = [];

    for (const step of successes) {
      const textBlocks = (step.result?.content ?? [])
        .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
        .map((c) => c.text);
      if (textBlocks.length === 0) continue;

      const categories = detectProtectedClaims(textBlocks.join('\n'));
      if (categories.length === 0) continue;

      if (!this.stepHasGroundedEvidence(step, plannedSteps, steps)) {
        ungroundedSteps.push({
          stepId: step.stepId,
          toolName: step.toolName,
          categories,
        });
      }
    }

    if (grounded.length === 0 || ungroundedSteps.length > 0) {
      addBadge('general-knowledge');
    }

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

    const unverifiedClaimNotice =
      ungroundedSteps.length > 0 && grounded.length > 0
        ? `\n\nUnverified claim warning (D9): ${ungroundedSteps
            .map((u) => `${u.toolName} (step ${u.stepId}: ${u.categories.join(', ')})`)
            .join('; ')} asserted protected figures without tier-0 or tier-1 evidence; treat these figures as unverified and confirm against official municipal sources.`
        : '';

    let composed = answer + sourceLine + unverifiedClaimNotice;

    if (hasTier2 && !composed.includes('AI-generated insight')) {
      composed +=
        '\n\nAI-generated insight: Portions of this response include tier-2 AI synthesis and are indicative only.';
    }

    const verificationNotice =
      '\n\nAlways verify against official municipal certificates.';
    return composed.includes('Always verify against official municipal certificates')
      ? composed
      : composed + verificationNotice;
  }
}

export { planSync as plan };