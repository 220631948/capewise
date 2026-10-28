<!--
FILE: src/mcp/AGENTS.md
PURPOSE: Scoped engineering instructions for the outbound CapeWise MCP server.
LAST-VERIFIED: 2026-10-28
CHANGE NOTES:
  - 2026-10-28: Refreshed for current state; confirmed dual transport architecture.
  - 2026-10-09: Created per Master Task v3.0 directory-scoped instruction architecture.
-->

# CapeWise MCP Instructions (`src/mcp/AGENTS.md`)

This file governs the outbound Model Context Protocol (MCP) server implementation in `src/mcp/` and `bin/capewise-mcp.ts`. Universal platform rules remain in the repository root [`../../AGENTS.md`](../../AGENTS.md).

---

## 1. Architectural Scope & Transport Contracts

- **Core Module:** `src/mcp/capewiseMcpServer.ts` built with `@modelcontextprotocol/sdk`.
- **Dual Transport Architecture:**
  - **Stdio Transport:** Executable binary `bin/capewise-mcp.ts` for desktop clients (Claude Desktop, local IDE tooling).
  - **SSE Transport:** Mounted on Express server at `POST /api/mcp/sse` for remote clients.
- **Consumer of `src/agent-core/`:**
  - Exposes spatial computation, cadastral lookup, zoning information, and municipal valuation tools to external AI agents.
  - Adheres strictly to the tool registry and spatial invariants defined in [`../agent-core/AGENTS.md`](../agent-core/AGENTS.md) — cite that registry pointer, never restate a tool count (`AGENTS.md` §13).

---

## 2. MCP Invariants & Safety

1. **Schema Validation & Robustness:**
   - Validate all tool arguments with strict schemas before execution.
   - Tool execution failures must return structured MCP error responses, never crashing the stdio process or SSE connection.
2. **Data Scrubbing & Redaction:**
   - Never expose raw API keys or database connection strings in MCP tool schemas or tool results.
   - PII must be scrubbed before sending parcel records to external MCP callers.

---

## 3. Verification Commands

Before completing changes in `src/mcp/`, run and verify:

```bash
# Type check MCP server
npx tsc --noEmit

# Test MCP server tool handlers and stream
npx tsx scripts/test_capewise_mcp_server.ts
npx tsx scripts/test-stream-and-mcp.ts
```
