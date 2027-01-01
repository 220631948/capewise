/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/filmEventsComplianceScreener.unit.test.ts
 * PURPOSE:
 *   Unit tests for filmEventsComplianceScreener.ts and filmEventsScreenerUrl.ts.
 *   Verifies film shoot tiers (micro/small/medium/large), municipal event tiers
 *   (small/medium/large/major), by-law citation mapping, fail-closed
 *   UNKNOWN_COVERAGE semantics, and non-PII URL parameter round-trips.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  FILM_EVENTS_STATUTORY_DISCLAIMER,
  screenFilmEventsCompliance,
} from '../filmEventsComplianceScreener';
import {
  buildFilmEventsScreenerPath,
  buildFilmEventsScreenerSearchParams,
  parseBooleanFlag,
  parseFilmEventsMode,
  parseFilmEventsScale,
  parseScreenerLngLat,
  parseShootDateIso,
} from '../../../utils/filmEventsScreenerUrl';

describe('filmEventsComplianceScreener', () => {
  it('classifies private-property micro shoot with no overlays as CLEAR_INDICATIVE', () => {
    const result = screenFilmEventsCompliance({
      mode: 'film',
      scalePreset: 'micro',
      publicSpaceOrPark: false,
      requiresRoadClosure: false,
      usesAmplifiedSoundOrGenerators: false,
      nightOperations: false,
    });

    assert.equal(result.tierCode, 'MICRO');
    assert.equal(result.overallStatus, 'CLEAR_INDICATIVE');
    assert.equal(result.minimumLeadTimeWorkingDays, 2);
    assert.ok(result.triggeredCitations.some((c) => c.key === 'COCT_FILMING_BYLAW_2005'));
    assert.equal(result.disclaimer, FILM_EVENTS_STATUTORY_DISCLAIMER);
  });

  it('triggers heritage, coastal, SANParks, noise, and road-closure co-permits for a large shoot', () => {
    const result = screenFilmEventsCompliance({
      mode: 'film',
      scalePreset: 'large',
      requiresRoadClosure: true,
      usesAmplifiedSoundOrGenerators: true,
      nightOperations: true,
      publicSpaceOrPark: true,
      inHeritageOverlay: true,
      inCoastalZone: true,
      inBiodiversityOrProtectedArea: true,
      onScenicRouteOrDrive: true,
    });

    assert.equal(result.tierCode, 'LARGE');
    assert.equal(result.overallStatus, 'CO_PERMITS_REQUIRED');
    assert.equal(result.requiresCoPermits, true);
    assert.ok(result.minimumLeadTimeWorkingDays >= 10);

    const keys = new Set(result.triggeredCitations.map((c) => c.key));
    assert.ok(keys.has('COCT_FILMING_BYLAW_2005'));
    assert.ok(keys.has('WC_NOISE_CONTROL_REGS_2013'));
    assert.ok(keys.has('NHRA_SECTION_27'));
    assert.ok(keys.has('NHRA_SECTION_34'));
    assert.ok(keys.has('NEM_ICMA_COASTAL_HAZARD'));
    assert.ok(keys.has('SANPARKS_TMNP_CO_PERMIT'));
    assert.ok(keys.has('NEM_PAA_PROTECTED_AREA'));
    assert.ok(result.checklist.length >= 6);
  });

  it('classifies municipal events under CoCT Events By-Law with scaled lead times', () => {
    const smallEvent = screenFilmEventsCompliance({
      mode: 'event',
      scalePreset: 'small_event',
      publicSpaceOrPark: true,
    });
    const majorEvent = screenFilmEventsCompliance({
      mode: 'event',
      scalePreset: 'major_event',
      usesAmplifiedSoundOrGenerators: true,
    });

    assert.equal(smallEvent.authorityOffice, 'City of Cape Town Events Permit Office');
    assert.equal(smallEvent.minimumLeadTimeWorkingDays, 15);
    assert.ok(smallEvent.triggeredCitations.some((c) => c.key === 'COCT_EVENTS_BYLAW_2009'));

    assert.equal(majorEvent.tierCode, 'MAJOR_EVENT');
    assert.equal(majorEvent.minimumLeadTimeWorkingDays, 120);
    assert.equal(majorEvent.overallStatus, 'CO_PERMITS_REQUIRED');
  });

  it('fails closed as UNKNOWN_COVERAGE whenever any upstream layer is unavailable', () => {
    const result = screenFilmEventsCompliance({
      mode: 'film',
      scalePreset: 'micro',
      publicSpaceOrPark: false,
      unknownCoverageCount: 2,
      unknownCoverageLayers: ['CoCT Heritage Inventory', 'Live Weather'],
    });

    assert.equal(result.overallStatus, 'UNKNOWN_COVERAGE');
    assert.equal(result.hasUnknownCoverage, true);
    assert.deepEqual(result.unknownCoverageLayers, ['CoCT Heritage Inventory', 'Live Weather']);
    assert.ok(
      result.operationalWarnings.some((w) => w.includes('UNKNOWN_COVERAGE')),
      'must emit explicit UNKNOWN_COVERAGE manual verification warning',
    );
  });
});

describe('filmEventsScreenerUrl', () => {
  it('round-trips non-PII query parameters and rejects Null Island coordinates', () => {
    const params = buildFilmEventsScreenerSearchParams({
      mode: 'event',
      scale: 'large_event',
      date: '2026-11-15',
      erf: '1234',
      suburb: 'Green Point',
      coordinates: [18.4098, -33.9068],
      requiresRoadClosure: true,
      usesAmplifiedSoundOrGenerators: true,
      nightOperations: false,
      publicSpaceOrPark: true,
    });

    assert.equal(parseFilmEventsMode(params.get('mode')), 'event');
    assert.equal(parseFilmEventsScale(params.get('scale'), 'event'), 'large_event');
    assert.equal(parseShootDateIso(params.get('date')), '2026-11-15');
    assert.deepEqual(parseScreenerLngLat(params.get('lng'), params.get('lat')), [18.4098, -33.9068]);
    assert.equal(parseBooleanFlag(params.get('road')), true);
    assert.equal(parseBooleanFlag(params.get('noise')), true);
    assert.equal(parseBooleanFlag(params.get('night')), false);
    assert.equal(parseBooleanFlag(params.get('public')), true);

    const path = buildFilmEventsScreenerPath({
      mode: 'film',
      scale: 'medium',
      date: '2026-12-01',
      coordinates: [18.4241, -33.9249],
    });
    assert.equal(
      path,
      '/film-events-screener?mode=film&scale=medium&date=2026-12-01&lng=18.42410&lat=-33.92490',
    );

    // Reject Null Island & invalid dates
    assert.equal(parseScreenerLngLat('0', '0'), undefined);
    assert.equal(parseScreenerLngLat('NaN', '-33.92'), undefined);
    assert.equal(parseShootDateIso('2026-02-31'), undefined);
  });
});
