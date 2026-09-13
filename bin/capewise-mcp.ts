#!/usr/bin/env node
/**
 * ============================================================
 * FILE: bin/capewise-mcp.ts
 * PURPOSE:
 *   Outbound stdio MCP server for the CapeWise platform (Decision D19).
 *   Exposes CapeWise geospatial analysis and urban property tools directly
 *   to local AI desktops (Claude Desktop, Cursor, Antigravity) via the
 *   Model Context Protocol (MCP) standard JSON-RPC 2.0 interface.
 *
 * RESPONSIBILITIES:
 *   - Listen on process.stdin for JSON-RPC 2.0 requests.
 *   - Respond to initialize, notifications/initialized, tools/list, and tools/call.
 *   - Route tool invocations to the agent-core tool registry with isolated context.
 *   - Return structured content blocks and diagnostic errors to process.stdout.
 *   - Log debug traces exclusively to process.stderr (keeping stdout clean for JSON-RPC).
 *
 * ARCHITECTURE ROLE:
 *   CLI binary entry point for local MCP execution. Complements the remote
 *   SSE transport (/api/mcp/sse) in server.ts to form the Dual-Transport MCP
 *   layer.
 *
 * KEY ELEMENTS:
 *   - main(): Stdio message framing and JSON-RPC dispatch loop
 *   - handleRpc(request, registry): JSON-RPC method router
 *
 * DEPENDENCIES:
 *   - readline (node:readline)
 *   - crypto (node:crypto)
 *   - ../src/agent-core/index.ts (createDefaultRegistry)
 *
 * DATA FLOW:
 *   Input: JSON-RPC lines on process.stdin
 *   Output: JSON-RPC responses on process.stdout
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Initial Dual-Transport CLI implementation per Decision D19.
 *
 * AI AGENT NOTES:
 *   - NEVER write debug logs or info text to process.stdout; stdout is reserved
 *     strictly for valid JSON-RPC framing. All logs go to process.stderr.
 * ============================================================
 */

import readline from 'node:readline';
import crypto from 'node:crypto';
import { createDefaultRegistry } from '../src/agent-core/index.ts';

const deps = {
  fetch: globalThis.fetch.bind(globalThis),
  now: () => new Date(),
  newId: () => crypto.randomUUID(),
};

const registry = createDefaultRegistry(deps);

function sendResponse(id: string | number | null, result?: unknown, error?: { code: number; message: string; data?: unknown }) {
  const payload = {
    jsonrpc: '2.0',
    id: id ?? null,
    ...(error ? { error } : { result }),
  };
  process.stdout.write(JSON.stringify(payload) + '\n');
}

async function handleRpc(msg: { id?: string | number; method?: string; params?: Record<string, unknown> }) {
  const { id = null, method, params = {} } = msg;

  if (!method) {
    sendResponse(id, undefined, { code: -32600, message: 'Invalid Request: missing method' });
    return;
  }

  if (method === 'initialize') {
    sendResponse(id, {
      protocolVersion: '2024-11-05',
      capabilities: {
        tools: {},
      },
      serverInfo: {
        name: 'capewise-mcp',
        version: '1.0.0',
      },
    });
    return;
  }

  if (method === 'notifications/initialized') {
    // Client acknowledgment; no response needed for notifications
    return;
  }

  if (method === 'ping') {
    sendResponse(id, {});
    return;
  }

  if (method === 'tools/list') {
    const tools = registry.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
    }));
    sendResponse(id, { tools });
    return;
  }

  if (method === 'tools/call') {
    const toolName = params.name as string;
    const toolArgs = (params.arguments as Record<string, unknown>) ?? {};
    const tool = registry.find((t) => t.name === toolName);

    if (!tool) {
      sendResponse(id, undefined, { code: -32601, message: `Tool '${toolName}' not found in registry` });
      return;
    }

    try {
      const toolRes = await tool.handler(toolArgs, {
        userId: 'mcp-cli-user',
        tenantId: 'default',
        sessionId: 'mcp-cli',
        traceId: crypto.randomUUID(),
        budgetRemainingCent: 500,
      });

      const content = toolRes.content.map((c) => {
        if (c.type === 'text') return { type: 'text', text: c.text };
        return { type: 'text', text: JSON.stringify(c.data, null, 2) };
      });

      sendResponse(id, { content, isError: false });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      sendResponse(id, {
        content: [{ type: 'text', text: `Tool error: ${message}` }],
        isError: true,
      });
    }
    return;
  }

  sendResponse(id, undefined, { code: -32601, message: `Method '${method}' not implemented` });
}

function main() {
  process.stderr.write('[capewise-mcp] Server starting on stdio...\n');

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: false,
  });

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    try {
      const parsed = JSON.parse(trimmed);
      handleRpc(parsed).catch((err) => {
        process.stderr.write(`[capewise-mcp] Error handling RPC: ${err}\n`);
      });
    } catch {
      sendResponse(null, undefined, { code: -32700, message: 'Parse error: invalid JSON' });
    }
  });

  process.on('SIGINT', () => {
    process.stderr.write('[capewise-mcp] Received SIGINT, shutting down.\n');
    process.exit(0);
  });
}

main();
