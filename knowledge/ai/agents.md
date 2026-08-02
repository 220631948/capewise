# AI Agents & Collaboration Rules

(Note: See `/AI_COLLABORATION.md` for the core execution contract).

This directory governs how AI integrates into the CapeWise platform functionally.

## 1. Platform AI Philosophy
* AI is a **Spatial Co-pilot**, not a magic wand.
* AI must be grounded in verified municipal data (PostGIS queries, Official Valuations).
* AI outputs must be reproducible and auditable.

## 2. Agent Boundaries
When we introduce AI agents (e.g., using LangChain or custom orchestrators in FastAPI):
* **Read-Only Scope:** Agents performing analysis are granted read-only database connections. They cannot execute DML/DDL that modifies tenant cadastre data unless explicitly supervised.
* **Tool Constraints:** MCP (Model Context Protocol) tools provided to agents will strictly limit spatial radii (e.g., max 5km buffer) to prevent run-away token costs and database lockups.
