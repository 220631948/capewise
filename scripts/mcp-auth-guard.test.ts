/**
 * ============================================================
 * FILE: scripts/mcp-auth-guard.test.ts
 * PURPOSE:
 *   Contract and verification test suite for Outbound MCP Server API Key Guard (PBI-012).
 *   Validates authenticateMcp logic in production vs development environments,
 *   rejection of missing and invalid API keys, rate limiter configuration (60 req/min),
 *   and proper Dual-Transport security.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RATE_LIMITER_CONFIGS } from '../src/server/middleware/createRateLimiters.ts';

const serverPath = path.resolve(process.cwd(), 'server.ts');
const serverContent = fs.readFileSync(serverPath, 'utf8');

test('PBI-012: authenticateMcp strictly guards MCP endpoints with rate limiting', () => {
  // 1. Verify mcpLimiter is wired from createRateLimiters and configured at 60 req/min
  assert.match(
    serverContent,
    /const mcpLimiter\s*=\s*createRateLimiter\(['"]mcpLimiter['"]\)/,
    'server.ts must instantiate mcpLimiter via createRateLimiter(\'mcpLimiter\')'
  );
  assert.equal(RATE_LIMITER_CONFIGS.mcpLimiter.max, 60, 'mcpLimiter must enforce max 60 req/min');
  assert.equal(RATE_LIMITER_CONFIGS.mcpLimiter.windowMs, 60_000, 'mcpLimiter must use a 1-minute window');
  assert.equal(
    RATE_LIMITER_CONFIGS.mcpLimiter.message.code,
    'RATE_LIMIT_EXCEEDED',
    'mcpLimiter must return RATE_LIMIT_EXCEEDED code'
  );

  // 2. Verify /api/mcp (POST, GET, DELETE) uses mcpLimiter
  assert.match(
    serverContent,
    /app\.post\(['"]\/api\/mcp['"],\s*mcpLimiter/,
    'POST /api/mcp must be guarded with mcpLimiter'
  );
  assert.match(
    serverContent,
    /app\.get\(['"]\/api\/mcp['"],\s*mcpLimiter/,
    'GET /api/mcp must be guarded with mcpLimiter'
  );
  assert.match(
    serverContent,
    /app\.delete\(['"]\/api\/mcp['"],\s*mcpLimiter/,
    'DELETE /api/mcp must be guarded with mcpLimiter'
  );

  // 3. Verify authenticateMcp requires valid key or bearer token
  assert.match(
    serverContent,
    /const authenticateMcp\s*=\s*async/,
    'server.ts must define authenticateMcp function'
  );

  assert.match(
    serverContent,
    /process\.env\.CAPEWISE_MCP_API_KEY/,
    'authenticateMcp must validate against CAPEWISE_MCP_API_KEY'
  );

  assert.match(
    serverContent,
    /verifyIdToken/,
    'authenticateMcp must validate Bearer tokens via verifyIdToken'
  );

  assert.match(
    serverContent,
    /UNAUTHORIZED_MCP/,
    'authenticateMcp must return 401 with UNAUTHORIZED_MCP on missing/invalid credentials'
  );
});

test('PBI-012: authenticateMcp enforces header-only API keys and timing-safe comparison', () => {
  const mcpAuthBlockMatch = serverContent.match(
    /const extractMcpApiKeyHeader[\s\S]*?const authenticateMcp[\s\S]*?return \{ authed: false \};\s*\};/
  );
  assert.ok(mcpAuthBlockMatch, 'server.ts must define extractMcpApiKeyHeader, timingSafeSecretEquals, and authenticateMcp');
  const mcpAuthBlock = mcpAuthBlockMatch[0];

  assert.doesNotMatch(
    mcpAuthBlock,
    /req\.query\.apiKey|req\.query/,
    'authenticateMcp must not read API keys from URL query strings (CWE-598)'
  );

  assert.match(
    mcpAuthBlock,
    /req\.headers\?\.\['x-capewise-api-key'\]/,
    'extractMcpApiKeyHeader must read the API key strictly from the x-capewise-api-key header'
  );

  assert.doesNotMatch(
    mcpAuthBlock,
    /crypto\.createHash\(/,
    'MCP API key comparison must not use fast hashes on secrets (CodeQL js/insufficient-password-hash)'
  );

  assert.match(
    mcpAuthBlock,
    /Buffer\.from\(provided,\s*'utf8'\)/,
    'MCP API key comparison must compare UTF-8 buffers with a byte-length guard before timingSafeEqual'
  );

  assert.match(
    mcpAuthBlock,
    /crypto\.timingSafeEqual\(/,
    'MCP API key comparison must use crypto.timingSafeEqual (CWE-208)'
  );
});
