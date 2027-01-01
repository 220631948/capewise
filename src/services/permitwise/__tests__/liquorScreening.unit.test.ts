/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/liquorScreening.unit.test.ts
 * PURPOSE:
 *   Deterministic unit and contract tests for PermitWise alcohol land-use
 *   entries, CoCT 2013 Liquor By-law Category 1–4 trading hours, hospitality
 *   screener liquor integration, 500m CoCT ODP municipal proximity counts,
 *   and ParcelDetailPage str_hospitality tab wiring.
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test discovered by npm run test:discover.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  LIQUOR_STATUTORY_USES,
  matchLandUseIntent,
  resolveStatutoryUseName,
} from '@/services/permitwise/dms2015RulesMatrix';
import {
  COCT_LIQUOR_TRADING_HOURS_CATEGORIES,
  evaluateLiquorScreening,
  resolveCoctLiquorTradingHours,
} from '@/services/permitwise/liquorScreeningService';
import {
  DEFAULT_LIQUOR_PROXIMITY_RADIUS_METERS,
  WCLA_SECTION_34_PARTIAL_DISCLAIMER,
  buildCoctOdpRadiusCountUrl,
  queryLiquorMunicipalProximity,
} from '@/services/permitwise/liquorProximityService';
import { evaluateStrHospitalityCompliance } from '@/services/permitwise/StrHospitalityComplianceService';
import { screenStrCompliance } from '@/services/permitwise/strComplianceScreener';
import { COCT_ODP_LAYERS } from '@/registry/gisEndpoints';

