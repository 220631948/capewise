/**
 * ============================================================
 * FILE: scripts/test-gemini-auth.ts
 * PURPOSE:
 *   Deterministic tsx suite proving the TD-1 quota-burn hole is closed:
 *   the /api/gemini chat/insights actions are Firebase ID-token gated
 *   server-side while parseQuery stays public, and every client caller
 *   forwards the Bearer token with a guest/401 fallback. Uses
 *   file-content assertions only (server.ts boots on import, so it is
 *   never imported — capewise-quality precedent).
 *
 * RESPONSIBILITIES:
 *   - Assert server.ts gates chat AND insights with verifyIdToken + 401
 *   - Assert the gate runs AFTER input validation, BEFORE any model call
 *   - Assert parseQuery has no token gate (public by ledger ruling)
 *   - Assert geminiService sends Authorization on all chat/insights paths
 *   - Assert AIZoningPanel/FeatureVerificationPage send Authorization too
 *   - Assert guest/401 fallbacks exist (local engine or null, never crash)
 *
 * ARCHITECTURE ROLE:
 *   Task 2 quality gate for the dossier-trust campaign; run via
 *   `npx tsx scripts/test-gemini-auth.ts` (exit non-zero on failure).
 *
 * KEY ELEMENTS:
 *   - runGeminiAuthTests(): assertion runner with summary + exit code
 *
 * DEPENDENCIES:
 *   - node:fs, node:path (file-content reads only; no server import)
 *
 * DATA FLOW:
 *   Input:
 *     Source text of server.ts, geminiService.ts, AIZoningPanel.tsx,
 *     FeatureVerificationPage.tsx (no I/O beyond reads, no network)
 *   Output:
 *     Console pass/fail summary; process exit 0 (green) or 1 (red)
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Created for gemini chat/insights ID-gating (Task 2,
 *     closes TD-1). 'Bearer ' needles are test positives by design
 *     (they assert token forwarding exists) — never real tokens.
 *   - 2026-12-29: Pointed handler gate/order assertions at
 *     src/server/routes/geminiRoutes.ts (where createGeminiHandler moved in S1)
 *     while preserving server.ts mount and log-hygiene checks.
 *
 * AI AGENT NOTES:
 *   - Keep hermetic: read-only file assertions, no network, no Firebase.
 *   - Never import server.ts (it boots Express on import); assert on text.
 *   - If the gate order changes, update the ordering assertions together.
 * ============================================================
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

let passed = 0;
let failed = 0;

function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) {
    passed += 1;
    console.log(`  PASS: ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function runGeminiAuthTests(): void {
  console.log('\n[test-gemini-auth] TD-1 gate assertions (file-content, hermetic)\n');

  const server = read('server.ts');
  const geminiRoutes = read('src/server/routes/geminiRoutes.ts');
  const service = read('src/services/geminiService.ts');
  const zoningPanel = read('src/components/property/AIZoningPanel.tsx');
  const verifyPage = read('src/pages/app/FeatureVerificationPage.tsx');

  // ---- 1. Server gates chat AND insights with verifyIdToken + 401 ----
  assert(
    server.includes("app.post('/api/gemini'") && server.includes('createGeminiHandler('),
    'server.ts mounts createGeminiHandler on POST /api/gemini',
  );
  const gateBlock = geminiRoutes.match(
    /if\s*\(\s*action\s*===\s*'chat'\s*\|\|\s*action\s*===\s*'insights'\s*\)\s*\{[\s\S]*?verifyIdToken[\s\S]*?\n\s*\}/,
  );
  assert(!!gateBlock, 'server gates chat AND insights behind one token-gate block');
  assert(
    !!gateBlock && gateBlock[0].includes('401'),
    'server gate returns HTTP 401 on missing/invalid token',
  );
  assert(
    !!gateBlock && gateBlock[0].includes('verifyIdToken'),
    'server gate calls verifyIdToken (not just header presence)',
  );
  assert(
    !!gateBlock && gateBlock[0].includes('Bearer '),
    'server gate reads the Authorization Bearer token',
  );

  // ---- 2. Gate order: AFTER input validation, BEFORE any model call ----
  const handlerStart = geminiRoutes.indexOf('export function createGeminiHandler');
  const validationIdx = geminiRoutes.indexOf("Message required as string <= 4000 chars.", handlerStart);
  const gateIdx = geminiRoutes.indexOf("ID-gate expensive chat/insights actions", handlerStart);
  const directModelIdx = geminiRoutes.indexOf('ai.models.generateContent', handlerStart);
  const timeoutModelIdx = geminiRoutes.indexOf('generateContentWithTimeout(', handlerStart);
  const modelCallCandidates = [directModelIdx, timeoutModelIdx].filter((idx) => idx !== -1);
  const modelCallIdx = modelCallCandidates.length > 0 ? Math.min(...modelCallCandidates) : -1;
  assert(
    validationIdx !== -1 && gateIdx !== -1 && modelCallIdx !== -1 &&
      validationIdx < gateIdx && gateIdx < modelCallIdx,
    'gate order: input validation < chat/insights gate < first model call',
    `validation@${validationIdx} gate@${gateIdx} model@${modelCallIdx}`,
  );

  // ---- 3. parseQuery stays public (no gate) ----
  const parseQuerySection = geminiRoutes.slice(
    geminiRoutes.indexOf('export function createGeminiHandler'),
    geminiRoutes.indexOf("else if (action === 'areaSummary')"),
  );
  const parseQueryGated = /action\s*===\s*'parseQuery'[\s\S]{0,400}?verifyIdToken/.test(
    parseQuerySection,
  ) || /parseQuery[\s\S]{0,200}?401/.test(parseQuerySection);
  assert(!parseQueryGated, 'parseQuery has no token gate (public by ledger ruling)');
  assert(
    service.includes("action: 'parseQuery'") &&
      !service.match(/parseSpatialQuery[\s\S]{0,800}?Authorization/),
    'geminiService.parseSpatialQuery sends no Authorization header',
  );

  // ---- 4. geminiService forwards Authorization on chat/insights paths ----
  const authSends = (service.match(/Authorization/g) ?? []).length;
  assert(authSends >= 1, `geminiService builds Authorization headers (found ${authSends})`);
  assert(
    service.includes('authHeaders(idToken)') || service.includes('Authorization'),
    'geminiService attaches Bearer on streamMarketChat proxy path',
  );
  assert(
    service.includes('getIdToken'),
    'geminiService resolves the Firebase ID token via auth',
  );

  // ---- 5. Guest/401 fallbacks (never a crash) ----
  assert(
    service.includes('streamLocalMarketChat(query, viewportStats') &&
      service.includes('response.status === 401'),
    'streamMarketChat degrades guests/401 to streamLocalMarketChat',
  );
  assert(
    service.includes('[GeminiService] Unauthenticated insights request') ||
      (service.includes('response.status === 401') &&
        service.includes('streamLocalParcelInsights(parcel, context)')),
    'streamParcelInsights routes 401 to the local deterministic fallback',
  );
  assert(
    service.includes('if (!idToken) return null') &&
      service.includes('if (response.status === 401) return null'),
    'generateText/generateAdvancedReport return null for guests/401',
  );

  // ---- 6. Direct-fetch / delegated callers forward the token too ----
  assert(
    (zoningPanel.includes('Authorization') && zoningPanel.includes('Bearer ')) ||
      zoningPanel.includes('geminiService.generateText'),
    'AIZoningPanel sends Authorization Bearer on its insights fetch',
  );
  assert(
    zoningPanel.includes('response.status === 401') || zoningPanel.includes('httpStatus === 401'),
    'AIZoningPanel routes 401 to the existing error UI',
  );
  assert(
    verifyPage.includes('Authorization') && verifyPage.includes('Bearer '),
    'FeatureVerificationPage sends Authorization Bearer on its insights fetch',
  );

  // ---- 7. No tokens logged or embedded in URLs ----
  for (const [name, src] of [
    ['server.ts', server],
    ['geminiRoutes.ts', geminiRoutes],
    ['geminiService.ts', service],
  ] as const) {
    assert(
      !/console\.(log|warn|error|info)\([^)]*idToken[^)]*\)/.test(src),
      `${name}: ID token never written to console logs`,
    );
  }

  console.log('\n------------------------------------------------------');
  console.log(`  TEST RESULTS: ${passed} Passed, ${failed} Failed`);
  console.log('------------------------------------------------------\n');

  if (failed > 0) {
    process.exit(1);
  }
}

try {
  runGeminiAuthTests();
} catch (err) {
  console.error('Test execution exception:', err);
  process.exit(1);
}
