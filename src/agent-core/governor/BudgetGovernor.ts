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
 *   - BudgetGovernor: Class managing stateful run budget and step counter
 *   - sanitizeCent: Pure integer cent sanitizer
 *   - formatZarCents: Formatter utility ("R 12.50")
 * ============================================================
 */

export const MAX_STEPS = 8;
export const DEFAULT_STEP_COST_CENTS = 50; // R0.50 default per tool invocation
export const DEFAULT_BUDGET_CENTS = 5000; // R50.00 default run budget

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
   * Atomically reserve funds for a pre-step operation (such as LLM planning)
   * without checking or consuming one of the MAX_STEPS tool execution slots.
   */
  public reservePreStep(costCent: number): ReservationResult {
    const cost = sanitizeCent(costCent);

    if (cost > this.remainingBudgetCents) {
      return {
        allowed: false,
        reservedCent: 0,
        remainingCent: this.remainingBudgetCents,
        reason: `Cannot reserve ${formatZarCents(cost)} for planning; remaining is ${formatZarCents(this.remainingBudgetCents)}`,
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
   * Settle a pre-step reservation to the actual metered cost without
   * incrementing the tool step counter. Refunds any unused reservation or
   * deducts any positive delta up to the remaining budget.
   */
  public commitPreStep(reservedCent: number, actualCostCent?: number): number {
    const reserved = sanitizeCent(reservedCent);
    const released = Math.min(reserved, this.pendingReservationCents);
    this.pendingReservationCents -= released;

    const desired = actualCostCent === undefined ? released : sanitizeCent(actualCostCent);
    if (desired <= released) {
      const refund = released - desired;
      this.remainingBudgetCents += refund;
      this.spentCents += desired;
      return desired;
    }

    const extraNeeded = desired - released;
    const extraCharged = Math.min(extraNeeded, this.remainingBudgetCents);
    this.remainingBudgetCents -= extraCharged;
    const totalCharged = released + extraCharged;
    this.spentCents += totalCharged;
    return totalCharged;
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
  }
}
