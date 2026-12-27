<!--
FILE: src/mcp/AGENTS.md
PURPOSE: Scoped engineering instructions for the outbound CapeWise MCP server.
LAST-VERIFIED: 2026-12-24 (Streamable HTTP transport contract verified against server.ts)
CHANGE NOTES:
  - 2026-10-09: Created per Master Task v3.0 directory-scoped instruction architecture.
  - 2026-10-28: corrected the SSE transport contract — the mount point was recorded as a POST, but the stream is `GET /api/mcp/sse`; client messages POST to `/api/mcp/messages` (legacy `/api/mcp/message` also registered). Local escalation section added.
  - 2026-12-24: migrated remote transport from deprecated `SSEServerTransport` (`/api/mcp/sse`, `/api/mcp/messages`, `/api/mcp/message`) to `StreamableHTTPServerTransport` at `/api/mcp` (`POST`, `GET`, `DELETE`) with `mcp-session-id` header routing and principal-bound session ownership; migrated tool registrations to `server.registerTool()`.
-->

# CapeWise MCP Instructions (`src/mcp/AGENTS.md`)

This file governs the outbound Model Context Protocol (MCP) server implementation in `src/mcp/` and `bin/capewise-mcp.ts`. Universal platform rules remain in the repository root [`../../AGENTS.md`](../../AGENTS.md).

---

## 1. Architectural Scope & Transport Contracts

- **Core Module:** `src/mcp/capewiseMcpServer.ts` built with `@modelcontextprotocol/sdk` (`server.registerTool()`).
- **Dual Transport Architecture:**
  - **Stdio Transport:** Executable binary `bin/capewise-mcp.ts` for desktop clients (Claude Desktop, local IDE tooling).
  - **Streamable HTTP Transport:** Mounted on the Express host at `/api/mcp` (`POST /api/mcp`, `GET /api/mcp`, `DELETE /api/mcp`) behind `mcpLimiter` and `authenticateMcp` using `StreamableHTTPServerTransport`.
    Clients initialize a stateful session via `POST /api/mcp`, receive a server-generated `mcp-session-id` header, and include `mcp-session-id` on subsequent `POST`, `GET` (SSE stream), and `DELETE` (session termination) requests. Sessions are bound to the opening caller principal via `src/server/mcpSessionOwnership.ts` and cleaned up on close or TTL expiry. Root `AGENTS.md` §13 stays transport-method-neutral — the verified methods live here, so re-grep `server.ts` before changing either side.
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
npx tsx --test scripts/capewise-mcp-server.test.ts
npx tsx --test scripts/stream-and-mcp.test.ts
```

## 4. Local escalation

Stop and ask before: adding, removing or re-methoding an MCP transport route; exposing a new tool to
external callers (it widens the outbound surface and its egress hosts); changing auth on either
transport; or relaxing PII scrubbing on tool results. Root `AGENTS.md` §11 owns the general approval
ladder; these are only the local triggers.
