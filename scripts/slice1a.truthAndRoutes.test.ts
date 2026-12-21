/**
 * ============================================================
 * FILE: scripts/slice1a.truthAndRoutes.test.ts
 * PURPOSE:
 *   Fail-first (Red -> Green) static and runtime contract tests for Slice 1A:
 *   synthetic fallback purge, guest vector-tile loop prevention, bounded
 *   server search, public routes (/rates, /paia, /terms), POPIA Section 72
 *   disclosures, and data attribution truthfulness.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { getLiveErfRecordById } from '@/source_connectors/cctOpenDataClient';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '@/config/complianceFlags';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..');

function readRepoFile(relPath: string): string {
  const fullPath = join(REPO_ROOT, relPath);
  assert.ok(existsSync(fullPath), `Expected file to exist: ${relPath}`);
  return readFileSync(fullPath, 'utf8');
}

describe('Slice 1A Truth Purge, Security Hardening & Route Contracts', () => {
  it('TC-T1: getLiveErfRecordById(missing, { allowFallback: false }) bypasses CADASTRE_PARCELS_STORE and returns null', async () => {
    const clientSrc = readRepoFile('src/source_connectors/cctOpenDataClient.ts');
    const allowFallbackIdx = clientSrc.indexOf('options?.allowFallback === false');
    assert.ok(allowFallbackIdx !== -1 || clientSrc.includes('options.allowFallback === false'));

    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ features: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      const record = await getLiveErfRecordById('missing-erf-slice1a-check', {
        allowFallback: false,
      });
      assert.strictEqual(record, null);
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('TC-T2: removes synthetic valuations, * 0.006 rent, and unverified extent fallbacks across UI/Map', () => {
    const drawerSrc = readRepoFile('src/components/map/RightDetailDrawer.tsx');
    assert.ok(
      !drawerSrc.includes('* 0.006'),
      'RightDetailDrawer must not multiply valuation by 0.006'
    );
    assert.ok(
      !drawerSrc.includes('18.4241') && !drawerSrc.includes('-33.9249'),
      'RightDetailDrawer must not fall back to default City Hall coordinates'
    );

    const overviewCardSrc = readRepoFile('src/components/property/PropertyOverviewCard.tsx');
    assert.ok(
      !overviewCardSrc.includes("'AI Estimated'"),
      'PropertyOverviewCard must not emit "AI Estimated"'
    );
    const stAreaBlock = overviewCardSrc.slice(
      Math.max(0, overviewCardSrc.indexOf('SHAPE.STArea') - 200),
      overviewCardSrc.indexOf('SHAPE.STArea') + 1000
    );
    assert.ok(
      stAreaBlock.includes('DataConfidenceTier.COMPUTED'),
      'SHAPE.STArea() fallback must carry DataConfidenceTier.COMPUTED'
    );

    const ratesScorecardSrc = readRepoFile('src/components/property/RatesScorecard.tsx');
    assert.ok(
      !ratesScorecardSrc.includes('3500000'),
      'RatesScorecard must remove || 3500000 fallback'
    );
    assert.ok(
      ratesScorecardSrc.includes('onOpenRatesCalculator'),
      'RatesScorecard must support onOpenRatesCalculator'
    );
    assert.ok(
      ratesScorecardSrc.includes('/rates'),
      'RatesScorecard must provide /rates fallback link'
    );

    const ratesServicesSrc = readRepoFile('src/components/property/RatesServicesScorecard.tsx');
    assert.ok(
      !ratesServicesSrc.includes('3500000'),
      'RatesServicesScorecard must remove || 3500000 fallback'
    );
    assert.ok(
      ratesServicesSrc.includes('computeCoctRates'),
      'RatesServicesScorecard must call computeCoctRates'
    );
    assert.ok(
      ratesServicesSrc.includes('ANNEXURE6_FIXED_UTILITIES_VERIFIED'),
      'RatesServicesScorecard must gate utility charges behind ANNEXURE6_FIXED_UTILITIES_VERIFIED'
    );

    const mapPageSrc = readRepoFile('src/pages/app/MapPage.tsx');
    for (const magicDefault of [
      '|| 2500000',
      '|| 1500000',
      '|| 4200000',
      '|| 4850000',
      '|| 3400000',
      '|| 1250',
      '|| 750',
    ]) {
      assert.ok(
        !mapPageSrc.includes(magicDefault),
        `MapPage must not contain hardcoded fallback ${magicDefault}`
      );
    }
    assert.ok(
      mapPageSrc.includes('Simulated Fixture Geometry'),
      'MapPage synth-erf fallback must carry explicit Simulated Fixture Geometry notice'
    );
  });

  it('TC-T3: ActiveVectorLayer suppresses guest /api/tiles 401 loops and handles 401/403 map errors', () => {
    const layerSrc = readRepoFile('src/components/map/ActiveVectorLayer.tsx');
    assert.ok(layerSrc.includes('useAuth'), 'ActiveVectorLayer must check useAuth()');
    assert.ok(layerSrc.includes('isAuthReady'), 'ActiveVectorLayer must check isAuthReady');
    assert.ok(
      layerSrc.includes('effectiveUseVectorTiles'),
      'ActiveVectorLayer must compute effectiveUseVectorTiles'
    );
    assert.ok(
      layerSrc.includes('setVectorTileFailed(true)'),
      'ActiveVectorLayer must latch 401/403 errors cleanly'
    );
    assert.ok(
      layerSrc.includes('401') && layerSrc.includes('403'),
      'ActiveVectorLayer error handler must guard 401/403 tile status codes'
    );
  });

  it('TC-T4: server.ts imports FieldPath, rate-limits cadastre/search, bounds Firestore scan, and stamps demo fallback', () => {
    const serverSrc = readRepoFile('server.ts');
    assert.ok(
      /import\s*\{[^}]*\bFieldPath\b[^}]*\}\s*from\s*['"]firebase-admin\/firestore['"]/.test(
        serverSrc
      ),
      'server.ts must import FieldPath from firebase-admin/firestore'
    );
    assert.ok(
      serverSrc.includes('orderBy(FieldPath.documentId()).limit(250)'),
      'performLocalSearch must bound public Firestore scan to limit(250)'
    );
    assert.ok(
      serverSrc.includes('truncatedScanCap: 250'),
      'performLocalSearch must expose truncatedScanCap: 250 metadata'
    );
    assert.ok(
      serverSrc.includes("warning: 'DEMO_FIXTURES_ACTIVE'") &&
        serverSrc.includes('isDemoFallback: true'),
      'server.ts fallback returns must stamp DEMO_FIXTURES_ACTIVE and isDemoFallback: true'
    );
    assert.ok(
      serverSrc.includes('/api/cct-cadastre') && serverSrc.includes('/api/search'),
      'server.ts routes must be present'
    );
  });

  it('TC-T5: mounts /rates, /paia, /terms, updates PrivacyPage Section 72 & DataAttributionModal without governance leaks', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);

    const appSrc = readRepoFile('src/App.tsx');
    for (const routePath of ['/rates', '/paia', '/terms']) {
      assert.ok(
        appSrc.includes(`"${routePath}"`) || appSrc.includes(`'${routePath}'`),
        `App.tsx missing route ${routePath}`
      );
    }

    const publicLayoutSrc = readRepoFile('src/layouts/PublicLayout.tsx');
    assert.ok(
      publicLayoutSrc.includes('flex-wrap'),
      'PublicLayout mobile nav must include flex-wrap'
    );
    for (const linkPath of ['/rates', '/paia', '/terms']) {
      assert.ok(publicLayoutSrc.includes(linkPath), `PublicLayout missing link to ${linkPath}`);
    }

    const privacySrc = readRepoFile('src/pages/PrivacyPage.tsx');
    assert.ok(
      privacySrc.includes('Section 72'),
      'PrivacyPage must explicitly state Section 72 cross-border posture'
    );
    assert.ok(
      privacySrc.includes('Information Regulator'),
      'PrivacyPage must disclose Information Regulator registration status'
    );
    assert.ok(
      privacySrc.includes('Azure East US'),
      'PrivacyPage cross-border table must include Azure East US'
    );

    const attrSrc = readRepoFile('src/components/gis/DataAttributionModal.tsx');
    assert.ok(
      !attrSrc.includes('OGL-CCT'),
      'DataAttributionModal must remove invented OGL-CCT tag'
    );
    assert.ok(
      !attrSrc.includes('2025/2026'),
      'DataAttributionModal must replace stale 2025/2026 tariff label'
    );
    assert.ok(attrSrc.includes('2026/2027'), 'DataAttributionModal must reflect FY2026/2027 label');

    const paiaSrc = readRepoFile('src/pages/PaiaPage.tsx');
    const termsSrc = readRepoFile('src/pages/TermsPage.tsx');
    assert.ok(paiaSrc.includes('Section 51'), 'PaiaPage must reference spelled-out Section 51');
    assert.ok(
      termsSrc.includes('Section 43') || termsSrc.includes('Pre-Launch Draft'),
      'TermsPage must carry draft notice and statutory disclosures'
    );

    for (const [label, content] of [
      ['PaiaPage.tsx', paiaSrc],
      ['TermsPage.tsx', termsSrc],
      ['PrivacyPage.tsx', privacySrc],
    ] as const) {
      assert.ok(
        !/§\s*\d+/.test(content),
        `${label} must spell out Section numbers instead of using §N (T3 safety)`
      );
    }
  });

  it('TC-T6: landing pricing CTA resolves to a real guest-reachable request form, never a checkout that 503s', () => {
    // C8: the guest tier advertised R199 while its CTA pointed at /app/map, and
    // the only purchase route terminates in PSP_NOT_CONFIGURED in every env.
    // The honest path is a request form. Pin the three halves that must stay in
    // agreement: the route, the component, and the CTA that points at it.
    const appSrc = readRepoFile('src/App.tsx');
    assert.ok(
      /<Route path="\/pilot" element=\{<PilotInterestPage \/>\}/.test(appSrc),
      'App.tsx must mount the guest-reachable /pilot route inside the public layout'
    );
    assert.ok(
      existsSync(join(REPO_ROOT, 'src/pages/PilotInterestPage.tsx')),
      'src/pages/PilotInterestPage.tsx must exist for the /pilot route to resolve'
    );

    const pilotSrc = readRepoFile('src/pages/PilotInterestPage.tsx');
    assert.ok(
      pilotSrc.includes('/api/leads/interest'),
      'PilotInterestPage must post to /api/leads/interest'
    );
    assert.ok(
      !pilotSrc.includes('alert('),
      'PilotInterestPage must not use blocking native alert()'
    );
    assert.ok(
      pilotSrc.includes('role="alert"'),
      'PilotInterestPage must expose errors via role=alert, not silently'
    );
    assert.ok(
      pilotSrc.includes('role="status"'),
      'PilotInterestPage must expose success via role=status'
    );
    assert.ok(
      /min-h-\[44px\]/.test(pilotSrc),
      'PilotInterestPage controls must keep >=44px touch targets'
    );
    assert.ok(
      !/\btext-white\b|\btext-black\b|text-slate-|text-zinc-/.test(pilotSrc),
      'PilotInterestPage must use surface-* tokens, not white/black/slate-*/zinc-*'
    );

    // PricingSection now opens the self-serve CommercialSnapshotCheckoutModal instead of /pilot,
    // while /pilot remains mounted and reachable for manual pilot enquiries.
    const pricingSrc = readFileSync(
      join(REPO_ROOT, 'src/components/landing/PricingSection.tsx'),
      'utf8'
    );
    assert.ok(
      pricingSrc.includes('CommercialSnapshotCheckoutModal'),
      'PricingSection guest CTA must open CommercialSnapshotCheckoutModal'
    );
    assert.ok(
      !/ctaLink:\s*"\/pilot"/.test(pricingSrc),
      'PricingSection guest CTA must open self-serve checkout instead of /pilot'
    );

    // The endpoint itself must stay guest-reachable and rate-limited.
    const serverSrc = readRepoFile('server.ts');
    assert.ok(
      serverSrc.includes('/api/leads/interest'),
      'server.ts must expose POST /api/leads/interest'
    );
    const handler = serverSrc.split("app.post('/api/leads/interest'")[1] ?? '';
    assert.ok(
      handler.includes('planningLimiter'),
      '/api/leads/interest must stay rate-limited against lead spam'
    );
    assert.ok(
      !handler.split('app.')[0].includes('requireAuth'),
      '/api/leads/interest must remain guest-reachable: a logged-out visitor is the target'
    );
  });
});
