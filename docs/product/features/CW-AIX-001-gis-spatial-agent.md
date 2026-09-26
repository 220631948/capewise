<!--
 * ============================================================
 * FILE: docs/product/features/CW-AIX-001-gis-spatial-agent.md
 * PURPOSE:
 *   Technical specification for CapeWise GIS Spatial AI Agent, Hybrid DAG
 *   Planner, and Natural Language Query Copilot.
 *
 * RESPONSIBILITIES:
 *   - Document Agent Core architecture, tools, and execution loop.
 *   - Detail Gemini model tiers, prompt contracts, and PII guardrails.
 *   - Map UnifiedIntelligenceRail and MapRightRail streaming integration.
 *
 * ARCHITECTURE ROLE:
 *   Canonical product specification governing the EVIDENCE and DECISION stages
 *   in the CapeWise decision chain (ANALYSIS -> EVIDENCE -> DECISION).
 *
 * KEY ELEMENTS:
 *   - Pure TypeScript Agent Engine (src/agent-core/)
 *   - Express SSE streaming routes (/api/agent/run, /api/agent/stream)
 *   - UnifiedIntelligenceRail inside MapRightRail
 *
 * DEPENDENCIES:
 *   - src/agent-core/
 *   - server.ts
 *   - src/components/agent/UnifiedIntelligenceRail.tsx
 *   - src/components/map/rail/MapRightRail.tsx
 *
 * CHANGE NOTES:
 *   - 2026-09-21: Consolidated into MapRightRail tabbed context container.
 *
 * AI AGENT NOTES:
 *   - All spatial answers are advisory only. Never emit 'Approved' or 'Permit not required'.
 * ============================================================
 -->

---
id: CW-AIX-001
title: GIS Spatial AI Agent & Natural Language Query Copilot
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: AI & GIS Systems Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-AIX-001: GIS Spatial AI Agent & Natural Language Query Copilot

## Summary

Multi-modal spatial reasoning agent combining deterministic GIS tool execution (ArcGIS Open Data, Overpass OSM, cadastre lookups, DMS 2015 rules) with Gemini 3 Flash Preview DAG planning and streaming natural language explanations.

## User and Problem

- **Target User**: Property Analysts, Urban Planners, Land Surveyors, Real Estate Developers.
- **Job to be Done**: Ask conversational questions regarding spatial feasibility, statutory constraints, comparable valuations, and environmental risks (e.g. "Find all parcels in Camps Bay zoned GR2 within 200m of the beach").
- **Current Problem**: Answering spatial queries requires manually switching layers, measuring buffers, cross-referencing zoning sheets, and querying valuation registers.
- **Current Workaround**: Conducting manual multi-step GIS analysis in desktop software (QGIS/ArcGIS).

## Decision-Chain Alignment

Synthesizes the entire canonical chain from **ANALYSIS** into structured **EVIDENCE** and actionable **DECISION**:
`PROPERTY -> PARCEL -> ZONING -> PLANNING -> ENVIRONMENT -> ANALYSIS -> EVIDENCE -> DECISION`.

## Current Implementation

- **Agent Core Engine**: `src/agent-core/` (pure TypeScript, isomorphic, zero browser/server coupling).
- **Server Endpoints**: `server.ts` running on Azure App Service:
  - `POST /api/agent/run`: Synchronous plan DAG resolution.
  - `POST /api/agent/stream`: Server-Sent Events (SSE) streaming token output.
  - `POST /api/spatial-analyze`: Direct spatial context synthesis with Google GenAI.
- **Frontend UI**:
  - `src/components/agent/UnifiedIntelligenceRail.tsx`: Chat timeline, tool badge visualization, and evidence citations.
  - `src/components/map/rail/MapRightRail.tsx`: Consolidated tabbed floating container housing the GIS Agent and Market Chat.

## Model Selection & Prompt Architecture

- **Primary Planning Model**: `gemini-3-flash-preview` (sub-5ms deterministic DAG execution fallback).
- **High-Thinking Model**: `gemini-3.1-pro-preview` with `thinkingConfig: { thinkingBudgetTokens: 1024, thinkingLevel: "HIGH" }` for multi-criteria feasibility reviews.
- **General Stream Model**: `gemini-2.5-flash` for low-latency token streaming.

## Safety & Statutory Guardrails

```typescript
// Mandatory PII scrub before sending parcel payloads to LLM:
const scrubbedParcel = geminiService.scrubParcelData(parcel);
// Disallow legal determinations in prompt contract:
const FORBIDDEN_WORDS = [
  "Approved", "Compliant", "Safe to proceed",
  "No permit required", "Legally allowed", "Guaranteed"
];
```

- **Data Integrity**: Answers must clearly cite evidence tiers (Tier 0: computed, Tier 1: official CoCT open data, Tier 2: analytical synthesis).
- **PII Guardrail**: Owner names, identity numbers, and personal contact info are scrubbed client-side prior to API proxy dispatch.

## Requirements

- **Latency**: First response token must appear within 800ms of user submission.
- **Max Steps**: Execution capped at 8 tool invocations per query session.
- **Budget Control**: Tenant-isolated token tracking with graceful fallback on quota saturation.
