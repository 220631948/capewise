/**
 * ============================================================
 * FILE: scripts/agentEgressParity.test.ts
 * PURPOSE:
 *   Static parity guard between:
 *   1. `allowedDomains` in server.ts (/api/proxy browser-gateway allowlist)
 *   2. Browser-gateway and direct-egress host lists in docs/engineering/domains/agent-core.md
 *   3. `tool.egress` declarations across createDefaultRegistry(deps)
 *
 * RESPONSIBILITIES:
 *   - Parse the live `allowedDomains` Set from server.ts
 *   - Parse the documented browser-gateway allowlist and direct-egress table
 *     from docs/engineering/domains/agent-core.md
 *   - Verify 1:1 parity between server.ts and docs/engineering/domains/agent-core.md
 *   - Verify every tool.egress host belongs to either browser-gateway or
 *     direct-egress (never missing, never duplicated into /api/proxy)
 *   - Verify drift detection fails when a host is added to or removed from
 *     only one of server.ts or docs/engineering/domains/agent-core.md
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/agent-core/tools/registry (createDefaultRegistry)
 *   - @/agent-core/types (AgentEngineDeps)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside agentRegistryAllowlist.test.ts to prevent
 *     egress allowlist drift between server.ts, tools, and engineering docs.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createDefaultRegistry } from '@/agent-core/tools/registry';
import type { AgentEngineDeps } from '@/agent-core/types';

const REPO_ROOT = resolve(process.cwd());

const stubDeps: AgentEngineDeps = {
  fetch: (async () => new Response('{}')) as unknown as typeof fetch,
  now: () => new Date(),
  newId: () => 'stub-id',
};

export function parseServerAllowedDomains(serverSource: string): Set<string> {
  const match = serverSource.match(/const\s+allowedDomains\s*=\s*new\s+Set\(\[([\s\S]*?)\]\);/);
  if (!match) {
    throw new Error('Could not locate `const allowedDomains = new Set([...])` in server.ts');
  }
  const hosts = new Set<string>();
  const literalRe = /['"]([a-zA-Z0-9.-]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = literalRe.exec(match[1])) !== null) {
    hosts.add(m[1]);
  }
  return hosts;
}

export function parseDocBrowserAllowlist(docSource: string): Set<string> {
  const sectionMatch = docSource.match(
    /### 1\. Browser gateway: `\/api\/proxy`[\s\S]*?```(?:\w*)\n([\s\S]*?)```/
  );
  if (!sectionMatch) {
    throw new Error(
      'Could not locate browser-gateway allowlist code block in docs/engineering/domains/agent-core.md'
    );
  }
  const hosts = new Set<string>();
  for (const rawLine of sectionMatch[1].split('\n')) {
    const trimmed = rawLine.trim();
    if (trimmed) {
      hosts.add(trimmed);
    }
  }
  return hosts;
}

export function parseDocDirectEgressHosts(docSource: string): Set<string> {
  const sectionMatch = docSource.match(
    /### 2\. Direct server-side egress([\s\S]*?)(?:\n## |\n### |$)/
  );
  if (!sectionMatch) {
    throw new Error(
      'Could not locate direct server-side egress table in docs/engineering/domains/agent-core.md'
    );
  }
  const hosts = new Set<string>();
  const rowRe = /^\|\s*`([a-zA-Z0-9.-]+)`\s*\|/gm;
  let m: RegExpExecArray | null;
  while ((m = rowRe.exec(sectionMatch[1])) !== null) {
    hosts.add(m[1]);
  }
  return hosts;
}

export function checkEgressParity(input: {
  serverHosts: ReadonlySet<string>;
  docBrowserHosts: ReadonlySet<string>;
  docDirectHosts: ReadonlySet<string>;
  toolEgressEntries: Array<{ toolName: string; host: string }>;
}): string[] {
  const errors: string[] = [];

  for (const host of input.serverHosts) {
    if (!input.docBrowserHosts.has(host)) {
      errors.push(`Host "${host}" is in server.ts allowedDomains but missing from docs/engineering/domains/agent-core.md`);
    }
  }
  for (const host of input.docBrowserHosts) {
    if (!input.serverHosts.has(host)) {
      errors.push(`Host "${host}" is in docs/engineering/domains/agent-core.md but missing from server.ts allowedDomains`);
    }
  }
  for (const directHost of input.docDirectHosts) {
    if (input.serverHosts.has(directHost)) {
      errors.push(`Direct server-side egress host "${directHost}" must NOT appear in server.ts /api/proxy allowedDomains`);
    }
  }
  for (const { toolName, host } of input.toolEgressEntries) {
    const inBrowser = input.serverHosts.has(host);
    const inDirect = input.docDirectHosts.has(host);
    if (!inBrowser && !inDirect) {
      errors.push(
        `Tool "${toolName}" declares egress "${host}" which is in neither server.ts allowedDomains nor the direct-egress table`
      );
    }
  }

  return errors;
}

describe('egress allowlist parity (server.ts ↔ tool.egress ↔ agent-core.md)', () => {
  const serverSource = readFileSync(resolve(REPO_ROOT, 'server.ts'), 'utf8');
  const docSource = readFileSync(
    resolve(REPO_ROOT, 'docs/engineering/domains/agent-core.md'),
    'utf8'
  );

  const serverHosts = parseServerAllowedDomains(serverSource);
  const docBrowserHosts = parseDocBrowserAllowlist(docSource);
  const docDirectHosts = parseDocDirectEgressHosts(docSource);
  const registry = createDefaultRegistry(stubDeps);
  const toolEgressEntries = registry.flatMap((tool) =>
    tool.egress.map((host) => ({ toolName: tool.name, host }))
  );

  it('server.ts allowedDomains matches docs/engineering/domains/agent-core.md and tool.egress', () => {
    const errors = checkEgressParity({
      serverHosts,
      docBrowserHosts,
      docDirectHosts,
      toolEgressEntries,
    });
    assert.deepEqual(errors, [], `Egress parity violations:\n${errors.join('\n')}`);
  });

  it('omits dead/removed hosts citymaps.capetown.gov.za and s3.amazonaws.com', () => {
    assert.equal(serverHosts.has('citymaps.capetown.gov.za'), false);
    assert.equal(serverHosts.has('s3.amazonaws.com'), false);
    assert.equal(docBrowserHosts.has('citymaps.capetown.gov.za'), false);
    assert.equal(docBrowserHosts.has('s3.amazonaws.com'), false);
  });

  it('keeps maps.googleapis.com, places.googleapis.com, and solar.googleapis.com out of /api/proxy', () => {
    for (const directHost of ['maps.googleapis.com', 'places.googleapis.com', 'solar.googleapis.com']) {
      assert.equal(serverHosts.has(directHost), false, `${directHost} must not be in server.ts allowedDomains`);
      assert.equal(docDirectHosts.has(directHost), true, `${directHost} must be in direct-egress inventory`);
    }
  });

  it('fails when a host is added to server.ts without updating docs/engineering/domains/agent-core.md', () => {
    const driftedServer = new Set(serverHosts);
    driftedServer.add('untracked.example.test');
    const errors = checkEgressParity({
      serverHosts: driftedServer,
      docBrowserHosts,
      docDirectHosts,
      toolEgressEntries,
    });
    assert.ok(
      errors.some((e) => e.includes('untracked.example.test') && e.includes('missing from docs')),
      `Expected parity error for added server host, got: ${JSON.stringify(errors)}`
    );
  });

  it('fails when a host is removed from docs/engineering/domains/agent-core.md or added only to docs', () => {
    const driftedDocs = new Set(docBrowserHosts);
    driftedDocs.add('stale-doc-host.example.test');
    const errors = checkEgressParity({
      serverHosts,
      docBrowserHosts: driftedDocs,
      docDirectHosts,
      toolEgressEntries,
    });
    assert.ok(
      errors.some((e) => e.includes('stale-doc-host.example.test') && e.includes('missing from server.ts')),
      `Expected parity error for extra doc host, got: ${JSON.stringify(errors)}`
    );
  });
});
