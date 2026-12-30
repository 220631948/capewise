#!/usr/bin/env node
/**
 * ============================================================
 * FILE: bin/capewise-mcp.ts
 * PURPOSE:
 *   CLI binary entry point exposing CapeWise spatial intelligence and cadastre tools
 *   via standard Model Context Protocol (MCP) over StdioServerTransport. Enables
 *   desktop AI assistants (Cursor, Claude Desktop, Antigravity) to query Cape Town
 *   cadastre, zoning bulk envelopes, municipal rates, transit, and NDVI directly.
 *
 * RESPONSIBILITIES:
 *   - Initialize standard CapeWise MCP server with 6-tool spatial intelligence suite
 *   - Bind to standard I/O (stdin/stdout) via official StdioServerTransport
 *   - Route debug and lifecycle logging strictly to process.stderr (stdout reserved for JSON-RPC)
 *   - Handle process termination signals (SIGINT, SIGTERM) cleanly
 *
 * ARCHITECTURE ROLE:
 *   Local desktop execution counterpart to remote Express SSE transport (/api/mcp/sse)
 *   fulfilling the Dual-Transport architecture (Decision D19, AGENTS.md §13).
 *
 * KEY ELEMENTS:
 *   - main(): Async entry point configuring StdioServerTransport and connecting McpServer
 *   - process.stderr logging: Non-interfering operational diagnostics
 *
 * DEPENDENCIES:
 *   - @modelcontextprotocol/sdk/server/stdio.js (StdioServerTransport)
 *   - ../src/mcp/capewiseMcpServer.ts (createCapewiseMcpServer)
 *
 * DATA FLOW:
 *   Input:
 *     JSON-RPC 2.0 frames on process.stdin
 *   Output:
 *     JSON-RPC 2.0 responses on process.stdout, diagnostics on process.stderr
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Upgraded to official @modelcontextprotocol/sdk StdioServerTransport
 *     and integrated 6-tool spatial suite (search_parcels, get_property_dossier,
 *     compute_zoning_envelope, calculate_municipal_rates, query_overpass_transit, get_satellite_ndvi)
 *
 * AI AGENT NOTES:
 *   - Never write to process.stdout directly; stdout is strictly reserved for JSON-RPC protocol framing
 *   - Diagnostic messages must always go to process.stderr
 * ============================================================
 */

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

// Route all console output to stderr before loading server modules so
// transitive dependencies (e.g. Firebase/service initializers) never emit
// non-JSON-RPC frames onto process.stdout.
const writeStderrLog = (...args: unknown[]) => {
  const line = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  process.stderr.write(`${line}\n`);
};
console.log = writeStderrLog;
console.info = writeStderrLog;
console.debug = writeStderrLog;
console.warn = writeStderrLog;

async function main() {
  process.stderr.write('[capewise-mcp] Initializing CapeWise MCP Stdio Transport...\n');
  const { createCapewiseMcpServer } = await import('../src/mcp/capewiseMcpServer.ts');
  const server = createCapewiseMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write('[capewise-mcp] CapeWise MCP Stdio Server connected and operational.\n');
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.stack || err.message : String(err);
  process.stderr.write(`[capewise-mcp] Fatal error in stdio server: ${message}\n`);
  process.exit(1);
});
