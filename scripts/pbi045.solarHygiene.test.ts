/**
 * FILE: scripts/pbi045.solarHygiene.test.ts
 * PURPOSE: TDD test for PBI-045 (solar integration hygiene batch).
 *          RED phase: these tests must FAIL before the fix exists,
 *          then PASS after implementation.
 * STATUS: RED (written before implementation, 2026-10-29)
 * RESPONSIBILITIES:
 *   - AC-045-01..03: one credential resolver, legacy tolerated, placeholders rejected
 *   - AC-045-04..06: server.ts wiring — no legacy process.env read, shared URL builder
 *   - AC-045-07..09: 30-day cache boundary, deletion on expiry, no stale 25-day string
 *   - AC-045-10..11: envSolar emits no tier-1 evidence, spatial guards preserved
 *   - AC-045-12..13: panel badge names Google Solar, no internal tier vocabulary
 *   - AC-045-14: /api/maps/session error names the key it actually reads
 * DEPENDENCIES: node:test, node:assert/strict, node:fs
 * AI AGENT NOTES:
 *   - AC-045-04/05/06/08/09/12/14 are static source-text assertions and cannot
 *     prove runtime wiring; they are deliberately paired with behavioural tests.
 *   - No network, no Firestore, no env reads — the resolver takes an injected env.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  resolveSolarProviderKey,
  buildSolarInsightsUrl,
  isSolarCacheFresh,
  SOLAR_CACHE_TTL_MS,
} from '@/services/solar/solarProviderKey';
import { envSolarTool } from '@/agent-core/tools/envSolar';
import { solarBadgeLabel } from '@/components/env/SolarPotentialPanel';
import { EVIDENCE_CLASS_TTL_MS } from '@/types/environmental';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..');
const readText = (rel: string) => readFileSync(join(REPO_ROOT, rel), 'utf8');

const SERVER = readText('server.ts');
const GEMINI_ROUTES = readText('src/server/routes/geminiRoutes.ts');
const ENVSOLAR = readText('src/agent-core/tools/envSolar.ts');
const PANEL = readText('src/components/env/SolarPotentialPanel.tsx');
const ENVIRONMENTAL = readText('src/types/environmental.ts');

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// AC-045-01..03 — credential resolution
// ---------------------------------------------------------------------------

describe('PBI-045 AC-045-01: documented key resolves from the platform variable', () => {
  it('returns the platform key and marks it non-deprecated', () => {
    const r = resolveSolarProviderKey({ GOOGLE_MAPS_PLATFORM_KEY: 'platform-key' });
    assert.equal(r.key, 'platform-key');
    assert.equal(r.source, 'platform-env');
    assert.equal(r.deprecated, false);
  });

  it('prefers the platform variable when both are set', () => {
    const r = resolveSolarProviderKey({
      GOOGLE_MAPS_PLATFORM_KEY: 'platform-key',
      GOOGLE_SOLAR_API_KEY: 'legacy-key',
    });
    assert.equal(r.key, 'platform-key');
    assert.equal(r.source, 'platform-env');
  });
});

describe('PBI-045 AC-045-02: legacy name is tolerated but reported', () => {
  it('falls back to the legacy key and flags it deprecated', () => {
    const r = resolveSolarProviderKey({ GOOGLE_SOLAR_API_KEY: 'legacy-key' });
    assert.equal(r.key, 'legacy-key');
    assert.equal(r.source, 'legacy-env');
    assert.equal(r.deprecated, true);
  });
});

describe('PBI-045 AC-045-03: placeholders and blanks resolve as absent', () => {
  it('rejects a YOUR_ placeholder', () => {
    const r = resolveSolarProviderKey({ GOOGLE_MAPS_PLATFORM_KEY: 'YOUR_KEY' });
    assert.equal(r.key, null);
    assert.equal(r.source, 'absent');
  });

  it('rejects whitespace-only values', () => {
    const r = resolveSolarProviderKey({ GOOGLE_MAPS_PLATFORM_KEY: '   ' });
    assert.equal(r.key, null);
    assert.equal(r.source, 'absent');
  });

  it('returns absent when the env is empty', () => {
    assert.equal(resolveSolarProviderKey({}).source, 'absent');
  });
});

// ---------------------------------------------------------------------------
// AC-045-04..06 — server.ts wiring
// ---------------------------------------------------------------------------

describe('PBI-045 AC-045-04: the legacy name is read only inside the resolver', () => {
  it('server.ts performs no direct process.env read of GOOGLE_SOLAR_API_KEY', () => {
    const hits = SERVER.split('process.env.GOOGLE_SOLAR_API_KEY').length - 1;
    assert.equal(hits, 0, `server.ts still reads process.env.GOOGLE_SOLAR_API_KEY ${hits} time(s)`);
  });
});

describe('PBI-045 AC-045-05: both solar call sites share one resolver', () => {
  it('resolveSolarProviderKey is called at least twice across server.ts and geminiRoutes.ts', () => {
    const hits = (SERVER + GEMINI_ROUTES).split('resolveSolarProviderKey(').length - 1;
    assert.ok(hits >= 2, `expected >= 2 resolver call sites, found ${hits}`);
  });
});

describe('PBI-045 AC-045-06: both solar call sites request the same quality', () => {
  it('no LOW-quality solar request survives', () => {
    assert.ok(!SERVER.includes('requiredQuality=LOW'), 'server.ts still requests requiredQuality=LOW');
  });

  it('both call sites build the URL through the shared builder', () => {
    const hits = (SERVER + GEMINI_ROUTES).split('buildSolarInsightsUrl(').length - 1;
    assert.ok(hits >= 2, `expected >= 2 buildSolarInsightsUrl call sites, found ${hits}`);
  });

  it('the builder emits HIGH quality and an encoded key', () => {
    const url = buildSolarInsightsUrl({ lat: -33.9249, lng: 18.4241, key: 'k', quality: 'HIGH' });
    assert.ok(url.startsWith('https://solar.googleapis.com/v1/buildingInsights:findClosest?'));
    assert.ok(url.includes('requiredQuality=HIGH'));
    assert.ok(url.includes('location.latitude=-33.924900'));
  });
});

// ---------------------------------------------------------------------------
// AC-045-07..09 — cache bound and deletion
// ---------------------------------------------------------------------------

describe('PBI-045 AC-045-07: 30-day boundary is exact on both edges', () => {
  const now = 1_800_000_000_000;

  it('accepts a record one millisecond inside the bound', () => {
    assert.equal(isSolarCacheFresh(now - (SOLAR_CACHE_TTL_MS - 1), now), true);
  });

  it('rejects a record exactly at the bound', () => {
    assert.equal(isSolarCacheFresh(now - SOLAR_CACHE_TTL_MS, now), false);
  });

  it('rejects a record past the bound', () => {
    assert.equal(isSolarCacheFresh(now - SOLAR_CACHE_TTL_MS - 1, now), false);
  });

  it('the bound is 30 days', () => {
    assert.equal(SOLAR_CACHE_TTL_MS, 30 * DAY_MS);
  });
});

describe('PBI-045 AC-045-08: an expired record is deleted, not only overwritten', () => {
  it('the solar cache read path deletes the stale document', () => {
    assert.ok(
      SERVER.includes('snap.ref.delete()'),
      'solar cache read path does not delete the expired document'
    );
  });

  it('the deleting comment cites the operative clause', () => {
    assert.ok(
      /Service Specific Terms.*20\.2|§20\.2/.test(SERVER),
      'server.ts does not cite Service Specific Terms §20.2 at the deletion site'
    );
  });
});

describe('PBI-045 AC-045-09: the 25-day claim is gone', () => {
  it('the solar TTL constant is 30 days', () => {
    assert.equal(EVIDENCE_CLASS_TTL_MS.solar, 30 * DAY_MS);
  });

  it('environmental.ts no longer asserts a 25-day provider bound', () => {
    assert.ok(!ENVIRONMENTAL.includes('25 days'), 'environmental.ts still says "25 days"');
  });
});

// ---------------------------------------------------------------------------
// AC-045-10..11 — envSolar evidence contract
// ---------------------------------------------------------------------------

describe('PBI-045 AC-045-10: envSolar does not claim tier-1 evidence without a verified provider lookup', () => {
  it('returns no evidence item at tier >= 1 when unconfigured', async () => {
    const prevPlatform = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    const prevLegacy = process.env.GOOGLE_SOLAR_API_KEY;
    delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
    delete process.env.GOOGLE_SOLAR_API_KEY;
    try {
      const r: any = await envSolarTool.handler({ center: [18.4241, -33.9249] } as any, {} as any);
      const tiered = (r.evidence ?? []).filter((e: any) => typeof e.tier === 'number' && e.tier >= 1);
      assert.deepEqual(tiered, [], 'envSolar must emit no tier-1 evidence without a verified response');
    } finally {
      if (prevPlatform !== undefined) process.env.GOOGLE_MAPS_PLATFORM_KEY = prevPlatform;
      if (prevLegacy !== undefined) process.env.GOOGLE_SOLAR_API_KEY = prevLegacy;
    }
  });

  it('reports unavailable and names the proxy endpoint when unconfigured', async () => {
    const prevPlatform = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    const prevLegacy = process.env.GOOGLE_SOLAR_API_KEY;
    delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
    delete process.env.GOOGLE_SOLAR_API_KEY;
    try {
      const r: any = await envSolarTool.handler({ center: [18.4241, -33.9249] } as any, {} as any);
      const data = r.content?.[0]?.data ?? {};
      assert.equal(data.status, 'unavailable');
      assert.ok(String(data.endpoint ?? '').includes('/api/maps/solar'));
    } finally {
      if (prevPlatform !== undefined) process.env.GOOGLE_MAPS_PLATFORM_KEY = prevPlatform;
      if (prevLegacy !== undefined) process.env.GOOGLE_SOLAR_API_KEY = prevLegacy;
    }
  });
});

describe('PBI-045 AC-045-11: spatial guards survive the change', () => {
  it('rejects Null-Island', async () => {
    await assert.rejects(
      () => envSolarTool.handler({ center: [0, 0] } as any, {} as any),
      /Null-Island/
    );
  });

  it('rejects out-of-range coordinates', async () => {
    await assert.rejects(
      () => envSolarTool.handler({ center: [181, 0] } as any, {} as any),
      /SpatialBoundaryFailure/
    );
  });

  it('keeps the egress declaration for the direct server-side host', () => {
    assert.deepEqual(envSolarTool.egress, ['solar.googleapis.com']);
    assert.ok(ENVSOLAR.includes("egress: ['solar.googleapis.com']"));
  });
});

// ---------------------------------------------------------------------------
// AC-045-12..13 — panel labels
// ---------------------------------------------------------------------------

describe('PBI-045 AC-045-12: the panel names the Solar API, not the Maps API', () => {
  it('carries no Google Maps API literal', () => {
    assert.ok(!PANEL.includes('Google Maps API'), 'panel still says "Google Maps API"');
  });

  it('carries no internal tier vocabulary', () => {
    assert.ok(!PANEL.includes('Tier-0'), 'panel still says "Tier-0"');
    assert.ok(!PANEL.includes('Tier-1'), 'panel still says "Tier-1"');
  });
});

describe('PBI-045 AC-045-13: all three states share one source label', () => {
  it('every badge names the Solar API', () => {
    for (const state of ['available', 'unavailable', 'no-coverage'] as const) {
      const label = solarBadgeLabel(state);
      assert.ok(label.includes('Solar API'), `${state} badge does not name the Solar API: ${label}`);
    }
  });

  it('the unavailable and no-coverage badges stay distinguishable', () => {
    assert.notEqual(solarBadgeLabel('unavailable'), solarBadgeLabel('no-coverage'));
  });
});

// ---------------------------------------------------------------------------
// AC-045-14 — session route error names the key it reads
// ---------------------------------------------------------------------------

describe('PBI-045 AC-045-14: /api/maps/session names the resolved key', () => {
  it('no longer reports only the unused variable name', () => {
    assert.ok(
      !SERVER.includes("Google Maps API key not configured on server (GOOGLE_MAPS_API_KEY)."),
      'session route still names only GOOGLE_MAPS_API_KEY'
    );
  });

  it('names the primary variable in the error message', () => {
    assert.ok(
      SERVER.includes('Google Maps API key not configured on server (GOOGLE_MAPS_PLATFORM_KEY'),
      'session route error does not name GOOGLE_MAPS_PLATFORM_KEY'
    );
  });
});
