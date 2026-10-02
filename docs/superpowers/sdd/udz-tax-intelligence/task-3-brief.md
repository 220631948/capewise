# Task 3 brief — Planner NL extraction for tax queries

## TASK

Replace the hardcoded `capexZar: 10000000, projectType: 'refurbishment'` planner
input for `tax_udz_inquiry` with deterministic extraction from the query text,
with validated documented defaults.

## PURPOSE

Every tax NL query currently plans an identical R10m refurbishment regardless of
what the user asked ("R50m new building in the CBD" plans R10m refurbishment),
producing misleading agent answers. Extraction makes the agent's first step
reflect the request.

## USER VALUE

Tax simulations start from the amounts and project kinds users actually mention.

## SCOPE

- `src/agent-core/planner/deterministicPlanner.ts` only (plus tests):
  - Add and export `extractTaxInputs(query): { capexZar: number; projectType: UdzProjectType }`.
  - Amount parsing (case-insensitive): `R` prefix optional; supports
    `10m / 10 million / 10,000,000 / 10000000 / 2.5m / R 25 m`; multiplier
    suffixes k/m/b (thousand/million/billion). Take the first valid amount.
  - Project-type keywords: refurbish/renovat/convert/upgrade/fit-out →
    `refurbishment`; new build/erect/construct/develop (building) →
    `new_erection`; low-cost / low cost / affordable / rdp / low-income /
    low income → `low_cost_residential`. Default `refurbishment`.
  - Validation: capex must be finite, > 0, ≤ 10_000_000_000; else default
    `10_000_000`. Never emit an invalid project type. Round to whole Rand.
  - Wire into `plan()` tax branch: `input: { capexZar, projectType, coord: center }`.
  - Fix the stale header: PURPOSE "three intents" → four (add tax_udz_inquiry);
    KEY ELEMENTS gains `extractTaxInputs`; CHANGE NOTES gains one dated line.
- `scripts/test-udz-tax.ts` (append-only section 8): extraction cases —
  `R50m new building` → 50,000,000/new_erection; `refurbish R2.5 million` →
  2,500,000/refurbishment; `low-cost housing R20m` → low_cost_residential;
  plain `tax incentive?` → defaults 10,000,000/refurbishment; `R-5m` / `R0` →
  defaults; plan() end-to-end for `Calculate UDZ depreciation for a R50m new
  erection` yields step-1 input capex 50,000,000 + new_erection.
- Gates: tsc, eslint on touched files, full tax suite, diff-check — all green.
- Commit ONLY allowlisted files: `feat(udz-tax): extract capex and project type in tax planner (task 3)`.

## OUT OF SCOPE

LLM parsing; other intents; tool/service/UI changes; currency other than ZAR;
pushing/merging; non-allowlisted files.

## FILES / MODULES

Allowlist:
- `src/agent-core/planner/deterministicPlanner.ts`
- `scripts/test-udz-tax.ts` (append-only additions)

## INTERFACES

New export `extractTaxInputs`. `plan()` output shape unchanged (same steps, same
tool names); only step-1 input values vary. `AgentIntent` unchanged.

## DEPENDENCIES

Import `UdzProjectType` type from `../types`? Check what the planner already
imports — it imports AgentIntent/AgentPlan/AgentPlanStep/RunRequest from
`../types`. If `UdzProjectType` lives in `@/types/tax`, import type from there
(verify path convention used by agent-core before writing).

## ACCEPTANCE CRITERIA

1. All extraction cases above pass; defaults preserved for amount-less queries
   (existing planner test expectations keep passing).
2. No invalid capex or project type can reach the tool input from any string
   input (fuzz mentally: empty string, `R`, `Rabc`, negative, huge).
3. Header truthful (four intents documented).
4. Gates green; only allowlisted files committed.

## TEST REQUIREMENTS

Append-only section 8 in the tax suite. Quote new passing lines in report.

## SECURITY REQUIREMENTS

Pure string parsing; clamp outputs; no regex ReDoS patterns (keep patterns
simple, bounded, no nested quantifiers). No egress.

## GIS REQUIREMENTS

`coord: center` passthrough unchanged (may be undefined, as today).

## ACCESSIBILITY / PERFORMANCE REQUIREMENTS

None (planner is synchronous sub-millisecond logic; keep it so).

## EVIDENCE REQUIREMENTS

Report quotes gate outputs + commit SHA + extraction case results.

## STOP CONDITIONS

- If wiring extraction breaks existing planner tests, fix extraction (not the
  old expectations) unless an old expectation contradicts this brief — then stop
  and report (NEEDS_CONTEXT).
- Never commit non-allowlisted files; never push.
