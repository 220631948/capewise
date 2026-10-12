---
description: Test execution, CI gates, proof taxonomy, and completion protocol rules
applyTo: "scripts/**,**/*.test.ts,**/*.spec.ts,e2e-verification/**,playwright.config.ts"
---

Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.

- There is no unified test framework and no bare `npm test`: the one wired script is `npm run test:quality`; other demos run via `npx tsx <file>`.
- Run a single file with `npx tsx <file>`; match existing script style when adding one.
- CI gates on `npm run test:quality` (plus `npx eslint "src/" --quiet`, `npx tsc --noEmit`, build, and gitleaks) in the `validate` job of `.github/workflows/ci.yml`.
- Regression pin: `src/services/planning/capewise-quality.regression.test.ts` must keep passing; it asserts route/rate-limit/valuation invariants — update only with intent.
- Playwright E2E: run `npx playwright test`; specs live in `e2e-verification/` only — never add Playwright specs elsewhere.
- Never claim coverage numbers — coverage is not measured in this repo.
- Never add a test framework or runner without an ADR.
- **Proof Discipline (AGENTS.md §10):** Every statement must be classified as `FACT`, `ASSUMPTION`, `INFERENCE`, `PROPOSED CHANGE`, or `VERIFIED RESULT`. Never claim green without pasted command output.
- **Completion Protocol (AGENTS.md §11):** Non-trivial changes require a docs sync pass (`docs-writer`) and a `.ai-memory/` session record before declaring completion.
- Agent-core changes additionally gate on the POC 6 demo: `npx eslint --quiet src/agent-core server.ts scripts/poc6-demo.ts` + `npx tsc --noEmit` + `npx tsx scripts/poc6-demo.ts`.

Canonical: `docs/engineering/ENGINEERING-CHECKLIST.md` §N, `docs/engineering/AI-AGENT-GOVERNANCE.md` §A, §G, `docs/engineering/domains/agent-core.md`, AGENTS.md §9, §10, §11.

Behaviour is governed by AGENTS.md §18 (plan before code, smallest correct change, fetch upstream before branching, subagent ownership, own the bug through verification, evidence before "done", maintain `.ai-memory`, governance markers stay out of user-reachable output). Those ten rules apply to every path in this file and are not restated here.

Gate correction (2026-10-06): there is no `test:security`, `test:cct`, or `test:planning` npm script — do not list or invoke them. `npm run test:quality` is the real regression suite.
