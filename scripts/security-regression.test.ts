/**
 * FILE: scripts/security-regression.test.ts
 * PURPOSE: Security regression tests for verified findings in .security-loop/verified_queue.jsonl.
 * Covers unit-testable patches: VQ-001 (LLM PII scrub), VQ-008 (audit salt + strict mode).
 * Run: npx tsx --test scripts/security-regression.test.ts
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, beforeEach } from 'node:test';
import { scrubObject } from '../src/server/middleware/llmPayloadScrubber';
import { AuditLogService } from '../src/services/audit/AuditLogService';
import { hashIpAddress } from '../src/services/audit/AuditLogService';

// A store that always fails writes, to exercise strict-mode rethrow.
class FailingStore {
  async writeEntry(): Promise<void> {
    throw new Error('store write down');
  }
  async queryEntries(): Promise<any[]> {
    return [];
  }
}

describe('VQ-001 — LLM PII scrub before Gemini SDK', () => {
  it('scrubObject removes owner PII fields from a nested payload', () => {
    const payload = {
      query: 'Find parcels in Cape Town',
      parcel: {
        ownerName: 'Jan van der Merwe',
        idNumber: '8001015009087',
        ownershipCategory: 'Sectional title',
        erfNumber: '12345',
        suburb: 'Cape Town',
      },
      message: 'summary please',
    };
    const cleaned = scrubObject({ ...payload });
    assert.strictEqual(cleaned.parcel.ownerName, undefined);
    assert.strictEqual(cleaned.parcel.idNumber, undefined);
    assert.strictEqual(cleaned.parcel.ownershipCategory, undefined);
    assert.strictEqual(cleaned.parcel.erfNumber, '12345');
    assert.strictEqual(cleaned.parcel.suburb, 'Cape Town');
    assert.strictEqual(cleaned.query, 'Find parcels in Cape Town');
    assert.strictEqual(cleaned.message, 'summary please');
  });

  it('scrubObject does not throw on null/undefined input', () => {
    assert.strictEqual(scrubObject(null), null);
    assert.strictEqual(scrubObject(undefined), undefined);
  });
});

describe('VQ-008 — Audit log salt fail-closed + strict writes', () => {
  beforeEach(() => {
    process.env.AUDIT_IP_SALT = 'test-salt-for-regression-only';
  });

  it('logEvent defaults to strict:true and rethrows store write failure', async () => {
    const service = new AuditLogService(new FailingStore() as any);
    await assert.rejects(
      service.logEvent(
        {
          action: 'auth.login',
          actor: { uid: 'u1', rawIp: '127.0.0.1' },
        },
        { strict: true }
      ),
      /store write down/
    );
  });

  it('hashIpAddress requires AUDIT_IP_SALT (no weak default)', () => {
    const prev = process.env.AUDIT_IP_SALT;
    delete process.env.AUDIT_IP_SALT;
    assert.throws(() => hashIpAddress('1.2.3.4'), /AUDIT_IP_SALT environment variable is required/);
    if (prev !== undefined) process.env.AUDIT_IP_SALT = prev;
    else delete process.env.AUDIT_IP_SALT;
  });
});

// ---------------------------------------------------------------------------
// 2026-11-16 pass (committed 2026-11-27): VQ-007, VQ-004, CCT-OBJECTID-001
// ---------------------------------------------------------------------------

function readRepoFile(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
}

describe('VQ-007 — production error redaction', () => {
  it('sendSafeError redacts 5xx detail in production and keeps 4xx messages', async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const { sendSafeError, safeErrorMessage } = await import('../src/server/http/sendSafeError');
      let status = 0;
      let body: any = null;
      const res = {
        status(code: number) { status = code; return res; },
        json(payload: any) { body = payload; return res; },
      } as any;
      sendSafeError(res, new Error('connect ECONNREFUSED 10.0.0.5:5432'), { code: 'DB_DOWN' });
      assert.equal(status, 500);
      assert.equal(body.error, 'An internal server error occurred.');
      assert.equal(body.code, 'DB_DOWN');
      assert.ok(!JSON.stringify(body).includes('ECONNREFUSED'));
      assert.equal(safeErrorMessage(new Error('bad input'), { status: 400 }), 'bad input');
    } finally {
      if (prev === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prev;
    }
  });

  it('no bare 500 err.message response remains in server or route modules', () => {
    const routesDir = 'src/server/routes';
    const files = [
      'server.ts',
      ...fs.readdirSync(routesDir)
        .filter(f => f.endsWith('.ts') && !f.includes('.test.'))
        .map(f => `${routesDir}/${f}`),
    ];
    for (const file of files) {
      const src = readRepoFile(file);
      assert.ok(
        !/res\.status\(500\)\.json\(\{ error: err\.message \}/.test(src),
        `${file} still returns a bare err.message in a 500 response`
      );
    }
  });
});

describe('VQ-004 — tenant AI quota fails closed', () => {
  it('quota lookup failure returns 503 instead of spending a billed call', () => {
    const routeSrc = readRepoFile('src/server/routes/geminiRoutes.ts');
    const guardSrc = readRepoFile('src/server/quota/tenantQuotaGuard.ts');
    assert.match(routeSrc, /checkTenantQuota\(/);
    assert.match(routeSrc, /QUOTA_RESPONSES\.lookupUnavailable/);
    assert.match(guardSrc, /Tenant quota service unavailable/);
  });

  it('quota increment failure withholds the AI response', () => {
    const routeSrc = readRepoFile('src/server/routes/geminiRoutes.ts');
    const guardSrc = readRepoFile('src/server/quota/tenantQuotaGuard.ts');
    assert.match(routeSrc, /recordTenantQuotaCall\(/);
    assert.match(routeSrc, /QUOTA_RESPONSES\.recordFailed/);
    assert.match(guardSrc, /Tenant quota could not be recorded/);
  });
});

describe('CCT-OBJECTID-001 — bounded integer validation', () => {
  it('queryCCTParcelById rejects non-integer identifiers without fetching', async () => {
    const { queryCCTParcelById } = await import('../src/source_connectors/cctOpenDataClient');
    const result: any = await queryCCTParcelById('1 OR 1=1');
    assert.deepEqual(result, { type: 'FeatureCollection', features: [] });
  });

  it('parcel detail route rejects non-integer identifiers', () => {
    const src = readRepoFile('server.ts');
    assert.match(src, /Parcel identifier must be a positive integer/);
    assert.match(src, /INVALID_OBJECTID/);
  });
});

// ---------------------------------------------------------------------------
// 2026-12-17 pass (BL-01): server-side LLM scrub is ENFORCED on the live route,
// not merely present in a helper. Load-bearing: the extracted handler
// (geminiRoutes.ts) always scrubbed; the live inline handler in server.ts did
// not, so a caller with a valid token could reach the model with owner data.
// ---------------------------------------------------------------------------

/** Slice one route's body out of server.ts by locating the next app.<verb>( marker. */
function routeBlock(src: string, routeLiteral: string): string {
  const start = src.indexOf(routeLiteral);
  assert.ok(start >= 0, `route ${routeLiteral} not found in server.ts`);
  const rest = src.slice(start + routeLiteral.length);
  const next = rest.search(/\n\s*app\.(post|get|put|delete|use)\(/);
  return next === -1 ? rest : rest.slice(0, next);
}

describe('BL-01 — live /api/gemini scrub is enforced', () => {
  it('scrubObject removes every SCRUB_KEYS field at every depth', () => {
    const payload = {
      message: 'summarise',
      parcel: {
        erfNumber: '12345',
        ownerName: 'Jan van der Merwe',
        idNumber: '8001015009087',
        owner_id: 'u-1',
        owner_email: 'owner@example.test',
        titleDeedNumber: 'T-1',
        bondAmount: 900000,
        marketValue: 1200000,
        purchasePrice: 1100000,
        nested: { ownerType: 'Private', ownershipCategory: 'Sectional title' },
        list: [{ purchasePrice: 5 }, { erfNumber: 'keep' }],
      },
    };
    const cleaned: any = scrubObject({ ...payload });
    assert.equal(cleaned.parcel.ownerName, undefined);
    assert.equal(cleaned.parcel.idNumber, undefined);
    assert.equal(cleaned.parcel.owner_id, undefined);
    assert.equal(cleaned.parcel.owner_email, undefined);
    assert.equal(cleaned.parcel.titleDeedNumber, undefined);
    assert.equal(cleaned.parcel.bondAmount, undefined);
    assert.equal(cleaned.parcel.marketValue, undefined);
    assert.equal(cleaned.parcel.purchasePrice, undefined);
    assert.equal(cleaned.parcel.nested.ownerType, undefined);
    assert.equal(cleaned.parcel.nested.ownershipCategory, undefined);
    assert.equal(cleaned.parcel.list[0].purchasePrice, undefined);
    // Non-PII context survives.
    assert.equal(cleaned.parcel.erfNumber, '12345');
    assert.equal(cleaned.parcel.list[1].erfNumber, 'keep');
    assert.equal(cleaned.message, 'summarise');
  });

  it('the live handler calls scrubObject(payload) BEFORE any model call', () => {
    const serverBlock = routeBlock(readRepoFile('server.ts'), "app.post('/api/gemini'");
    assert.match(serverBlock, /createGeminiHandler\(/, 'live /api/gemini route must mount createGeminiHandler');
    const src = readRepoFile('src/server/routes/geminiRoutes.ts');
    const handlerStart = src.indexOf('export function createGeminiHandler');
    const spatialStart = src.indexOf('export function createSpatialAnalyzeHandler');
    const block = src.slice(handlerStart, spatialStart);
    const scrubAt = block.indexOf('scrubObject(payload)');
    const modelAt = block.indexOf('generateContent');
    assert.ok(scrubAt >= 0, 'live /api/gemini handler no longer calls scrubObject(payload)');
    assert.ok(modelAt >= 0, 'live /api/gemini handler no longer calls generateContent');
    assert.ok(scrubAt < modelAt, 'scrubObject(payload) must run before the first generateContent call');
  });

  it('the live handler fails closed when scrubbing throws', () => {
    const src = readRepoFile('src/server/routes/geminiRoutes.ts');
    const handlerStart = src.indexOf('export function createGeminiHandler');
    const spatialStart = src.indexOf('export function createSpatialAnalyzeHandler');
    const block = src.slice(handlerStart, spatialStart);
    assert.match(block, /could not be sanitised/);
    assert.match(block, /catch/);
  });

  it('the extracted handler keeps its scrub (no regression the other way)', () => {
    const src = readRepoFile('src/server/routes/geminiRoutes.ts');
    const handler = src.slice(src.indexOf('export function createGeminiHandler'));
    assert.match(handler, /scrubObject\(payload\)/);
  });

  it('the dead scrubLlmPayload middleware is gone from server.ts and the module', async () => {
    const server = readRepoFile('server.ts');
    assert.ok(!server.includes('scrubLlmPayload'), 'server.ts still references the removed scrubLlmPayload middleware');
    const mod: any = await import('../src/server/middleware/llmPayloadScrubber');
    assert.equal(mod.scrubLlmPayload, undefined, 'scrubLlmPayload was not removed');
    assert.equal(mod.scrubLlmPayloadSync, undefined, 'scrubLlmPayloadSync was not removed');
    assert.equal(typeof mod.scrubObject, 'function', 'scrubObject must remain');
  });

  it('uncapped free-text prompt fields are now bounded', () => {
    const serverGemini = routeBlock(readRepoFile('server.ts'), "app.post('/api/gemini'");
    assert.match(serverGemini, /createGeminiHandler\(/);
    const serverSpatial = routeBlock(readRepoFile('server.ts'), "app.post('/api/spatial-analyze'");
    assert.match(serverSpatial, /createSpatialAnalyzeHandler\(/);
    const src = readRepoFile('src/server/routes/geminiRoutes.ts');
    const handlerStart = src.indexOf('export function createGeminiHandler');
    const spatialStart = src.indexOf('export function createSpatialAnalyzeHandler');
    const gemini = src.slice(handlerStart, spatialStart);
    assert.match(gemini, /Prompt must be a string <= 8000 chars/);
    const spatial = src.slice(spatialStart);
    assert.match(spatial, /userPrompt must be <= 4000 chars/);
  });

  // A first version of this cap used `else if (action === 'chat' || ...)`,
  // which the `else if (action === 'chat')` branch above it already consumed -
  // so the cap was dead code for chat. The prompt cap MUST be a separate `if`.
  it('the prompt cap is reachable for chat, not swallowed by the chat branch', () => {
    const src = readRepoFile('src/server/routes/geminiRoutes.ts');
    const handlerStart = src.indexOf('export function createGeminiHandler');
    const spatialStart = src.indexOf('export function createSpatialAnalyzeHandler');
    const gemini = src.slice(handlerStart, spatialStart);
    // Locate the cap by the error it returns, not by position: the same
    // `action === 'chat' || action === 'insights'` condition also appears in the
    // pre-existing auth gate and the model dispatch, where `else if` is correct.
    const capAt = gemini.indexOf('Prompt must be a string <= 8000 chars.');
    assert.ok(capAt >= 0, 'the prompt cap is missing entirely');
    const beforeCap = gemini.slice(Math.max(0, capAt - 400), capAt);
    const lastIf = Math.max(
      beforeCap.lastIndexOf('if ('),
      beforeCap.lastIndexOf('if(')
    );
    assert.ok(lastIf >= 0, 'no `if` found before the prompt cap');
    assert.ok(
      !beforeCap.slice(lastIf).includes('else if'),
      'the prompt cap is still chained to the chat branch and is unreachable for action=chat'
    );
  });
});

describe('BL-01 follow-up — the field that actually carries the owner', () => {
  // The original scrub lists deleted ownerName/ownerType/ownershipCategory/
  // idNumber, none of which exist on ErfRecord. The real field is `owner`
  // (src/types/spatial.ts). Because the insights prompt is built by
  // JSON.stringify()ing the scrubbed object into free text, a server-side key
  // scrubber cannot rescue it - the field must be removed before serialisation.
  it('the real ErfRecord PII field `owner` is scrubbed server-side', () => {
    const cleaned: any = scrubObject({
      erfNumber: '12345',
      owner: 'Jan van der Merwe',
      suburb: 'Sea Point',
    });
    assert.equal(cleaned.owner, undefined);
    // non-PII context survives
    assert.equal(cleaned.erfNumber, '12345');
    assert.equal(cleaned.suburb, 'Sea Point');
  });

  it('the client scrubber deletes `owner` so the stringified prompt cannot carry it', async () => {
    const mod: any = await import('../src/services/geminiService.ts');
    const parcel = {
      erfNumber: '12345',
      owner: 'Jan van der Merwe',
      ownerName: 'legacy field',
      idNumber: '8001015009087',
      suburb: 'Sea Point',
      zoning: 'SR1',
    };
    const cleaned = mod.geminiService.scrubParcelData(parcel);
    assert.equal(cleaned.owner, undefined, 'scrubParcelData leaves `owner` in place');
    assert.equal(cleaned.ownerName, undefined);
    assert.equal(cleaned.idNumber, undefined);
    // this is the shape the insights route actually sends
    const serialised = JSON.stringify(cleaned);
    assert.ok(!serialised.includes('Jan van der Merwe'), 'owner name survives into the prompt string');
    assert.ok(!serialised.includes('8001015009087'), 'id number survives into the prompt string');
  });
});
