---
paths:
  - "test*.js"
  - "test*.ts"
  - "scripts/**"
  - "e2e/**"
---

# Testing rules (adapter)

- There is NO `npm test`. The convention is `tsx --test` npm scripts: `npm run test:security`, `npm run test:cct`, `npm run test:planning`.
- CI DOES gate on `npm run test:security` (plus eslint, `tsc --noEmit`, build, and the quality regression `npx tsx src/services/planning/capewise-quality.regression.test.ts`) in the `gate` job of `.github/workflows/ci.yml` — the old "not a test suite" framing is retired.
- E2E: Playwright (`playwright.config.ts`, testDir `e2e-verification/`), run `npx playwright test`; it is not wired to an npm script. Prefer a11y snapshots over screenshots.
- Legacy `test-express.js` / `test_endpoints.js` live in `scripts/archive/`. Agent-core changes additionally gate on `npx tsx scripts/poc6-demo.ts`.

Read the testing counterpart under `.github/instructions/` plus `docs/engineering/ENGINEERING-CHECKLIST.md`, and `docs/engineering/domains/git-and-ci.md` for the full gate contract.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
