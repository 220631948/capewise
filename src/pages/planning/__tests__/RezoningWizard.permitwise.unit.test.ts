/**
 * ============================================================
 * FILE: src/pages/planning/__tests__/RezoningWizard.permitwise.unit.test.ts
 * PURPOSE:
 *   Unit & contract verification suite for the PermitWise-wired RezoningWizard
 *   and LUM01 Pre-Application & Section 99 Motivation Pack export pipeline.
 *
 * RESPONSIBILITIES:
 *   - Verify all 12 DMS 2015 zones are dynamically sourced from DMS_2015_RULES_MATRIX.
 *   - Verify all 6 MPBL Section 42 application pathways and LUM01 checklists.
 *   - Verify 6-dimension departure evaluation via DepartureDeltaService.
 *   - Verify Null Island [0, 0] rejection and verified heritageSource/environmentalSource provenance.
 *   - Verify fatal blocker score capping at <= 25 via StatutoryHardBlockerService subScreeners.
 *   - Verify safe-harbor warnings for unmapped parcels.
 *   - Verify PII scrubbing via geminiService.scrubParcelData before LLM prompt creation.
 *   - Verify structured LUM01 PDF generation via buildStatutorySummaryPdf.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DMS_2015_RULES_MATRIX } from '@/services/permitwise/dms2015RulesMatrix';
import { buildStatutorySummaryPdf } from '@/services/dossierPdfService';
import type { HeritageStatusResult } from '@/services/planning/HeritageService';
import type { EnvironmentalHazardResult } from '@/types/environmentalHazard';
import {
  MPBL_APPLICATION_PATHWAYS,
  WIZARD_STATUTORY_SAFE_HARBOR_DISCLAIMER,
  buildDeterministicMotivationDraft,
  buildLum01PdfOptions,
  buildScrubbedMotivationPrompt,
  evaluateWizardPermitWise,
  getDmsZoneOptions,
  runWizardOverlayScreening,
  type MotivationDraftState,
} from '../rezoningWizardEngine';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../../..');

const BASE_SPLUMA = {
  spatialJustice: 'Infill residential units near public transit promote spatial equity.',
  sustainability: 'Higher density limits urban sprawl onto agricultural fringe land.',
  efficiency: 'Optimises existing municipal water, sewer, and electrical capacity.',
  resilience: 'Compact envelope incorporates permeable surfaces and solar orientation.',
  goodAdministration: 'Complies with MPBL Section 82 notification requirements.',
};

function makeBaseState(overrides: Partial<MotivationDraftState> = {}): MotivationDraftState {
  return {
    erfNumber: '2415',
    parcelId: 'erf-2415',
    suburb: 'Claremont',
    extentM2: 650,
    currentZoning: 'SR1',
    proposedZoning: 'GR2',
    applicationPathways: ['rezoning', 'permanent_departure'],
    proposedLandUseIntent: 'Flats',
    expectedUnits: 6,
    proposedCoveragePercent: 65,
    proposedHeightMeters: 14.0,
    proposedFar: 1.4,
    proposedParkingBays: 3,
    streetSetbackMeters: 2.0,
    commonBoundarySetbackMeters: 1.5,
    coordinates: [18.4654, -33.9806],
    parcelProvenance: 'live-cadastre',
    splumaAlignment: BASE_SPLUMA,
    ...overrides,
  };
}

function makeHeritageResult(overrides: Partial<HeritageStatusResult> = {}): HeritageStatusResult {
  return {
    verdict: 'OUTSIDE_MAPPED_EXTENT',
    status: 'clear',
    zoneId: null,
    zoneName: null,
    grade: null,
    protectionTier: null,
    permitRequired: false,
    advisoryReview: false,
    distanceMeters: 240,
    provenanceNote: 'Outside mapped HPOZ extent.',
    proclamationGazette: null,
    section34: {
      yearBuilt: null,
      ageYears: null,
      isStructureAge60Plus: null,
      source: 'unverified',
      section34Triggered: false,
      advisoryNotice: 'Verify structure age under NHRA Section 34.',
    },
    isStructureAge60Plus: null,
    structureAgeYears: null,
    datasetId: 'DATA-022',
    datasetVersionDate: '2026-10-01',
    retrievedAt: '2026-12-28T10:00:00.000Z',
    dataSource: 'cct-odp-split3-live',
    ...overrides,
  };
}

function makeEnvironmentalResult(
  overrides: Partial<EnvironmentalHazardResult> = {}
): EnvironmentalHazardResult {
  return {
    verdict: 'NO_MAPPED_INTERSECTION',
    hazardIntersects: false,
    bufferProximity: false,
    primaryHazard: null,
    allHazards: [],
    nearestDistanceMeters: 850,
    statutoryNotice:
      'No mapped 1:50/1:100 year floodline or Coastal Setback Line intersection in named City of Cape Town / WCG datasets.',
    citations: [],
    evaluatedAt: '2026-12-28T10:00:00.000Z',
    ...overrides,
  };
}

describe('RezoningWizard PermitWise integration', () => {
  it('exposes all 12 verified DMS 2015 base zones dynamically from DMS_2015_RULES_MATRIX', () => {
    const options = getDmsZoneOptions();
    const matrixCodes = Object.keys(DMS_2015_RULES_MATRIX);
    assert.equal(options.length, 12);
    assert.deepEqual(
      options.map((o) => o.code),
      matrixCodes
    );
    assert.ok(options.some((o) => o.code === 'GI1'));
    assert.ok(options.some((o) => o.code === 'GB7'));
    assert.ok(options.some((o) => o.code === 'MU1'));
  });

  it('defines all 6 MPBL Section 42 application pathways and merges pathway-specific LUM01 checklists', () => {
    const ids = MPBL_APPLICATION_PATHWAYS.map((p) => p.id);
    assert.deepEqual(ids, [
      'rezoning',
      'consent_use',
      'permanent_departure',
      'subdivision',
      'consolidation',
      'restrictive_title',
    ]);

    const evaluation = evaluateWizardPermitWise(
      makeBaseState({
        applicationPathways: [
          'rezoning',
          'consent_use',
          'permanent_departure',
          'subdivision',
          'consolidation',
          'restrictive_title',
        ],
        proposedLandUseIntent: 'Place of instruction',
      })
    );

    assert.equal(evaluation.prerequisiteResult.primaryVerdict, 'CONSENT_REQUIRED');
    const labels = evaluation.mergedChecklist.map((c) => c.label);
    assert.ok(labels.some((l) => l.includes('LUM01')));
    assert.ok(labels.some((l) => l.includes('Plan of Subdivision')));
    assert.ok(labels.some((l) => l.includes('Plan of Consolidation')));
    assert.ok(labels.some((l) => l.includes('Conveyancer Certificate')));
  });

  it('scores all 6 envelope departure dimensions via DepartureDeltaService', () => {
    const evaluation = evaluateWizardPermitWise(
      makeBaseState({
        currentZoning: 'SR1',
        proposedHeightMeters: 14.0, // SR1 limit 10m -> departure
        proposedFar: 1.5, // SR1 limit 1.0 -> departure
        proposedCoveragePercent: 65, // SR1 limit 50% -> departure
        streetSetbackMeters: 2.0, // SR1 limit 3.5m -> departure
        commonBoundarySetbackMeters: 1.5, // SR1 limit 3.0m -> departure
        expectedUnits: 6,
        proposedParkingBays: 2, // SR1 standardRatio 1.0 -> 6 required -> departure
      })
    );

    const dimensions = evaluation.departureResult.deltas.map((d) => d.dimension);
    assert.deepEqual(dimensions, [
      'HEIGHT',
      'FLOOR_FACTOR',
      'COVERAGE',
      'STREET_SETBACK',
      'COMMON_SETBACK',
      'PARKING',
    ]);
    assert.equal(evaluation.departureResult.departuresRequiredCount, 6);
  });

  it('rejects Null Island [0, 0] before calling overlay services and records verified provenance for valid coordinates', async () => {
    let heritageCalled = false;
    let envCalled = false;

    const rejected = await runWizardOverlayScreening(
      'erf-0',
      [0, 0],
      undefined,
      {
        fetchHeritage: async () => {
          heritageCalled = true;
          return makeHeritageResult();
        },
        evaluateEnvironmental: () => {
          envCalled = true;
          return makeEnvironmentalResult();
        },
      }
    );

    assert.equal(rejected.coordinatesValid, false);
    assert.equal(heritageCalled, false);
    assert.equal(envCalled, false);
    assert.equal(rejected.heritageSource, null);
    assert.ok(rejected.coordinateError?.includes('Null Island'));

    const valid = await runWizardOverlayScreening(
      'erf-2415',
      [18.4654, -33.9806],
      undefined,
      {
        fetchHeritage: async () => makeHeritageResult({ dataSource: 'cct-odp-split3-live' }),
        evaluateEnvironmental: () => makeEnvironmentalResult(),
      }
    );

    assert.equal(valid.coordinatesValid, true);
    assert.equal(valid.heritageSource, 'cct-odp-split3-live');
    assert.equal(valid.environmentalSource, 'coct-environmental-hazards-promulgated');
    // Unmapped parcel must emit explicit safe-harbor warnings and never claim heritage-clear or flood-clear
    assert.equal(valid.safeHarborNotices.length, 2);
    assert.ok(valid.safeHarborNotices[0].includes('does not imply heritage-clear'));
    assert.ok(valid.safeHarborNotices[1].includes('does not replace an on-site professional civil engineering'));
  });

  it('caps feasibility score at <= 25 and surfaces NHRA Section 27 / NEM:ICMA notices when fatal blockers trigger', () => {
    const heritageFatal = makeHeritageResult({
      verdict: 'INSIDE_MAPPED_HPOZ',
      status: 'inside',
      zoneName: 'Bo-Kaap Heritage Protection Overlay Zone',
      grade: 'Grade 1',
      permitRequired: true,
    });

    const coastalFatal = makeEnvironmentalResult({
      verdict: 'HAZARD_INTERSECTS',
      hazardIntersects: true,
      allHazards: [
        {
          hazardId: 'coct-coastal-25yr',
          hazardType: 'coastal_setback_25yr',
          category: 'COASTAL_SETBACK',
          recurrenceIntervalYears: 25,
          watercourseOrReach: 'Atlantic Seaboard',
          distanceMeters: 0,
          developmentRestricted: true,
          citation: {
            statute: 'City of Cape Town Coastal Management By-Law 2020',
            section: 'Section 5',
            authority: 'COCT',
          },
        },
      ],
    });

    const evaluation = evaluateWizardPermitWise(
      makeBaseState({
        // Compliant envelope so only the fatal blocker drives the score cap
        proposedHeightMeters: 9.0,
        proposedFar: 0.8,
        proposedCoveragePercent: 45,
        streetSetbackMeters: 4.0,
        commonBoundarySetbackMeters: 3.5,
        expectedUnits: 1,
        proposedParkingBays: 2,
        heritageScreening: heritageFatal,
        environmentalScreening: coastalFatal,
      })
    );

    assert.equal(evaluation.fatalBlockerActive, true);
    assert.equal(evaluation.blockerAssessment.scoreCap, 25);
    assert.ok(evaluation.effectiveFeasibilityScore <= 25);
    assert.equal(evaluation.blockerAssessment.verdict, 'AUTHORITATIVE_FATAL_BLOCKER');
    assert.ok(
      evaluation.blockerAssessment.statutoryNotices.some((n) => n.includes('NHRA §27'))
    );
    assert.ok(
      evaluation.blockerAssessment.statutoryNotices.some((n) => n.includes('NEM:ICMA'))
    );
  });

  it('scrubs PII via geminiService.scrubParcelData before LLM prompt creation and includes pathways, deltas, and blockers', () => {
    const state = makeBaseState({
      owner: 'Jane Secret Owner',
      ownerName: 'Jane Secret Owner',
      idNumber: '8501015009087',
      applicationPathways: ['rezoning', 'subdivision', 'restrictive_title'],
      heritageScreening: makeHeritageResult({
        verdict: 'INSIDE_MAPPED_HPOZ',
        grade: 'Grade 2',
      }),
      environmentalScreening: makeEnvironmentalResult(),
    });
    const evaluation = evaluateWizardPermitWise(state);

    const prompt = buildScrubbedMotivationPrompt(state, evaluation);
    assert.equal(prompt.includes('Jane Secret Owner'), false);
    assert.equal(prompt.includes('8501015009087'), false);
    assert.ok(prompt.includes('Subdivision (MPBL Section 42(d))'));
    assert.ok(prompt.includes('Removal / Amendment of Restrictive Title Conditions (MPBL Section 42(g))'));
    assert.ok(prompt.includes('Floor Space Ratio (FAR)'));
    assert.ok(prompt.includes('NHRA §27'));

    const fallback = buildDeterministicMotivationDraft(state, evaluation);
    assert.ok(fallback.includes('MPBL Section 42(d)'));
    assert.ok(fallback.includes('NHRA §27'));
    assert.ok(fallback.includes('Planning Profession Act 36 of 2002'));
  });

  it('generates a structured LUM01 Pre-Application & Section 99 Motivation Pack PDF with verified provenance', async () => {
    const state = makeBaseState({
      applicationPathways: ['rezoning', 'permanent_departure', 'subdivision'],
      heritageScreening: makeHeritageResult({ dataSource: 'cct-odp-split3-live' }),
      environmentalScreening: makeEnvironmentalResult(),
    });
    const evaluation = evaluateWizardPermitWise(state);
    const drawnTexts: string[] = [];

    const options = buildLum01PdfOptions({
      state,
      evaluation,
      provenance: {
        parcelSource: 'live-cadastre',
        heritageSource: 'cct-odp-split3-live',
        environmentalSource: 'coct-environmental-hazards-promulgated',
        datasetId: 'DATA-022',
        retrievedAt: '2026-12-28T10:00:00.000Z',
      },
      projectId: 'proj-claremont',
      dossierId: 'dos-001',
      version: 2,
    });

    const pdfBytes = await buildStatutorySummaryPdf({
      ...options,
      onLayoutAudit: (records) => {
        for (const r of records) drawnTexts.push(r.text);
      },
    });

    assert.ok(pdfBytes instanceof Uint8Array);
    assert.ok(pdfBytes.byteLength > 2000);
    assert.equal(new TextDecoder().decode(pdfBytes.slice(0, 5)), '%PDF-');

    const joined = drawnTexts.join('\n');
    assert.ok(joined.includes('LUM01 PRE-APPLICATION'));
    assert.ok(joined.includes('SELECTED MPBL SECTION 42 APPLICATION PATHWAYS'));
    assert.ok(joined.includes('6-DIMENSION DMS 2015 DEPARTURE SCHEDULE'));
    assert.ok(joined.includes('STATUTORY HARD BLOCKER & OVERLAY FINDINGS'));
    assert.ok(joined.includes('LUM01 PRE-APPLICATION DOCUMENT CHECKLIST'));
    assert.ok(joined.includes('SPLUMA ACT 16 OF 2013 SECTION 7 ALIGNMENT MATRIX'));
    assert.ok(joined.includes('cct-odp-split3-live'));
    assert.ok(joined.includes('coct-environmental-hazards-promulgated'));
    assert.ok(joined.includes('Planning Profession Act 36 of 2002'));
    assert.ok(WIZARD_STATUTORY_SAFE_HARBOR_DISCLAIMER.includes('Section 41'));
  });

  it('enforces RezoningWizard.tsx static wiring invariants', () => {
    const wizardSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/pages/planning/RezoningWizard.tsx'),
      'utf8'
    );
    const engineSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/pages/planning/rezoningWizardEngine.ts'),
      'utf8'
    );

    // No hardcoded 6-zone dropdown options
    assert.equal(wizardSrc.includes('<option value="SR1">Single Residential 1 (SR1)</option>'), false);
    assert.equal(wizardSrc.includes('<option value="GR4">General Residential 4 (GR4)</option>'), false);

    // No hardcoded heritageSource: null inside persistWizardState payload
    assert.equal(wizardSrc.includes('heritageSource: null,\n        datasetId:'), false);

    // All 6 envelope inputs rendered in Step 2
    assert.ok(wizardSrc.includes('id="proposed-height-input"'));
    assert.ok(wizardSrc.includes('id="proposed-far-input"'));
    assert.ok(wizardSrc.includes('id="proposed-coverage-input"'));
    assert.ok(wizardSrc.includes('id="proposed-street-setback-input"'));
    assert.ok(wizardSrc.includes('id="proposed-setback-input"'));
    assert.ok(wizardSrc.includes('id="proposed-parking-input"'));

    // PermitWise engines, overlay screeners, PII scrubber, and dynamic pdf-lib import wired
    assert.ok(engineSrc.includes('DMS_2015_RULES_MATRIX'));
    assert.ok(engineSrc.includes('ConsentPrerequisiteService'));
    assert.ok(engineSrc.includes('DepartureDeltaService'));
    assert.ok(engineSrc.includes('StatutoryHardBlockerService'));
    assert.ok(engineSrc.includes('fetchLiveHeritageScreening'));
    assert.ok(engineSrc.includes('EnvironmentalHazardService.evaluateCoordinate'));
    assert.ok(engineSrc.includes('geminiService.scrubParcelData'));
    assert.ok(wizardSrc.includes("await import('@/services/dossierPdfService')"));
  });
});
