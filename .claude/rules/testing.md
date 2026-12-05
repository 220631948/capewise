---
paths:
  - "test*.js"
  - "test*.ts"
  - "scripts/**"
  - "e2e-verification/**"
---

## Source of record (adapter — introduces no facts)

Upstream chain this file compresses, in precedence order:

1. `AGENTS.md` — "Exact commands", "Completion protocol"
2. `docs/TESTING.md`
3. `docs/engineering/domains/scripts-and-tooling.md`

AGENTS.md: adapters may compress, never extend. Any line below that is not traceable to the chain above is a defect — promote the fact upstream, then delete it here. Do not fix drift by editing this file.


# Testing rules (adapter)

- There is NO `npm test`. The one wired test script is `npm run test:quality` (runs `src/services/planning/capewise-quality.regression.test.ts`); other demos run individually via `npx tsx <file>`.
- CI DOES gate on that quality regression (plus eslint, `tsc --noEmit`, build, and gitleaks) in the `validate` job of `.github/workflows/ci.yml` — the old "not a test suite" framing is retired.
- E2E: Playwright (`playwright.config.ts`, testDir `e2e-verification/`), run `npx playwright test`; it is not wired to an npm script. Prefer a11y snapshots over screenshots.
- Legacy `test-express.js` / `test_endpoints.js` live in `scripts/archive/`. Agent-core changes additionally gate on `npx tsx scripts/poc6-demo.ts`.

Read the testing counterpart under `.github/instructions/` plus `docs/engineering/ENGINEERING-CHECKLIST.md`, and `docs/engineering/domains/git-and-ci.md` for the full gate contract.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
