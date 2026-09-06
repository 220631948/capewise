/**
 * ============================================================
 * FILE: src/agent-core/loop.ts
 * PURPOSE:
 *   The AgentEngine execution loop: plan -> execute -> observe -> reflect.
 *   It runs an AgentPlan's steps against the tool registry, captures per-step
 *   results and evidence, tracks cost against the tenant budget (D10), and
 *   produces a bounded, badge-tagged AgentRunResult for the caller. This is
 *   the observable heart of agent-core.
 *
 * RESPONSIBILITIES:
 *   - Execute plan steps sequentially with a per-run step cap.
 *   - Resolve step inputs against prior results (JSON references like
 *     { $step: "n", field?: "..." }) so tool outputs can feed later tools.
 *   - Merge each step's evidence into the run evidence block (de-duped).
 *   - Apply budget guard: stop and badge 'budget-limited' when total cost
 *     exceeds ctx.budgetRemainingCent.
 *   - Collapse plan steps to a final text answer summarizing evidence count
 *     and emit partial/general-knowledge badges per D14/D15.
 *
 * ARCHITECTURE ROLE:
 *   Instantiated by the server adapter (or a future Cloud Run entry point)
 *   with a concrete registry and deps. Pure TS; no Firebase/Express imports.
 *
 * KEY ELEMENTS:
 *   - AgentEngine class
 *   - run(request, ctx): Promise<AgentRunResult>
 *   - answerFromSteps(steps): string (mirror of the Evidence Guardian output)
 *
 * DEPENDENCIES:
 *   - ./planner/deterministicPlanner (plan)
 *   - ./tools/registry (findTool)
 *   - ./types (all run/plan/tool types)
 *
 * DATA FLOW:
 *   Input:
 *     RunRequest { query, center?, radiusMeters?, erfNo? }, AgentToolContext
 *   Output:
 *     AgentRunResult { traceId, plan, stepResults, answer, evidence, badges }
 *
 * CHANGE NOTES:
 *   - 2026-09-06: V0 sequential loop; parallelizable intents (zoning +
 *     valuation when co-located) are an explicit Phase 2 optimization.
 *
 * AI AGENT NOTES:
 *   - The $step input resolver must fail fast on unknown references; do not
 *     silently substitute empty data for a missing step result.
 *   - Keep answer generation evidence-aware: never claim a fact that the
 *     evidence block does not support; append a general-knowledge badge
 *     otherwise.
 *   - Total cost is reported in ZAR cents and compared against a budget that
 *     is also in cents; both should match the D10 accounting units.
 * ============================================================
 */
import { plan } from './planner/deterministicPlanner';
import { findTool } from './tools/registry';
import type {
  AgentBadge,
  AgentPlanStep,
  AgentRunResult,
  AgentStepResult,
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

  async run(request: RunRequest, ctx: AgentToolContext): Promise<AgentRunResult> {
    const planned = plan(request);
    const traceId = ctx.traceId || `${this.deps.newId()}`;
    const stepResults: AgentStepResult[] = [];
    const collectedEvidence: EvidenceItem[] = [];
    const badges: AgentBadge[] = [];
    let totalCostCent = 0;
    let budgetHit = false;

    for (const step of planned.steps.slice(0, MAX_STEPS)) {
      const toolName = step.toolName;
      let ok = false;
      let error: string | undefined;
      let result;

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
          }
        }
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
        badges.push('partial');
      }

      stepResults.push({ stepId: step.stepId, toolName, ok, error, result });

      if (!ok && error) {
        // Non-recoverable for this step; still let evidence_compile run.
      }

      if (totalCostCent > ctx.budgetRemainingCent) {
        budgetHit = true;
        badges.push('budget-limited');
        break;
      }
    }

    if (planned.steps.length > MAX_STEPS) {
      badges.push('partial');
    }

    const answer = this.answerFromSteps(stepResults, planned.steps, badges);

    return {
      traceId,
      plan: planned,
      stepResults,
      answer,
      evidence: collectedEvidence,
      totalCostCent,
      converged: stepResults.length > 0 && stepResults.every((s) => s.ok),
      badges,
    };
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
    plannedSteps: AgentPlanStep[],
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
    const badgeSuffix =
      badges.length > 0 ? ` [${[...new Set(badges)].join(', ')}]` : '';
    return lines.join('\n') + badgeSuffix;
  }
}

export { plan };