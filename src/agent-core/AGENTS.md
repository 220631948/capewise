<!--
FILE: src/agent-core/AGENTS.md
PURPOSE: Scoped instructions for the agent-core subsystem. Covers execution boundaries,
         tool registry, MCP/egress contracts, and safe agent development patterns.
LAST-VERIFIED: 2026-10-28 (scope re-checked; local escalation added)
CHANGE NOTES:
  - 2026-10-09: created as part of §20 nested instruction system.
  - 2026-10-28: added local escalation triggers. No invariant changed.
-->

# src/agent-core/ — Subsystem Instructions

Compressed adapter. Root `AGENTS.md` decides on conflict. The full agent-core contract lives in
root `AGENTS.md` §13 and `docs/engineering/domains/agent-core.md`; this file adds only what is
local to this directory.

## Scope

These instructions apply when reading or modifying any file under `src/agent-core/`.

## Architecture invariants (AGENTS.md §13)

- Pure TypeScript only — no framework imports, no `import express` or `import firebase`
  inside agent-core itself. Those are injected via the `createEngine()` factory.
- `createEngine({ fetch, now, newId, parcelLookup? })` → `{ run(nlQuery, ctx) }`
  constructed per request; never hold shared mutable state across requests.
- `ctx = { userId, tenantId, sessionId, traceId, budgetRemainingCent }` — always propagate
  `traceId` through every tool call and log line.
- `MAX_STEPS = 8`; deterministic planner emits `$step` refs — a missing referenced step
  **fails fast**, never fabricates input.
- Tool count: derive from `registry.ts` at runtime via `widen(...)`; do not hardcode a count.

## Egress declarations

Two boundaries, not one:

1. **Browser gateway (`/api/proxy`).** A host the browser reaches through the proxy must appear
   in both `tool.egress` (when an agent tool represents it) and `allowedDomains` in `server.ts`.
   Missing either breaks the call.
2. **Direct server-side egress.** Hosts fetched by dedicated `/api/*` routes are declared in
   `tool.egress` but deliberately absent from `allowedDomains`; adding them would widen the
   browser-reachable proxy surface. Record each one in the inventory in
   `docs/engineering/domains/agent-core.md` § Egress enforcement.

## Evidence tiers

| Tier | Source | Label |
|---|---|---|
| `0` | Computed locally | no label needed |
| `1` | Open data (CoCT/OSM) | attribution required |
| `2` | Ana-intelligence | `AI-generated insight` |

Agent is **forbidden** from asserting numeric valuations, zoning codes, areas, or
coordinates without verifiable tier-0 or tier-1 evidence (D9).

## Build gate for agent-core changes

```bash
npx eslint --quiet src/agent-core server.ts scripts/poc6-demo.ts
npx tsc --noEmit
npx tsx scripts/poc6-demo.ts   # smoke demo
```

All three must pass before marking any agent-core change complete.

## PII

Call `scrubParcelData()` (from `src/services/geminiService.ts`) on every parcel payload
before it leaves agent-core toward any LLM endpoint. Never log raw parcel or user PII.

## Local escalation

Stop and ask before: adding a host to `tool.egress` (it is half of a two-file contract, see Egress
above); registering or widening a tool's capability; raising `MAX_STEPS` or touching budget
enforcement; relaxing the D9 evidence prohibition; or importing a framework into agent-core.
Root `AGENTS.md` §11 owns the general approval ladder; these are only the local triggers.
