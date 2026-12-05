---
description: Rule-based spatial agent loop contract, planner input references, evidence tiers, and proxy egress enforcement
paths:
  - "src/agent-core/**"
  - "server.ts"
  - "scripts/poc6-demo.ts"
---

## Source of record (adapter — introduces no facts)

Upstream chain this file compresses, in precedence order:

1. `docs/engineering/domains/agent-core.md`
2. `src/agent-core/AGENTS.md`
3. `docs/engineering/domains/agent-core.md`

AGENTS.md: adapters may compress, never extend. Any line below that is not traceable to the chain above is a defect — promote the fact upstream, then delete it here. Do not fix drift by editing this file.


# Agent Core (adapter)

- Stateless engine per request: `createEngine({ fetch, now, newId, parcelLookup? })`; `MAX_STEPS = 8`; a missing `$step` ref fails fast — never fabricate input.
- Evidence ladder: Tier 0 `computed`, Tier 1 wire data (`cct-open-data`, `osm`), Tier 2 `ana-intelligence`. External wire data is never Tier 0.
- Egress dual-write: `tool.egress` declarations MUST stay in sync with the `/api/proxy` `allowedDomains` allowlist in `server.ts`; adding to one place only yields a runtime-failing tool.
- Tool registry: `src/agent-core/tools/registry.ts` is the canonical list (15 tools as of 2026-10-06, runtime-verified; cite the pointer, never line-count — the CCT tools are spread in. "9" and "18" were both stale).
- Gates: `npx eslint --quiet src/agent-core server.ts scripts/poc6-demo.ts` + `npx tsc --noEmit` (0 errors) + `npx tsx scripts/poc6-demo.ts`.

Read `docs/engineering/domains/agent-core.md` before editing these paths.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
