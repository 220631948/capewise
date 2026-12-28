/**
 * ============================================================
 * FILE: src/agent-core/governor/BudgetGovernor.ts
 * PURPOSE:
 *   Deterministic, integer-cent financial and execution governor
 *   for the CapeWise agent-core runtime. Prevents run runaway,
 *   enforces tenant spending ceilings, and caps plan execution steps.
 *
 * RESPONSIBILITIES:
 *   - Enforce integer ZAR cents for all cost calculations (zero float drift).
 *   - Enforce MAX_STEPS = 8 execution horizon per agent run.
 *   - Provide pre-flight cost reservation and atomic commit/rollback.
 *   - Audit tool invocations against per-tenant and per-session allocations.
 *   - Provide currency formatting (ZAR) with statutory cents precision.
 *
 * ARCHITECTURE ROLE:
 *   Sits between the AgentEngine loop and tool execution. Prevents unbudgeted
 *   tool execution before handler dispatch (pre-flight guard).
 *
 * KEY ELEMENTS:
 *   - MAX_STEPS: Constant 8
 *   - BudgetGovernor: Class managing stateful run budget, token usage, and step counter
 *   - sanitizeCent: Pure integer cent sanitizer
 *   - estimateTokenCostCent: Integer ZAR cent estimator from Gemini usageMetadata
 *   - formatZarCents: Formatter utility ("R 12.50")
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added token usage metering (estimateTokenCostCent, recordTokens,
 *     getTokenUsage) and settle() for variable-cost reservations such as LLM planning.
 * ============================================================
 */

export const MAX_STEPS = 8;
export const DEFAULT_STEP_COST_CENTS = 50; // R0.50 default per tool invocation
export const DEFAULT_BUDGET_CENTS = 5000; // R50.00 default run budget

export interface TokenUsageMetadata {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
}

export interface TokenUsageTotals {
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface ReservationResult {
  allowed: boolean;
  reservedCent: number;
  remainingCent: number;
  reason?: string;
}

export interface StepCheckResult {
  allowed: boolean;
  stepIndex: number;
  costCent: number;
  remainingCent: number;
  reason?: string;
}

/**
 * Ensures a value is a valid non-negative integer of ZAR cents.
 * Disallows NaN, Infinity, negative values, and floating fractional cents.
 */
export function sanitizeCent(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return 0;
  }
  if (raw <= 0) return 0;
  return Math.floor(raw);
}

/**
 * Converts LLM token usage metadata into an integer ZAR cent cost.
 * Weights output tokens 4x input tokens and guarantees at least 1 cent
 * whenever any tokens were consumed, avoiding float drift via sanitizeCent.
 */
export function estimateTokenCostCent(usage?: TokenUsageMetadata | null): number {
  if (!usage) return 0;
  const promptTokens = sanitizeCent(usage.promptTokenCount);
  const outputTokens = sanitizeCent(usage.candidatesTokenCount);
  const reportedTotal = sanitizeCent(usage.totalTokenCount);
  const totalTokens = Math.max(promptTokens + outputTokens, reportedTotal);
  if (totalTokens === 0) return 0;

  const weightedUnits =
    promptTokens > 0 || outputTokens > 0
      ? promptTokens + outputTokens * 4
      : totalTokens;

  return Math.max(1, sanitizeCent(Math.ceil(weightedUnits / 250)));
}

/**
 * Formats integer ZAR cents to statutory Rand representation.
 * e.g. 150 -> "R 1.50", 5000 -> "R 50.00"
 */
export function formatZarCents(cents: number): string {
  const safeCents = sanitizeCent(cents);
  const rands = (safeCents / 100).toFixed(2);
  return `R ${rands}`;
}

export class BudgetGovernor {
  private initialBudgetCents: number;
  private remainingBudgetCents: number;
  private spentCents: number = 0;
  private pendingReservationCents: number = 0;
  private stepCount: number = 0;
  private promptTokens: number = 0;
  private outputTokens: number = 0;
  private totalTokens: number = 0;
  private readonly maxSteps: number;

  constructor(
    initialBudgetCents: number = DEFAULT_BUDGET_CENTS,
    maxSteps: number = MAX_STEPS
  ) {
    this.initialBudgetCents = sanitizeCent(initialBudgetCents);
    this.remainingBudgetCents = this.initialBudgetCents;
    this.maxSteps = maxSteps > 0 ? Math.floor(maxSteps) : MAX_STEPS;
  }

  /**
   * Pre-flight step verification.
   * Verifies both step cap (MAX_STEPS) and budget affordability BEFORE tool execution.
   */
  public checkStep(stepIndex: number, toolCostCent: number = 0): StepCheckResult {
    const cost = sanitizeCent(toolCostCent);

    if (stepIndex >= this.maxSteps || this.stepCount >= this.maxSteps) {
      return {
        allowed: false,
        stepIndex,
        costCent: cost,
        remainingCent: this.remainingBudgetCents,
        reason: `Exceeded maximum allowable steps (${this.maxSteps})`,
      };
    }

    if (this.remainingBudgetCents < cost) {
      return {
        allowed: false,
        stepIndex,
        costCent: cost,
        remainingCent: this.remainingBudgetCents,
        reason: `Insufficient budget remaining: requires ${formatZarCents(cost)}, available ${formatZarCents(this.remainingBudgetCents)}`,
      };
    }

    return {
      allowed: true,
      stepIndex,
      costCent: cost,
      remainingCent: this.remainingBudgetCents,
    };
  }

