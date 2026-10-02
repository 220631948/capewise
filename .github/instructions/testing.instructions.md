---
description: Test execution, CI gate, and E2E placement rules for scripts and specs
applyTo: "scripts/**,**/*.test.ts,**/*.spec.ts,e2e-verification/**,playwright.config.ts"
---

Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.

- There is no unified test framework: tests are `tsx --test` scripts wired through
  package.json (`test:security`, `test:cct`, `test:planning`). No bare `npm test` exists.
- Run a single file with `npx tsx --test <file>`; match existing script style when adding one.
- CI gates on `npm run test:security` (plus `npx eslint --quiet`, `npx tsc --noEmit`,
  build, and the quality regression job).
- Regression pin: `src/services/planning/capewise-quality.regression.test.ts` must keep
  passing; it asserts route/rate-limit/valuation invariants — update only with intent.
- Playwright E2E: run `npx playwright test`; specs live in `e2e-verification/` only —
  never add Playwright specs elsewhere.
- Never claim coverage numbers — coverage is not measured in this repo.
- Never add a test framework or runner without an ADR.
- Never claim green without pasted command output (AGENTS.md §10 proof discipline).
- Agent-core changes additionally gate on the POC 6 demo:
  `npx eslint --quiet src/agent-core server.ts scripts/poc6-demo.ts` + `npx tsc --noEmit`
  + `npx tsx scripts/poc6-demo.ts`.

Canonical: `docs/engineering/ENGINEERING-CHECKLIST.md`,
`docs/engineering/domains/agent-core.md`, AGENTS.md §9, §11.
