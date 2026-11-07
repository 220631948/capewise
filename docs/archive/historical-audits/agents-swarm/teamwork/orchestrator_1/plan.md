<!--
FILE: docs/archive/historical-audits/agents-swarm/teamwork/orchestrator_1/plan.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Master Orchestration Plan: CapeWise Geospatial Decision Platform Evolution

## Executive Summary
Evolve CapeWise from a property/parcel portal into an authoritative South African Urban Property Intelligence & Geospatial Decision Platform by selectively adapting God's Eye View capabilities (automated open data discovery, unified geospatial provider abstraction, centralized data governor, spatial multi-layer reasoning, and temporal/environmental analysis) anchored on Cape Town / Western Cape municipal registries and MapLibre/Deck.gl.

## Phase Breakdown

### Phase 0: Survey & Architecture Discovery
- **Action**: Spawn 3 Explorers in parallel.
  - Explorer 1 (Spatial Context & Providers): Map current property selection, ERF queries, zoning (DMS), valuation roll, weather (Open-Meteo), scripts/test_spatial_context_providers.ts.
  - Explorer 2 (Backend Federation & Catalog): Map Express endpoints (/api/spatial/catalog, /api/gemini, server.ts), DataGovernor, ArcGIS/CKAN connectors, Firestore caching, scripts/security-guardrails.test.ts, scripts/auth-guard.test.ts.
  - Explorer 3 (Agent Core & UI/UX): Map src/agent-core (dual-mode planner, DAG execution, spatial tools), RightDetailDrawer, Command Bar, zoom gating, tile caching.
- **Output**: Detailed architectural survey handoffs.

### Phase 1: Feature Inventory & Global Decomposition (PROJECT.md)
- Synthesize explorer findings into `PROJECT.md` at `.agents/teamwork/PROJECT.md` (or root if required).
- Enumerate every requirement (R1-R5) and acceptance criterion (A1-A4) in Feature Inventory.
- Assign all features to defined Milestones (M1-M5 + E2E Testing Track).

### Phase 2: Implementation & E2E Testing Tracks
- **Track 1: Implementation Track** (M1 - M5):
  - M1: Property-Centric Spatial Context Assembler & Dossier (R1, A1)
  - M2: Hybrid Data Intelligence & Federation Pipeline (/api/spatial/catalog, DataGovernor, ArcGIS/CKAN) (R2, A2)
  - M3: Hybrid DAG Spatial Intelligence & Execution Engine (src/agent-core, Gemini DAG, Turf.js vs backend) (R3, A3)
  - M4: Contextual UI/UX Integration (RightDetailDrawer, Spatial Command Bar, Live Telemetry) (R4)
  - M5: Zoom-Gated Performance, Tile Caching & Security Guardrails (R5, A4)
- **Track 2: E2E Testing Track**:
  - Independent test runner and suite creation (Tiers 1-4).
  - Validation against scripts/test_spatial_context_providers.ts, scripts/security-guardrails.test.ts, scripts/auth-guard.test.ts, npm run lint.
  - Publish TEST_READY.md.

### Phase 3: Final Verification & Audit
- Pass 100% E2E tests and automated test suites.
- Adversarial Challenger stress testing.
- Forensic Auditor integrity verification (CLEAN verdict required).
- Comprehensive Handoff to Sentinel.
