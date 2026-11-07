<!--
FILE: docs/agent/agent-architecture.md
PURPOSE: Agent capability, contract, or tool-inventory reference.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Agent Architecture — CapeWise Spatial Intelligence

> **Generated:** 2026-09-06 | **Purpose:** 4-role agent design + plan→execute→observe→reflect loop, evidence-grounded and budget-governed (D2, D11, D12, D13, D14).

## 1. Agent Roles (4-role design)

```
┌────────────────────────────────────────────────────────────┐
│                    ORCHESTRATOR (Planner)                   │
│  Receives NL query → decomposes into sub-goals             │
│  Chooses tools → assembles plan → supervises execution     │
│  Manages evidence chain → produces final answer            │
└──────┬─────────────────────────────────────────────────────┘
       │ dispatches sub-goals
       ▼
┌────────────────────────────────────────────────────────────┐
│  ANALYST (Execute)          │  EVIDENCE GUARDIAN (Observe)  │
│  Runs spatial tools          │  Validates EPSG:4326          │
│  Buffers, intersects, joins  │  Null-island checks           │
│  Queries parcels/zoning      │  Links evidence to claims     │
└───────────┬──────────────────┴──────────────┬──────────────┘
            │                                  │
            └───────┐                  ┌───────┘
                    ▼                  ▼
┌────────────────────────────────────────────────────────────┐
│                    PROVENANCE LEDGER                        │
│  Tier 0 (ephemeral) → Tier 1 (AnalysisObjects, bi-temporal) │
│  → Tier 2 (Sealed Findings, ADR-0004)                      │
└────────────────────────────────────────────────────────────┘
```

## 2. Agent Loop (plan → execute → observe → reflect)

```
         ┌──────────┐
         │  NL task │
         └────┬─────┘
              ▼
      ┌───────────────┐
      │ 1. PLAN       │  parse NL → intent → tool-call plan
      └──────┬────────┘
             ▼
      ┌───────────────┐
      │ 2. EXECUTE    │  invoke Tool[] with inputs (buffered, intersected)
      └──────┬────────┘
             ▼
      ┌───────────────┐
      │ 3. OBSERVE    │  validate geometry, capture EvidenceItems, cost
      └──────┬────────┘
             ▼
      ┌───────────────┐
      │ 4. REFLECT    │  assess completeness, decide: converge or iterate
      └──────┬────────┘
             ▼
   did it converge? ──no──▶ back to PLAN (bounded iterations)
             │ yes
             ▼
      ┌───────────────┐
      │ 5. ANSWER     │  evidence-cited answer + provenance + badges
      └───────────────┘
```

## 3. Agent Core Modules

```
src/agent-core/
├── types.ts               # CapeWiseTool, ToolResult, AgentPlan, EvidenceItem, AgentContext
├── gateway.ts             # HTTP adapter (wraps Express /api routes as Tool handlers)
├── tools/
│   ├── registry.ts        # Tool[] registry + lookup by name
│   ├── cctParcels.ts      # /api/proxy → CoCT parcels
│   ├── cctZoning.ts       # /api/proxy → CoCT zoning
│   ├── cctValuations.ts   # /api/proxy → CoCT valuations
│   ├── spatialBuffer.ts   # Turf.js buffer (local, no egress)
│   ├── spatialIntersection.ts # Turf.js intersect parcels ∩ buffer
│   ├── parcelLookup.ts    # cctOpenDataClient 3-tier cadastre
│   └── osmQuery.ts        # (Phase 2) Overpass API
├── loop.ts                # plan→execute→observe→reflect state machine
├── planner/
│   └── deterministicPlanner.ts # NL→intent→tool-plan (rule-based v0)
└── index.ts               # AgentEngine facade entry
```

## 4. Evidence Chain (D14)

Every tool call returns `EvidenceItem[]`:

```typescript
interface EvidenceItem {
  id: string;
  source: string;            // 'cct-open-data', 'osm', 'stac-sentinel2'
  sourceUrl: string;         // upstream URL
  toolName: string;          // which tool produced it
  capturedAt: string;        // ISO timestamp
  geometryType: 'point' | 'polygon' | 'multipolygon';
  confidence: 'high' | 'medium' | 'low';  // source-grade confidence
  tier: 0 | 1 | 2;           // ephemeral / analysis object / sealed
  assertions: string[];      // what claims this evidence supports
}
```

**Discipline:** either an answer is fully grounded in at least one `EvidenceItem`, or it is explicitly labeled `[general knowledge]`. Never fabricate sources.

## 5. Tenancy & Auth (D13)

- Every `ToolContext` carries `userId`, `tenantId`, `sessionId`
- `requiresAuth` tools verify Firebase ID token
- `super_admin` / `tenant_admin` / `standard_user` role checks enforced at gateway
- Per-tenant budget (`budgetRemaining`) enforced in loop before each tool call

## 6. Cost Governance (D10)

- Each tool declares `costEstimate` (ZAR cents)
- Loop maintains running `totalCostZarCents`
- If `budgetRemaining < nextTool.costEstimate` → partial answer with `[budget-limited]` badge (D15)
- Estimator resets per session; tracked per tenant

## 7. Observability (D16 — GCP-native only)

- Every loop step writes structured `agentTrace` to Cloud Logging
- `traceId` correlated across tool calls and evidence items
- No third-party observability vendors (GCP-native only)

## 8. Deployment Targets

| Target | Use | When |
|---|---|---|
| Express dev server (server.ts) | Local dev / demo | Phase 1 |
| Cloud Run service | Production agent API | Phase 4 |
| Cloud Function | Legacy gisAgent (keep for backward compat) | Retain |

`agent-core` lives in `src/` (shared). Phase 4 extracts it to a shared package so both Express dev and Cloud Run consume the same engine.
