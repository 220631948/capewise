<!--
 * ============================================================
 * FILE: docs/architecture/carto-strategy.md
 * PURPOSE:
 *   Specifies the CARTO integration strategy under the active ~9-month
 *   agent subscription, defining the H2 delegable engine model and
 *   enforcing the zero-lock-in portability guarantee.
 *
 * RESPONSIBILITIES:
 *   - Define CARTO integration boundary via MCP Server and OAuth M2M
 *   - Detail delegable capabilities: H3 spatial indexing, heavy spatial SQL, workflows
 *   - Enforce system of record separation (CapeWise owns state and tenancy)
 *   - Provide concrete migration / fallback plan if subscription expires
 *
 * ARCHITECTURE ROLE:
 *   Strategic integration blueprint for third-party spatial engine.
 *
 * KEY ELEMENTS:
 *   - H2 Delegable Engine Hypothesis (Decision D3)
 *   - CARTO MCP Server (https://<region>.api.carto.com/mcp/<account_id>)
 *   - Automatic fallback to PostGIS, Turf.js, and BigQuery
 *
 * DEPENDENCIES:
 *   - @modelcontextprotocol/sdk, src/agent-core/types.ts
 *
 * DATA FLOW:
 *   Input: Spatial SQL query or workflow execution request
 *   Output: Aggregated H3 clusters, spatial join results, published map URLs
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Formally documented H2 portability model under D3.
 *
 * AI AGENT NOTES:
 *   - Never tightly couple core database schemas to CARTO proprietary formats.
 * ============================================================
 -->

# CARTO Integration & Portability Strategy

## 1. Context & Opportunity
The project holds an active **~9-month CARTO subscription**. The objective is to extract maximum analytical value from CARTO while ensuring CapeWise remains 100% functional if the subscription is not renewed.

## 2. The H2 Delegable Engine Model (Decision D3)
- **CapeWise is the System of Record**: Owns user authentication, multi-tenancy, project workspaces, custom drawings, and durable Evidence Ledgers.
- **CARTO is a Delegable Compute Accelerator**: Consumed exclusively via its native **MCP Server** (`https://<region>.api.carto.com/mcp/<account_id>`) over OAuth M2M credentials.
- **Delegated Capabilities**:
  1. *H3 Spatial Indexing & Quadbin Aggregations*: Converting 700k parcel points into multi-resolution hexagonal density maps.
  2. *CARTO Workflows as MCP Tools*: Executing published multi-criteria spatial suitability models.
  3. *Heavy Spatial SQL Pushdown*: Running complex distance and clustering queries against BigQuery tables.

## 3. Zero-Lock-In Portability Guarantee
- All CARTO invocations pass through the abstract `CapeWiseTool` gateway interface.
- If the CARTO subscription lapses at month 9, the tool gateway automatically routes queries to:
  - Local **Turf.js** for vector buffers and intersections.
  - Local **PostgreSQL / PostGIS** for spatial joins.
  - Native **Google BigQuery (`ST_*` functions)** for macro-aggregations.
- Zero client code refactoring and zero database migrations required.
