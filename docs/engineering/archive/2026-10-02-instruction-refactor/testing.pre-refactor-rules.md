---
paths:
  - "test*.js"
  - "test*.ts"
  - "scripts/**"
  - "e2e/**"
---

# Testing rules

- No unified test framework: tests are standalone scripts (`test-express.js`, `test_endpoints.js`, …). Run one with `npx tsx <path-to-test>.ts` (or `node` for `.js`).
- Playwright (`@playwright/test`) is available for E2E; prefer a11y snapshots over screenshots for actions.
- Pre-merge gate is always `npm run lint` (`eslint src/ && tsc --noEmit`) — not a test suite.
- Agent-core changes additionally gate on `npx tsx scripts/poc6-demo.ts`.
- Match existing script style when adding a test; do not introduce a new framework without an ADR.
