/**
 * ============================================================
 * FILE: scripts/pbi038.consent_prerequisite.test.ts
 * PURPOSE:
 *   Test suite for PBI-038 / FEAT-PERM-001: Automated Consent Use
 *   & Rezoning Prerequisite Engine with dual citations, scale condition
 *   branching, fail-closed coverage, and authenticated route gating.
 *
 * RESPONSIBILITIES:
 *   - Execute 10 comprehensive TDD scenarios defined in SPEC-2026-10-31-PBI-038
 *   - Validate Section 42(i) Consent Use vs Section 42(a) Rezoning discrimination
 *   - Validate scale condition evaluation and branching ambiguity
 *   - Validate fail-closed rejection for unsupported zones and unknown intents
 *   - Verify route feature-flag, authentication, input validation, and correlationId
 *   - Enforce matrix drift guards and governance marker leak prevention
 *
 * ARCHITECTURE ROLE:
 *   Runtime regression suite executed by package.json test:quality.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - src/services/permitwise/ConsentPrerequisiteService
 *   - src/services/permitwise/DmsScheduleRepository
 *   - src/services/permitwise/consentPrerequisiteChecklist
 *   - src/services/permitwise/dms2015RulesMatrix
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  ConsentPrerequisiteService,
  handleConsentPrerequisiteRequest,
  filterPrerequisiteForGuestView,
  extractScaleFromQuery,
  type ConsentPrerequisiteResult,
} from '../src/services/permitwise/ConsentPrerequisiteService';
import {
  InMemoryDmsScheduleRepository,
} from '../src/services/permitwise/DmsScheduleRepository';
import {
  DMS_2015_RULES_MATRIX,
  DMS_SCHEDULE_VERSION,
} from '../src/services/permitwise/dms2015RulesMatrix';

const VALID_SG26 = 'C01600070000102900000';

describe('PBI-038: Automated Consent Use & Rezoning Prerequisite Engine', () => {
  const service = new ConsentPrerequisiteService();

  // -------------------------------------------------------------------------
  // Test Case 1: Standard Consent Use with Satisfied Scale
  // -------------------------------------------------------------------------
  test('Case 1: Standard Consent Use with Satisfied Scale (SR1 + Guest house + 6 rooms)', () => {
    const result = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      canonicalUse: 'Guest house',
      scale: { guest_rooms: 6 },
    });

    assert.strictEqual(result.status, 'CLASSIFIED');
    assert.strictEqual(result.primaryVerdict, 'CONSENT_REQUIRED');
    assert.strictEqual(result.conditionAssessment, 'SATISFIED');
    assert.strictEqual(result.pathways.length, 1);

    const pathway = result.pathways[0];
    assert.strictEqual(
      pathway.applicationType?.citation,
      'Section 42(i) Consent Use Application'
    );
    assert.strictEqual(
      pathway.schemeReference.sourceRef,
      'CoCT MPBL Schedule 3 (DMS) Item 21(c)'
    );
    assert.ok(result.checklist !== undefined, 'Checklist must be populated');
    assert.ok(
      result.checklist.some((item) => item.id === 'CHK-CONS-01'),
      'Checklist must contain CHK-CONS-01 (Formal LUM01 form)'
    );
    assert.strictEqual(result.checklistProvenance?.status, 'CURATED_UNVERIFIED');
    assert.ok(
      result.checklistProvenance?.advisoryNotice.includes('MPBL Section 70'),
      'Checklist provenance advisoryNotice must cite MPBL Section 70 for pre-application consultation'
    );
    assert.ok(
      !result.checklistProvenance?.advisoryNotice.includes('MPBL s39'),
      'Checklist provenance advisoryNotice must not cite MPBL s39'
    );
    const titleDeedItem = result.checklist.find((item) => item.id === 'CHK-CONS-04');
    assert.ok(titleDeedItem, 'Checklist must contain CHK-CONS-04 (Title Deed & Conveyancer Certificate)');
    assert.ok(
      titleDeedItem.citation?.sourceRef.includes('Sections 42(g)-(h), 47-48, and 71(1)(d)-(e)'),
      'CHK-CONS-04 must cite MPBL Sections 42(g)-(h), 47-48, and 71(1)(d)-(e)'
    );
    assert.ok(
      !titleDeedItem.citation?.sourceRef.includes('s38'),
      'CHK-CONS-04 must not cite MPBL s38'
    );
  });

  // -------------------------------------------------------------------------
  // Test Case 2: Additional Statutory Use Right (Secondary Dwelling)
  // -------------------------------------------------------------------------
  test('Case 2: Additional Statutory Use Right (SR1 + Second dwelling)', () => {
    const result = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      canonicalUse: 'Second dwelling',
    });

    assert.strictEqual(result.status, 'CLASSIFIED');
    assert.strictEqual(result.primaryVerdict, 'ADDITIONAL_USE');
    assert.strictEqual(result.pathways.length, 1);

    const pathway = result.pathways[0];
    assert.strictEqual(pathway.verdict, 'ADDITIONAL_USE');
    assert.ok(
      pathway.schemeReference.citation.includes('Item 21(b)'),
      'Scheme reference must cite Item 21(b)'
    );
    assert.strictEqual(
      pathway.applicationType,
      undefined,
      'Additional uses do not require a formal MPBL land use application'
    );
    assert.ok(
      pathway.conditions && pathway.conditions.length > 0,
      'Additional uses must carry compliance conditions'
    );
  });

  // -------------------------------------------------------------------------
  // Test Case 3: Primary Permitted Right (As-of-Right)
  // -------------------------------------------------------------------------
  test('Case 3: Primary Permitted Right (SR1 + Dwelling house)', () => {
    const result = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      canonicalUse: 'Dwelling house',
    });

    assert.strictEqual(result.status, 'CLASSIFIED');
    assert.strictEqual(result.primaryVerdict, 'PRIMARY_RIGHT');
    assert.strictEqual(result.pathways.length, 1);

    const pathway = result.pathways[0];
    assert.strictEqual(pathway.verdict, 'PRIMARY_RIGHT');
    assert.ok(
      pathway.schemeReference.citation.includes('Item 21(a)'),
      'Scheme reference must cite Item 21(a)'
    );
    assert.strictEqual(pathway.applicationType, undefined);
    assert.strictEqual(result.checklist, undefined, 'As-of-right uses require no checklist');
  });

  // -------------------------------------------------------------------------
  // Test Case 4: Genuine Rezoning Requirement (Negative Classification)
  // -------------------------------------------------------------------------
  test('Case 4: Genuine Rezoning Requirement (SR1 + Warehouse)', () => {
    const result = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      canonicalUse: 'Warehouse',
    });

    assert.strictEqual(result.status, 'CLASSIFIED');
    assert.strictEqual(result.primaryVerdict, 'REZONING_REQUIRED');
    assert.strictEqual(result.pathways.length, 1);

    const pathway = result.pathways[0];
    assert.strictEqual(pathway.verdict, 'REZONING_REQUIRED');
    assert.strictEqual(
      pathway.applicationType?.citation,
      'Section 42(a) Rezoning Application'
    );
    assert.ok(result.checklist !== undefined, 'Rezoning requires submission checklist');
    assert.ok(
      result.checklist.some((item) => item.id === 'CHK-REZ-01'),
      'Checklist must contain CHK-REZ-01 (Rezoning LUM01 form)'
    );
  });

  // -------------------------------------------------------------------------
  // Test Case 5: Scale Ambiguity (Missing Parameters for Scaled Use)
  // -------------------------------------------------------------------------
  test('Case 5: Scale Ambiguity (SR1 + Guest house without scale parameters)', () => {
    const result = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      canonicalUse: 'Guest house',
      scale: undefined,
    });

    assert.strictEqual(result.status, 'AMBIGUOUS');
    assert.strictEqual(result.primaryVerdict, 'AMBIGUOUS');
    assert.strictEqual(
      result.ambiguity?.reason,
      'CONDITION_ASSESSMENT_REQUIRED'
    );
    assert.strictEqual(
      result.checklist,
      undefined,
      'Must not emit checklist when scale assessment is ambiguous'
    );
    assert.ok(result.statutoryNotice.length > 0, 'Statutory notice must be populated');
    assert.ok(
      result.ambiguity?.conditionalBreakdown &&
        result.ambiguity.conditionalBreakdown.length >= 2,
      'Must provide explicit conditional breakdown for scale brackets'
    );
  });

  // -------------------------------------------------------------------------
  // Test Case 6: Scale Ceiling Exceeded Triggering Departure Pathway
  // -------------------------------------------------------------------------
  test('Case 6: Scale Ceiling Exceeded (SR1 + Guest house + 8 rooms)', () => {
    const result = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      canonicalUse: 'Guest house',
      scale: { guest_rooms: 8 },
    });

    assert.strictEqual(result.status, 'CLASSIFIED');
    assert.strictEqual(
      result.primaryVerdict,
      'CONSENT_REQUIRED',
      'Most onerous verdict wins: CONSENT_REQUIRED (400) > DEPARTURE_REQUIRED (300)'
    );
    assert.strictEqual(result.conditionAssessment, 'EXCEEDED');
    assert.strictEqual(result.pathways.length, 2, 'Must emit dual pathways on scale ceiling exceedance');

    const [p1, p2] = result.pathways;
    assert.strictEqual(p1.verdict, 'CONSENT_REQUIRED');
    assert.strictEqual(p1.basis, 'USE_CLASSIFICATION');

    assert.strictEqual(p2.verdict, 'DEPARTURE_REQUIRED');
    assert.strictEqual(p2.basis, 'USE_SCALE_CEILING');
    assert.ok(
      p2.notes?.includes('PBI-027'),
      'Departure pathway note must explicitly state numeric variance calculations are deferred to PBI-027'
    );

    // Verify response contains no numeric departure delta fields
    const serialized = JSON.stringify(result);
    assert.ok(!serialized.includes('variancePct'), 'Must not contain variancePct');
    assert.ok(!serialized.includes('exceededByMeters'), 'Must not contain exceededByMeters');
  });

  // -------------------------------------------------------------------------
  // Test Case 7: Fail-Closed Coverage on Unsupported Zone
  // -------------------------------------------------------------------------
  test('Case 7: Fail-Closed Coverage on Unsupported Zone (TR1 / XX9 + Dwelling house)', () => {
    for (const unsupportedZone of ['TR1', 'XX9']) {
      const result = service.evaluatePrerequisites({
        sg26: VALID_SG26,
        zoningCode: unsupportedZone,
        canonicalUse: 'Dwelling house',
      });

      assert.strictEqual(result.status, 'INSUFFICIENT_EVIDENCE');
      assert.strictEqual(result.primaryVerdict, 'INSUFFICIENT_EVIDENCE');
      assert.strictEqual(result.coverage.zoneCovered, false);
      assert.strictEqual(result.pathways.length, 0);
      assert.ok(
        !JSON.stringify(result).includes('Section 42(a)'),
        'Must never fall through to default rezoning for an unsupported zone'
      );
      assert.ok(
        !JSON.stringify(result).includes('REZONING_REQUIRED'),
        'Must never report REZONING_REQUIRED for an unsupported zone'
      );
    }
  });

  // -------------------------------------------------------------------------
  // Test Case 8: Fail-Closed Coverage on Unknown Use Intent
  // -------------------------------------------------------------------------
  test('Case 8: Fail-Closed Coverage on Unknown Use Intent (SR1 + "helipad and supersonic runway")', () => {
    const result = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      intentQuery: 'helipad and supersonic runway',
    });

    assert.strictEqual(result.status, 'INSUFFICIENT_EVIDENCE');
    assert.strictEqual(result.concept.matchedVia, 'NONE');
    assert.strictEqual(result.ambiguity?.reason, 'UNKNOWN_INTENT');
    assert.strictEqual(result.primaryVerdict, 'INSUFFICIENT_EVIDENCE');
    assert.strictEqual(result.pathways.length, 0);
    assert.ok(
      !JSON.stringify(result).includes('Section 42(a)'),
      'Must never classify unknown use intent as Rezoning'
    );
    assert.ok(
      !JSON.stringify(result).includes('REZONING_REQUIRED'),
      'Must never report REZONING_REQUIRED for unknown use intent'
    );
  });

  // -------------------------------------------------------------------------
  // Test Case 9: Route Gating, Authentication & Parameter Validation
  // -------------------------------------------------------------------------
  test('Case 9: Route Gating, Authentication & Parameter Validation', async (t) => {
    const originalFlag = process.env.PERMITWISE_PREREQUISITE_ENGINE_ENABLED;

    // Helper for mock Express req/res
    function createMockRes() {
      let statusCode = 200;
      let responseBody: any = null;
      return {
        res: {
          status(code: number) {
            statusCode = code;
            return this;
          },
          json(body: any) {
            responseBody = body;
            return this;
          },
        },
        getStatusCode: () => statusCode,
        getBody: () => responseBody,
      };
    }

    try {
      // 9.1: FLAG_OFF -> 503 FEATURE_DISABLED
      await t.test('9.1: FLAG_OFF yields 503 FEATURE_DISABLED', async () => {
        process.env.PERMITWISE_PREREQUISITE_ENGINE_ENABLED = 'false';
        const { res, getStatusCode, getBody } = createMockRes();
        await handleConsentPrerequisiteRequest(
          {
            params: { sg26: VALID_SG26 },
            headers: { authorization: 'Bearer valid-token' },
            body: { canonicalUse: 'Guest house' },
          },
          res
        );
        assert.strictEqual(getStatusCode(), 503);
        assert.strictEqual(getBody().code, 'FEATURE_DISABLED');
      });

      // Enable flag for remaining sub-tests
      process.env.PERMITWISE_PREREQUISITE_ENGINE_ENABLED = 'true';

      // 9.2: NO_AUTH -> 200 GUEST_PREVIEW (tiered redacted response)
      await t.test('9.2: NO_AUTH yields 200 GUEST_PREVIEW without MPBL procedural checklist instructions', async () => {
        const { res, getStatusCode, getBody } = createMockRes();
        await handleConsentPrerequisiteRequest(
          {
            params: { sg26: VALID_SG26 },
            headers: {},
            body: { canonicalUse: 'Guest house', zoning: 'SR1', scale: { guest_rooms: 6 } },
          },
          res
        );
        assert.strictEqual(getStatusCode(), 200);
        const body = getBody() as ConsentPrerequisiteResult;
        assert.strictEqual(body.accessTier, 'GUEST_PREVIEW');
        assert.strictEqual(body.primaryVerdict, 'CONSENT_REQUIRED');
        assert.strictEqual(body.concept.resolvedStatutoryUse, 'Guest house');
        assert.strictEqual(body.conditionAssessment, 'SATISFIED');
        assert.ok(
          body.headlineCitation && body.headlineCitation.includes('Section 42(i)'),
          'Guest preview must include headline statutory citation'
        );
        assert.ok(
          (body.lockedChecklistCount ?? 0) > 0,
          'Guest preview must expose lockedChecklistCount'
        );
        assert.strictEqual(body.requiresAuthForChecklist, true);
        assert.strictEqual(
          body.checklist,
          undefined,
          'Guest preview must NOT expose full MPBL procedural checklist instructions'
        );
        assert.strictEqual(
          body.checklistProvenance,
          undefined,
          'Guest preview must NOT expose checklistProvenance'
        );
        for (const pathway of body.pathways) {
          assert.strictEqual(pathway.notes, undefined, 'Guest preview must strip pathway notes');
          assert.strictEqual(pathway.conditions, undefined, 'Guest preview must strip pathway conditions');
        }
      });

      // 9.2b: INVALID_TOKEN -> 401 UNAUTHENTICATED
      await t.test('9.2b: INVALID_TOKEN yields 401 UNAUTHENTICATED', async () => {
        const { res, getStatusCode, getBody } = createMockRes();
        await handleConsentPrerequisiteRequest(
          {
            params: { sg26: VALID_SG26 },
            headers: { authorization: 'Bearer invalid-token' },
            body: { canonicalUse: 'Guest house', zoning: 'SR1' },
          },
          res,
          {
            verifyToken: async () => {
              throw new Error('Invalid token');
            },
          }
        );
        assert.strictEqual(getStatusCode(), 401);
        assert.strictEqual(getBody().code, 'UNAUTHENTICATED');
      });

      // 9.3: INVALID_SG26 -> 400 INVALID_SG26_CODE
      await t.test('9.3: INVALID_SG26 yields 400 INVALID_SG26_CODE', async () => {
        const { res, getStatusCode, getBody } = createMockRes();
        await handleConsentPrerequisiteRequest(
          {
            params: { sg26: 'INVALID_SHORT' },
            headers: { authorization: 'Bearer valid-token' },
            body: { canonicalUse: 'Guest house' },
          },
          res,
          { verifyToken: async () => ({ uid: 'user_123' }) }
        );
        assert.strictEqual(getStatusCode(), 400);
        assert.strictEqual(getBody().code, 'INVALID_SG26_CODE');
      });

      // 9.4: MISSING_CONCEPT -> 400 MISSING_CONCEPT
      await t.test('9.4: MISSING_CONCEPT yields 400 MISSING_CONCEPT', async () => {
        const { res, getStatusCode, getBody } = createMockRes();
        await handleConsentPrerequisiteRequest(
          {
            params: { sg26: VALID_SG26 },
            headers: { authorization: 'Bearer valid-token' },
            body: {},
          },
          res,
          { verifyToken: async () => ({ uid: 'user_123' }) }
        );
        assert.strictEqual(getStatusCode(), 400);
        assert.strictEqual(getBody().code, 'MISSING_CONCEPT');
      });

      // 9.5: INVALID_SCALE -> 400 INVALID_SCALE
      await t.test('9.5: INVALID_SCALE yields 400 INVALID_SCALE', async () => {
        const { res, getStatusCode, getBody } = createMockRes();
        await handleConsentPrerequisiteRequest(
          {
            params: { sg26: VALID_SG26 },
            headers: { authorization: 'Bearer valid-token' },
            body: { canonicalUse: 'Guest house', scale: { guest_rooms: -3 } },
          },
          res,
          { verifyToken: async () => ({ uid: 'user_123' }) }
        );
        assert.strictEqual(getStatusCode(), 400);
        assert.strictEqual(getBody().code, 'INVALID_SCALE');
      });

      // 9.6: CORRELATION_ID -> preserved and echoed from x-trace-id
      await t.test('9.6: CORRELATION_ID echoed from x-trace-id header', async () => {
        const { res, getStatusCode, getBody } = createMockRes();
        await handleConsentPrerequisiteRequest(
          {
            params: { sg26: VALID_SG26 },
            headers: {
              authorization: 'Bearer valid-token',
              'x-trace-id': 'test-trace-99',
            },
            body: { canonicalUse: 'Guest house', zoning: 'SR1', scale: { guest_rooms: 6 } },
          },
          res,
          { verifyToken: async () => ({ uid: 'user_123' }) }
        );
        assert.strictEqual(getStatusCode(), 200);
        assert.strictEqual(getBody().correlationId, 'test-trace-99');
      });
    } finally {
      process.env.PERMITWISE_PREREQUISITE_ENGINE_ENABLED = originalFlag;
    }
  });

  // -------------------------------------------------------------------------
  // Test Case 10: Matrix Drift Guard & Governance Cleanliness
  // -------------------------------------------------------------------------
  test('Case 10: Matrix Drift Guard & Governance Cleanliness', () => {
    const repo = new InMemoryDmsScheduleRepository();
    const pattern = /^CoCT MPBL Item \d+\([a-c]\)/;

    // 10.1: Drift Guard on all 22 zones (12 baseline + 10 hospitality sub-zones: LB1, LB2, GR3, GR5, GR6, GB2, GB3, GB5, GB6, MU3)
    assert.strictEqual(repo.zoneCodes.length, 22, 'Must have exactly 22 covered zones');
    for (const code of repo.zoneCodes) {
      const rules = repo.getZone(code);
      assert.ok(rules, `Zone rules must exist for ${code}`);
      for (const tier of ['primaryUses', 'additionalUses', 'consentUses'] as const) {
        for (const use of rules[tier]) {
          assert.ok(
            use.sectionReference && pattern.test(use.sectionReference),
            `Zone ${code} ${tier} "${use.useName}" sectionReference "${use.sectionReference}" must match CoCT MPBL Item \\d+\\([a-c]\\)`
          );
        }
      }
    }

    // 10.2: Normalizer mapping R1 <-> SR1 and R2 <-> SR2
    const r1 = repo.getZone('R1');
    const sr1 = repo.getZone('SR1');
    assert.ok(r1, 'R1 must resolve');
    assert.strictEqual(r1?.code, 'SR1', 'R1 must normalize to SR1');
    assert.strictEqual(r1, sr1, 'R1 and SR1 must return identical rules object');

    const r2 = repo.getZone('R2');
    const sr2 = repo.getZone('SR2');
    assert.ok(r2, 'R2 must resolve');
    assert.strictEqual(r2?.code, 'SR2', 'R2 must normalize to SR2');
    assert.strictEqual(r2, sr2, 'R2 and SR2 must return identical rules object');

    // 10.3: Zero governance leakage in response serialization
    const evalResponse: ConsentPrerequisiteResult = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      canonicalUse: 'Guest house',
      scale: { guest_rooms: 6 },
    });

    const serialized = JSON.stringify(evalResponse);
    assert.ok(!serialized.includes('§'), 'Serialized response must contain no § governance marker');
    assert.ok(!serialized.includes('AGENTS.md'), 'Serialized response must contain no AGENTS.md reference');
    assert.ok(!serialized.includes('surface-950'), 'Serialized response must contain no surface-950 styling token');
  });

  // -------------------------------------------------------------------------
  // Test Case 11: Additional Use Exceeding Scale Ceiling (Second dwelling > 120m²)
  // -------------------------------------------------------------------------
  test('Case 11: Additional Use Exceeding Scale Ceiling (SR1 + Second dwelling + 150m²)', () => {
    const result = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      canonicalUse: 'Second dwelling',
      scale: { floor_area_sqm: 150 },
    });

    assert.strictEqual(result.status, 'CLASSIFIED');
    assert.strictEqual(
      result.primaryVerdict,
      'DEPARTURE_REQUIRED',
      'Exceeding additional use scale ceiling requires MPBL s42(b) regulation departure'
    );
    assert.strictEqual(result.conditionAssessment, 'EXCEEDED');
    assert.strictEqual(result.pathways.length, 2, 'Must yield both additional use and departure pathways');

    const [additionalPathway, departurePathway] = result.pathways;
    assert.strictEqual(additionalPathway.verdict, 'ADDITIONAL_USE');
    assert.strictEqual(departurePathway.verdict, 'DEPARTURE_REQUIRED');
    assert.strictEqual(departurePathway.basis, 'USE_SCALE_CEILING');
    assert.strictEqual(
      departurePathway.applicationType?.citation,
      'Section 42(b) Permanent Departure Application'
    );
    assert.ok(
      departurePathway.notes?.includes('exceeds statutory maximum of 120'),
      'Notes must detail the ceiling exceedance'
    );

    assert.ok(result.checklist !== undefined, 'Departure requires submission checklist');
    assert.ok(
      result.checklist.some((item) => item.id === 'CHK-DEP-01'),
      'Checklist must contain CHK-DEP-01 (Departure Application LUM01)'
    );
  });

  // -------------------------------------------------------------------------
  // Test Case 12: Additional Use Satisfying Scale Ceiling (Second dwelling <= 120m²)
  // -------------------------------------------------------------------------
  test('Case 12: Additional Use Satisfying Scale Ceiling (SR1 + Second dwelling + 90m²)', () => {
    const result = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      canonicalUse: 'Second dwelling',
      scale: { floor_area_sqm: 90 },
    });

    assert.strictEqual(result.status, 'CLASSIFIED');
    assert.strictEqual(result.primaryVerdict, 'ADDITIONAL_USE');
    assert.strictEqual(result.conditionAssessment, 'SATISFIED');
    assert.strictEqual(result.pathways.length, 1);
    assert.strictEqual(result.pathways[0].verdict, 'ADDITIONAL_USE');
    assert.strictEqual(result.checklist, undefined, 'Compliant additional use requires no application checklist');
  });

  // -------------------------------------------------------------------------
  // Test Case 13: B&B Exceeding Scale Ceiling (Bed & Breakfast > 3 rooms)
  // -------------------------------------------------------------------------
  test('Case 13: Bed & Breakfast Exceeding Scale Ceiling (SR1 + B&B + 5 rooms)', () => {
    const result = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      canonicalUse: 'Bed and breakfast establishment',
      scale: { guest_rooms: 5 },
    });

    assert.strictEqual(result.status, 'CLASSIFIED');
    assert.strictEqual(result.primaryVerdict, 'DEPARTURE_REQUIRED');
    assert.strictEqual(result.conditionAssessment, 'EXCEEDED');
    assert.strictEqual(result.pathways.length, 2);
    assert.strictEqual(result.pathways[1].verdict, 'DEPARTURE_REQUIRED');
    assert.ok(result.checklist !== undefined);
  });

  // -------------------------------------------------------------------------
  // Test Case 14: Natural Language Scale Extraction in Search Intent
  // -------------------------------------------------------------------------
  test('Case 14: Natural Language Scale Extraction in Search Intent', () => {
    // 14.1: Utility regex extraction
    const scaleRooms = extractScaleFromQuery('guest house with 6 guest rooms');
    assert.deepStrictEqual(scaleRooms, { guest_rooms: 6 });

    const scaleSqm = extractScaleFromQuery('build a second dwelling 150m2');
    assert.deepStrictEqual(scaleSqm, { floor_area_sqm: 150 });

    const scaleKids = extractScaleFromQuery('home child care for 8 children');
    assert.deepStrictEqual(scaleKids, { children: 8 });

    // 14.2: Integrated Service evaluation with natural language intent query
    const resSatisfied = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      intentQuery: 'guest house 6 rooms',
    });
    assert.strictEqual(resSatisfied.primaryVerdict, 'CONSENT_REQUIRED');
    assert.strictEqual(resSatisfied.conditionAssessment, 'SATISFIED');

    const resExceeded = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      intentQuery: 'guest house 8 rooms',
    });
    assert.strictEqual(resExceeded.primaryVerdict, 'CONSENT_REQUIRED');
    assert.strictEqual(resExceeded.conditionAssessment, 'EXCEEDED');
    assert.strictEqual(resExceeded.pathways.length, 2);

    const resDwellingExceeded = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      intentQuery: 'second dwelling 150 sqm',
    });
    assert.strictEqual(resDwellingExceeded.primaryVerdict, 'DEPARTURE_REQUIRED');
    assert.strictEqual(resDwellingExceeded.conditionAssessment, 'EXCEEDED');
  });

  // -------------------------------------------------------------------------
  // Test Case 15: Multi-Metric Scale Assessment
  // -------------------------------------------------------------------------
  test('Case 15: Multi-Metric Scale Assessment ({ guest_rooms: 8, floor_area_sqm: 150 })', () => {
    const result = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      canonicalUse: 'Guest house',
      scale: { guest_rooms: 8, floor_area_sqm: 150 },
    });

    assert.strictEqual(result.status, 'CLASSIFIED');
    assert.strictEqual(result.primaryVerdict, 'CONSENT_REQUIRED');
    assert.strictEqual(result.conditionAssessment, 'EXCEEDED');
    assert.strictEqual(result.pathways.length, 2);
    const departurePathway = result.pathways.find((p) => p.verdict === 'DEPARTURE_REQUIRED');
    assert.ok(departurePathway, 'Must include departure pathway');
  });

  // -------------------------------------------------------------------------
  // Test Case 16: Feature Flag Short-Circuit on Unauthenticated Requests
  // -------------------------------------------------------------------------
  test('Case 16: Feature Flag Short-Circuit returns 503 before Auth check', async () => {
    const originalFlag = process.env.PERMITWISE_PREREQUISITE_ENGINE_ENABLED;
    try {
      process.env.PERMITWISE_PREREQUISITE_ENGINE_ENABLED = 'false';

      let statusCode = 200;
      let body: any = null;
      const res = {
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(payload: any) {
          body = payload;
          return this;
        },
      };

      // No authorization header present
      await handleConsentPrerequisiteRequest(
        {
          params: { sg26: VALID_SG26 },
          headers: {},
          body: { canonicalUse: 'Guest house' },
        },
        res
      );

      assert.strictEqual(statusCode, 503, 'Must return 503 rather than 401 when flag is disabled');
      assert.strictEqual(body.code, 'FEATURE_DISABLED');
    } finally {
      process.env.PERMITWISE_PREREQUISITE_ENGINE_ENABLED = originalFlag;
    }
  });

  // -------------------------------------------------------------------------
  // Test Case 17: Tiered Guest Preview Redaction vs Authenticated Full Parity
  // -------------------------------------------------------------------------
  test('Case 17: filterPrerequisiteForGuestView redacts checklist while preserving verdict, scale status, and headline citation', () => {
    const fullConsent = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      intentQuery: 'creche 15 children',
    });

    assert.strictEqual(fullConsent.primaryVerdict, 'CONSENT_REQUIRED');
    assert.ok(fullConsent.checklist && fullConsent.checklist.length > 0);

    const guestPreview = filterPrerequisiteForGuestView(fullConsent);
    assert.strictEqual(guestPreview.accessTier, 'GUEST_PREVIEW');
    assert.strictEqual(guestPreview.primaryVerdict, 'CONSENT_REQUIRED');
    assert.strictEqual(guestPreview.concept.resolvedStatutoryUse, 'Place of instruction');
    assert.strictEqual(guestPreview.checklist, undefined);
    assert.strictEqual(guestPreview.lockedChecklistCount, fullConsent.checklist.length);
    assert.strictEqual(guestPreview.requiresAuthForChecklist, true);
    assert.ok(guestPreview.headlineCitation?.includes('Section 42(i)'));

    const serializedGuest = JSON.stringify(guestPreview);
    assert.ok(!serializedGuest.includes('CHK-CONS-01'), 'Guest preview must not leak checklist item IDs');
    assert.ok(!serializedGuest.includes('LUM01'), 'Guest preview must not leak LUM01 procedural instructions');

    // Primary right has 0 locked checklist items
    const fullPrimary = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      canonicalUse: 'Home occupation',
    });
    const guestPrimary = filterPrerequisiteForGuestView(fullPrimary);
    assert.strictEqual(guestPrimary.primaryVerdict, 'PRIMARY_RIGHT');
    assert.strictEqual(guestPrimary.lockedChecklistCount, 0);
    assert.strictEqual(guestPrimary.requiresAuthForChecklist, false);
  });
});
