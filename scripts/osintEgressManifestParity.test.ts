/**
 * ============================================================
 * FILE: scripts/osintEgressManifestParity.test.ts
 * PURPOSE:
 *   CI parity guardrail ensuring `src/server/http/osintEgressManifest.ts`,
 *   `server.ts` `/api/proxy` `allowedDomains`, `docs/engineering/domains/agent-core.md`,
 *   and every `agent-core` tool's `egress` declaration stay synchronized.
 *
 * RUN:
 *   npx tsx --test scripts/osintEgressManifestParity.test.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  OSINT_EGRESS_MANIFEST,
  OSINT_EGRESS_BY_HOST,
  getBrowserProxyAllowedDomains,
  getDirectServerHosts,
} from '../src/server/http/osintEgressManifest';
import { createDefaultRegistry } from '../src/agent-core/tools/registry';
import type { AgentEngineDeps } from '../src/agent-core/types';

const REPO_ROOT = process.cwd();
const AGENT_CORE_DOC_PATH = resolve(REPO_ROOT, 'docs/engineering/domains/agent-core.md');
const SERVER_TS_PATH = resolve(REPO_ROOT, 'server.ts');

const stubDeps: AgentEngineDeps = {
  fetch: (async () => new Response('{}')) as unknown as typeof fetch,
  now: () => new Date(),
  newId: () => 'parity-stub',
};

function parseDocumentedBrowserProxyHosts(docText: string): string[] {
  const proxySectionMatch = docText.match(
    /### 1\. Browser gateway: `\/api\/proxy`[\s\S]*?```\n([\s\S]*?)\n```/
  );
  assert.ok(
    proxySectionMatch,
    'docs/engineering/domains/agent-core.md must contain a fenced allowlist block under "### 1. Browser gateway: `/api/proxy`"'
  );
  return proxySectionMatch[1]
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function parseDocumentedDirectServerHosts(docText: string): string[] {
  const directSectionMatch = docText.match(
    /### 2\. Direct server-side egress[\s\S]*?\| Host \| Consumer \| Access path \|[\s\S]*?\n\|---\|---\|---\|\n([\s\S]*?)\n\n/
  );
  assert.ok(
    directSectionMatch,
    'docs/engineering/domains/agent-core.md must contain the Direct-egress inventory table under "### 2. Direct server-side egress"'
  );
  return directSectionMatch[1]
    .split(/\r?\n/)
    .map((line) => {
      const m = line.match(/^\|\s*`([^`]+)`\s*\|/);
      return m ? m[1].trim() : '';
    })
    .filter(Boolean);
}

describe('OSINT egress manifest ↔ server.ts ↔ docs parity', () => {
  it('excludes dead host citymaps.capetown.gov.za and removed host s3.amazonaws.com', () => {
    const allowedDomains = getBrowserProxyAllowedDomains();
    assert.strictEqual(allowedDomains.has('citymaps.capetown.gov.za'), false);
    assert.strictEqual(allowedDomains.has('s3.amazonaws.com'), false);
    assert.strictEqual(OSINT_EGRESS_BY_HOST.has('citymaps.capetown.gov.za'), false);
    assert.strictEqual(OSINT_EGRESS_BY_HOST.has('s3.amazonaws.com'), false);
  });

  it('keeps direct server-side hosts excluded from /api/proxy allowedDomains', () => {
    const allowedDomains = getBrowserProxyAllowedDomains();
    const directHosts = getDirectServerHosts();
    for (const host of ['places.googleapis.com', 'solar.googleapis.com', 'maps.googleapis.com']) {
      assert.ok(directHosts.includes(host), `${host} must be registered as direct_server`);
      assert.strictEqual(
        allowedDomains.has(host),
        false,
        `${host} must NOT appear in browser /api/proxy allowedDomains`
      );
    }
  });

  it('server.ts derives allowedDomains directly from getBrowserProxyAllowedDomains()', () => {
    const serverSrc = readFileSync(SERVER_TS_PATH, 'utf8');
    assert.match(
      serverSrc,
      /import\s*\{\s*getBrowserProxyAllowedDomains\s*\}\s*from\s*['"]\.\/src\/server\/http\/osintEgressManifest\.ts['"]/
    );
    assert.match(
      serverSrc,
      /const\s+allowedDomains\s*=\s*getBrowserProxyAllowedDomains\(\);/
    );
  });

  it('docs/engineering/domains/agent-core.md browser-proxy allowlist matches manifest 1:1', () => {
    const docText = readFileSync(AGENT_CORE_DOC_PATH, 'utf8');
    const docProxyHosts = parseDocumentedBrowserProxyHosts(docText);
    const manifestProxyHosts = [...getBrowserProxyAllowedDomains()];

    assert.deepStrictEqual(
      docProxyHosts,
      manifestProxyHosts,
      'docs/engineering/domains/agent-core.md /api/proxy allowlist drifted from OSINT_EGRESS_MANIFEST'
    );
  });

  it('docs/engineering/domains/agent-core.md direct-egress inventory matches manifest 1:1', () => {
    const docText = readFileSync(AGENT_CORE_DOC_PATH, 'utf8');
    const docDirectHosts = parseDocumentedDirectServerHosts(docText);
    const manifestDirectHosts = getDirectServerHosts();

    assert.deepStrictEqual(
      [...docDirectHosts].sort(),
      [...manifestDirectHosts].sort(),
      'docs/engineering/domains/agent-core.md direct-egress table drifted from OSINT_EGRESS_MANIFEST'
    );
  });

  it('every manifest entry has a positive timeoutMs and non-empty attribution string', () => {
    for (const entry of OSINT_EGRESS_MANIFEST) {
      assert.ok(
        Number.isFinite(entry.defaultTimeoutMs) && entry.defaultTimeoutMs > 0,
        `${entry.host} must declare positive defaultTimeoutMs`
      );
      assert.ok(
        entry.attribution.trim().length > 0,
        `${entry.host} must declare non-empty attribution`
      );
    }
  });

  it('every registered agent-core tool egress host exists in OSINT_EGRESS_MANIFEST', () => {
    const registry = createDefaultRegistry(stubDeps);
    for (const tool of registry) {
      for (const host of tool.egress) {
        assert.ok(
          OSINT_EGRESS_BY_HOST.has(host),
          `tool "${tool.name}" declares egress host "${host}" missing from OSINT_EGRESS_MANIFEST`
        );
      }
    }
  });
});
