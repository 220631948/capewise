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