describe('PermitWise & Hospitality Liquor Screening', () => {
  it('1. Resolves DMS 2015 alcohol land-use entries and aliases via matchLandUseIntent without false collisions', () => {
    assert.deepEqual(
      [...LIQUOR_STATUTORY_USES],
      ['Business premises', 'Place of entertainment', 'Sale of alcoholic beverages'],
    );

    // Alias resolution
    assert.equal(resolveStatutoryUseName('bottle store'), 'Business premises');
    assert.equal(resolveStatutoryUseName('liquor store'), 'Business premises');
    assert.equal(resolveStatutoryUseName('pub'), 'Place of entertainment');
    assert.equal(resolveStatutoryUseName('cocktail bar'), 'Place of entertainment');
    assert.equal(resolveStatutoryUseName('shebeen'), 'Place of entertainment');
    assert.equal(resolveStatutoryUseName('tavern'), 'Place of entertainment');
    assert.equal(resolveStatutoryUseName('restaurant alcohol service'), 'Sale of alcoholic beverages');
    assert.equal(resolveStatutoryUseName('on-consumption'), 'Sale of alcoholic beverages');

    // Guard against short-keyword false collisions (bar/pub must respect word boundaries)
    assert.equal(resolveStatutoryUseName('public'), null);
    assert.equal(resolveStatutoryUseName('embargo'), null);
    assert.equal(resolveStatutoryUseName('bistro'), 'Restaurant');
    assert.equal(resolveStatutoryUseName('industry'), 'Industry');

    // Deterministic zone classifications
    const gb1LiquorShop = matchLandUseIntent('bottle store', 'GB1');
    assert.ok(gb1LiquorShop);
    assert.equal(gb1LiquorShop.statutoryUseName, 'Business premises');
    assert.equal(gb1LiquorShop.regulatoryStatus, 'PRIMARY_RIGHT');
    assert.match(gb1LiquorShop.policyReference, /CoCT MPBL Item 59\(a\)/);

    const mu1Alcohol = matchLandUseIntent('restaurant alcohol service', 'MU1');
    assert.ok(mu1Alcohol);
    assert.equal(mu1Alcohol.statutoryUseName, 'Sale of alcoholic beverages');
    assert.equal(mu1Alcohol.regulatoryStatus, 'PRIMARY_RIGHT');
    assert.match(mu1Alcohol.policyReference, /CoCT MPBL Item 63\(a\)/);

    const lb2Entertainment = matchLandUseIntent('tavern', 'LB2');
    assert.ok(lb2Entertainment);
    assert.equal(lb2Entertainment.statutoryUseName, 'Place of entertainment');
    assert.equal(lb2Entertainment.regulatoryStatus, 'CONSENT_REQUIRED');

    const sr2Tavern = matchLandUseIntent('tavern', 'SR2');
    assert.ok(sr2Tavern);
    assert.equal(sr2Tavern.regulatoryStatus, 'REZONING_REQUIRED');

    const sr1Tavern = matchLandUseIntent('tavern', 'SR1');
    assert.ok(sr1Tavern);
    assert.equal(sr1Tavern.regulatoryStatus, 'REZONING_REQUIRED');
  });

  it('2. Maps base zones to CoCT 2013 Liquor By-law Category 1 to 6 trading hours and fails closed on unknown zones', () => {
    assert.equal(Object.keys(COCT_LIQUOR_TRADING_HOURS_CATEGORIES).length, 6);

    const cat1 = resolveCoctLiquorTradingHours('SR1');
    assert.ok(cat1);
    assert.equal(cat1.categoryNumber, 1);
    assert.match(cat1.onConsumptionStandard, /11:00 – 23:00/);
    assert.match(cat1.offConsumptionStandard, /09:00 – 18:00/);
    assert.match(cat1.extendedTradingSection6, /Section 6\(5\)/);
    assert.match(cat1.wclaSection59Note, /Section 59\(1\)/);

    const cat2 = resolveCoctLiquorTradingHours('MU1');
    assert.ok(cat2);
    assert.equal(cat2.categoryNumber, 2);
    assert.match(cat2.onConsumptionStandard, /11:00 – 00:00/);
    assert.match(cat2.extendedTradingSection6, /Section 6\(5\)/);

    const cat2Lb1 = resolveCoctLiquorTradingHours('LB1');
    assert.ok(cat2Lb1);
    assert.equal(cat2Lb1.categoryNumber, 2);

    const cat2Mu2 = resolveCoctLiquorTradingHours('MU2');
    assert.ok(cat2Mu2);
    assert.equal(cat2Mu2.categoryNumber, 2);

    const cat3 = resolveCoctLiquorTradingHours('GB4');
    assert.ok(cat3);
    assert.equal(cat3.categoryNumber, 3);
    assert.match(cat3.onConsumptionStandard, /11:00 – 02:00/);

    const cat4 = resolveCoctLiquorTradingHours('GI1');
    assert.ok(cat4);
    assert.equal(cat4.categoryNumber, 4);
    assert.match(cat4.onConsumptionStandard, /11:00 – 02:00/);

    // Fail-closed on missing or unknown zoning
    assert.equal(resolveCoctLiquorTradingHours(null), null);
    assert.equal(resolveCoctLiquorTradingHours(''), null);
    assert.equal(resolveCoctLiquorTradingHours('UNKNOWN_ZONE_99'), null);
  });

  it('3. Replaces static liquor text notes in StrHospitalityComplianceService and strComplianceScreener with structured liquorScreening', () => {
    // StrHospitalityComplianceService: GR4 hotel consent (>6 rooms) previously had static liquor note
    const gr4Hotel = evaluateStrHospitalityCompliance({
      zoningCode: 'GR4',
      guestBedrooms: 10,
      payingGuests: 20,
      residentOperator: false,
      parkingZone: 'Standard',
    });
    assert.equal(gr4Hotel.status, 'CONSENT_USE_REQUIRED');
    assert.ok(
      !gr4Hotel.conditions.some((c) => /liquor\/business licensing/i.test(c)),
      'Static liquor text note must be removed from StrHospitalityComplianceService conditions',
    );
    assert.equal(gr4Hotel.liquorScreening.status, 'REZONING_REQUIRED');
    assert.equal(gr4Hotel.liquorScreening.tradingHours?.categoryNumber, 1);
    assert.match(gr4Hotel.liquorScreening.wclaSection36Prerequisite.statutoryReference, /Section 36/);

    // StrHospitalityComplianceService: GB2 hotel primary right
    const gb2Hotel = evaluateStrHospitalityCompliance({
      zoningCode: 'GB2',
      guestBedrooms: 12,
      payingGuests: 24,
      residentOperator: false,
      parkingZone: 'PT1',
    });
    assert.equal(gb2Hotel.liquorScreening.status, 'PERMITTED_PRIMARY');
    assert.equal(gb2Hotel.liquorScreening.tradingHours?.categoryNumber, 3);
    assert.equal(gb2Hotel.liquorScreening.wclaSection36Prerequisite.satisfiedByBaseZoning, true);
    assert.equal(gb2Hotel.liquorScreening.useBreakdown.length, 3);

    // StrHospitalityComplianceService: Fail-closed when zoning unavailable
    const missing = evaluateStrHospitalityCompliance({
      zoningCode: null,
      guestBedrooms: 2,
      payingGuests: 4,
      residentOperator: true,
      parkingZone: 'Standard',
    });
    assert.equal(missing.liquorScreening.status, 'ZONING_UNAVAILABLE');
    assert.equal(missing.liquorScreening.tradingHours, null);

    // strComplianceScreener: GB4 primary right previously had static liquor note
    const gb4Screen = screenStrCompliance({
      zoneCode: 'GB4',
      guestRooms: 8,
      residentOperator: false,
    });
    assert.equal(gb4Screen.pathway, 'PRIMARY_RIGHT');
    assert.ok(
      !gb4Screen.conditions.some((c) => /liquor or business licensing/i.test(c)),
      'Static liquor text note must be removed from strComplianceScreener conditions',
    );
    assert.equal(gb4Screen.liquorScreening.status, 'PERMITTED_PRIMARY');
    assert.equal(gb4Screen.liquorScreening.tradingHours?.categoryNumber, 3);

    // Plain-English citations only (zero § governance markers)
    for (const screening of [
      gr4Hotel.liquorScreening,
      gb2Hotel.liquorScreening,
      missing.liquorScreening,
      gb4Screen.liquorScreening,
      evaluateLiquorScreening('MU1'),
      evaluateLiquorScreening('LB2'),
    ]) {
      const serialized = JSON.stringify(screening);
      assert.ok(!serialized.includes('§'), `Raw section symbol found in liquorScreening: ${serialized}`);
    }
  });

  it('4. Queries 500m CoCT ODP schools, health, and suburbWards counts in EPSG:4326 [lng, lat] order and fails closed on errors or Null Island', async () => {
    const requestedUpstreamUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const rawUrl = typeof input === 'string' ? input : input.toString();
      assert.ok(rawUrl.startsWith('/api/proxy?url='), `Expected /api/proxy URL, got ${rawUrl}`);
      const upstream = decodeURIComponent(rawUrl.slice('/api/proxy?url='.length));
      requestedUpstreamUrls.push(upstream);

      if (upstream.startsWith(COCT_ODP_LAYERS.schools.url)) {
        return new Response(JSON.stringify({ count: 4 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (upstream.startsWith(COCT_ODP_LAYERS.health.url)) {
        return new Response(JSON.stringify({ count: 2 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (upstream.startsWith(COCT_ODP_LAYERS.suburbWards.url)) {
        return new Response(JSON.stringify({ count: 1 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: { message: 'Unexpected layer' } }), { status: 404 });
    };

    const capeTownCbd: [number, number] = [18.4241, -33.9249];
    const okResult = await queryLiquorMunicipalProximity(capeTownCbd, {
      fetchImpl: mockFetch,
    });

    assert.equal(okResult.status, 'VERIFIED_PARTIAL');
    assert.equal(okResult.radiusMeters, DEFAULT_LIQUOR_PROXIMITY_RADIUS_METERS);
    assert.deepEqual(okResult.coordinates, capeTownCbd);
    assert.equal(okResult.schools.status, 'VERIFIED');
    assert.equal(okResult.schools.count, 4);
    assert.equal(okResult.health.status, 'VERIFIED');
    assert.equal(okResult.health.count, 2);
    assert.equal(okResult.suburbWards.status, 'VERIFIED');
    assert.equal(okResult.suburbWards.count, 1);
    assert.equal(okResult.isPartialScreening, true);
    assert.equal(okResult.disclaimer, WCLA_SECTION_34_PARTIAL_DISCLAIMER);
    assert.match(okResult.disclaimer, /places of worship/i);
    assert.match(okResult.disclaimer, /aged-care/i);
    assert.match(okResult.disclaimer, /rehabilitation centres/i);

    // Verify EPSG:4326 [lng, lat] order and 500m radius on every upstream query
    assert.equal(requestedUpstreamUrls.length, 3);
    for (const url of requestedUpstreamUrls) {
      assert.ok(url.includes('geometry=18.4241%2C-33.9249'), `Expected [lng,lat] geometry in ${url}`);
      assert.ok(url.includes('inSR=4326'), `Expected inSR=4326 in ${url}`);
      assert.ok(url.includes('distance=500'), `Expected distance=500 in ${url}`);
      assert.ok(url.includes('units=esriSRUnit_Meter'), `Expected meter units in ${url}`);
      assert.ok(url.includes('returnCountOnly=true'), `Expected returnCountOnly=true in ${url}`);
    }

    // Verify buildCoctOdpRadiusCountUrl directly
    const built = buildCoctOdpRadiusCountUrl(COCT_ODP_LAYERS.schools.url, capeTownCbd, 500);
    assert.ok(built.startsWith(`${COCT_ODP_LAYERS.schools.url}/query?`));

    // Reject Null Island [0, 0] and out-of-bounds coordinates fail-closed without calling fetch
    let fetchCalledOnInvalid = false;
    const guardFetch: typeof fetch = async () => {
      fetchCalledOnInvalid = true;
      throw new Error('Should not be called');
    };
    for (const badCoords of [
      [0, 0] as [number, number],
      [0.00001, -0.00001] as [number, number],
      [200, -33.9] as [number, number],
      null,
    ]) {
      const badRes = await queryLiquorMunicipalProximity(badCoords, { fetchImpl: guardFetch });
      assert.equal(badRes.status, 'UNVERIFIED');
      assert.equal(badRes.schools.status, 'UNVERIFIED');
      assert.equal(badRes.schools.count, null);
      assert.equal(badRes.health.count, null);
      assert.equal(badRes.suburbWards.count, null);
    }
    assert.equal(fetchCalledOnInvalid, false, 'Invalid/Null-Island coordinates must not trigger network calls');

    // Fail-closed UNVERIFIED on network errors
    const failingFetch: typeof fetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    const netFailRes = await queryLiquorMunicipalProximity(capeTownCbd, {
      fetchImpl: failingFetch,
    });
    assert.equal(netFailRes.status, 'UNVERIFIED');
    assert.equal(netFailRes.schools.status, 'UNVERIFIED');
    assert.equal(netFailRes.schools.count, null);
    assert.equal(netFailRes.health.status, 'UNVERIFIED');
    assert.equal(netFailRes.suburbWards.status, 'UNVERIFIED');
    assert.ok(netFailRes.error && netFailRes.error.includes('Unable to verify'));

    // Fail-closed UNVERIFIED when one layer returns ArcGIS error payload
    const partialErrorFetch: typeof fetch = async (input) => {
      const rawUrl = typeof input === 'string' ? input : input.toString();
      const upstream = decodeURIComponent(rawUrl.slice('/api/proxy?url='.length));
      if (upstream.startsWith(COCT_ODP_LAYERS.health.url)) {
        return new Response(JSON.stringify({ error: { code: 500, message: 'Layer offline' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ count: 3 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const partialRes = await queryLiquorMunicipalProximity(capeTownCbd, {
      fetchImpl: partialErrorFetch,
    });
    assert.equal(partialRes.status, 'UNVERIFIED');
    assert.equal(partialRes.schools.status, 'VERIFIED');
    assert.equal(partialRes.schools.count, 3);
    assert.equal(partialRes.health.status, 'UNVERIFIED');
    assert.equal(partialRes.health.count, null);
  });

  it('5. Verifies ParcelDetailPage lazy str_hospitality tab and LiquorComplianceCard contract', () => {
    const parcelPageSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/pages/app/ParcelDetailPage.tsx'),
      'utf8',
    );
    assert.ok(
      parcelPageSrc.includes('const StrHospitalityWorkbenchTab = lazy('),
      'StrHospitalityWorkbenchTab must remain lazy-loaded in ParcelDetailPage.tsx',
    );
    assert.ok(
      parcelPageSrc.includes('<TabsContent value="str_hospitality"') &&
        parcelPageSrc.includes('coordinates={'),
      'ParcelDetailPage.tsx must pass validated coordinates to StrHospitalityWorkbenchTab inside str_hospitality tab',
    );

    const tabSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/property/StrHospitalityWorkbenchTab.tsx'),
      'utf8',
    );
    assert.ok(
      tabSrc.includes('LiquorComplianceCard'),
      'StrHospitalityWorkbenchTab must mount LiquorComplianceCard',
    );

    const cardSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/property/LiquorComplianceCard.tsx'),
      'utf8',
    );
    assert.ok(
      cardSrc.includes('aria-expanded={isExpanded}') &&
        cardSrc.includes('aria-controls="liquor-screening-panel"'),
      'LiquorComplianceCard must render accessible collapsible disclosure attributes',
    );
    assert.ok(
      cardSrc.includes('WCLA_SECTION_34_PARTIAL_DISCLAIMER') &&
        cardSrc.includes('Partial WCLA Section 34 Screening'),
      'LiquorComplianceCard must display explicit partial WCLA Section 34 disclaimer',
    );
  });
});