  /**
   * Atomically reserve funds before an async tool operation.
   */
  public reserve(costCent: number): ReservationResult {
    const cost = sanitizeCent(costCent);

    if (this.stepCount >= this.maxSteps) {
      return {
        allowed: false,
        reservedCent: 0,
        remainingCent: this.remainingBudgetCents,
        reason: `Step count limit (${this.maxSteps}) reached`,
      };
    }

    if (cost > this.remainingBudgetCents) {
      return {
        allowed: false,
        reservedCent: 0,
        remainingCent: this.remainingBudgetCents,
        reason: `Cannot reserve ${formatZarCents(cost)}; remaining is ${formatZarCents(this.remainingBudgetCents)}`,
      };
    }

    this.remainingBudgetCents -= cost;
    this.pendingReservationCents += cost;

    return {
      allowed: true,
      reservedCent: cost,
      remainingCent: this.remainingBudgetCents,
    };
  }

  /**
   * Commit a previously reserved amount when the tool successfully completes.
   */
  public commit(reservedCent: number): void {
    const cost = sanitizeCent(reservedCent);
    const actualCommit = Math.min(cost, this.pendingReservationCents);
    this.pendingReservationCents -= actualCommit;
    this.spentCents += actualCommit;
    this.stepCount += 1;
  }

  /**
   * Roll back a reserved amount when the tool fails or aborts.
   */
  public rollback(reservedCent: number): void {
    const cost = sanitizeCent(reservedCent);
    const actualRollback = Math.min(cost, this.pendingReservationCents);
    this.pendingReservationCents -= actualRollback;
    this.remainingBudgetCents += actualRollback;
  }

  /**
   * Settle a prior reservation against an actual metered cost (in integer ZAR cents).
   * Releases the reservation back to the pool and debits the actual cost, optionally
   * without consuming an execution step (e.g. for LLM planning).
   */
  public settle(
    reservedCent: number,
    actualCostCent: number,
    options?: { countStep?: boolean }
  ): number {
    const reserved = sanitizeCent(reservedCent);
    const actual = sanitizeCent(actualCostCent);
    const released = Math.min(reserved, this.pendingReservationCents);
    this.pendingReservationCents -= released;
    this.remainingBudgetCents += released;

    this.remainingBudgetCents = Math.max(0, this.remainingBudgetCents - actual);
    this.spentCents += actual;
    if (options?.countStep) {
      this.stepCount += 1;
    }
    return actual;
  }

  /**
   * Record token usage metadata from an LLM call.
   */
  public recordTokens(usage?: TokenUsageMetadata | null): void {
    if (!usage) return;
    const prompt = sanitizeCent(usage.promptTokenCount);
    const output = sanitizeCent(usage.candidatesTokenCount);
    const reportedTotal = sanitizeCent(usage.totalTokenCount);
    const total = Math.max(prompt + output, reportedTotal);
    this.promptTokens += prompt;
    this.outputTokens += output;
    this.totalTokens += total;
  }

  public getTokenUsage(): TokenUsageTotals {
    return {
      promptTokens: this.promptTokens,
      outputTokens: this.outputTokens,
      totalTokens: this.totalTokens,
    };
  }

  public getPendingReservationCents(): number {
    return this.pendingReservationCents;
  }

  /**
   * Directly record spent cost and increment step count.
   */
  public recordExecution(costCent: number): boolean {
    const cost = sanitizeCent(costCent);
    if (this.stepCount >= this.maxSteps || cost > this.remainingBudgetCents) {
      return false;
    }
    this.remainingBudgetCents -= cost;
    this.spentCents += cost;
    this.stepCount += 1;
    return true;
  }

  public getRemainingCents(): number {
    return this.remainingBudgetCents;
  }

  public getSpentCents(): number {
    return this.spentCents;
  }

  public getStepCount(): number {
    return this.stepCount;
  }

  public getMaxSteps(): number {
    return this.maxSteps;
  }

  public isExhausted(): boolean {
    return this.remainingBudgetCents <= 0 || this.stepCount >= this.maxSteps;
  }

  public reset(newBudgetCents?: number): void {
    if (typeof newBudgetCents === 'number') {
      this.initialBudgetCents = sanitizeCent(newBudgetCents);
    }
    this.remainingBudgetCents = this.initialBudgetCents;
    this.spentCents = 0;
    this.pendingReservationCents = 0;
    this.stepCount = 0;
    this.promptTokens = 0;
    this.outputTokens = 0;
    this.totalTokens = 0;
  }
}
