/**
 * ============================================================
 * FILE: scripts/businessZoning.prerequisitePreview.test.ts
 * PURPOSE:
 *   Unit and HTTP route-handler tests for the public Business Zoning
 *   tiered prerequisite preview endpoint
 *   (POST /api/permitwise/parcels/:sg26/prerequisite-preview) and
 *   filterPrerequisiteResultForGuestView().
 *
 * RESPONSIBILITIES:
 *   - Verify guest tiered preview redacts full checklist descriptions,
 *     guidance notes, and provenance while returning verdict, scale check,
 *     headline citations, related scale thresholds, and 2 teaser items
 *   - Verify authenticated requests return full checklist parity
 *   - Verify public preview is decoupled from disabled
 *     PERMITWISE_PREREQUISITE_ENGINE_ENABLED default
 *   - Verify natural-language creche and home child care intent resolution
 *   - Verify fail-closed validation on invalid SG26, missing concept,
 *     invalid scale, missing/unsupported zoning, and unknown intents
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for public business zoning prerequisite preview.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - src/services/permitwise/ConsentPrerequisiteService
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ConsentPrerequisiteService,
  extractScaleFromQuery,
  filterPrerequisiteResultForGuestView,
  handleConsentPrerequisitePreviewRequest,
  type TieredConsentPrerequisiteResponse,
} from '../src/services/permitwise/ConsentPrerequisiteService';

const VALID_SG26 = 'C01600070000102900000';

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

describe('Public Business Zoning Tiered Prerequisite Preview', () => {
  test('guest tiered preview omits full checklist details and returns 2 teaser items with verdict and scale context', async () => {
    const prevEngineFlag = process.env.PERMITWISE_PREREQUISITE_ENGINE_ENABLED;
    const prevPreviewFlag = process.env.PERMITWISE_PREREQUISITE_PREVIEW_ENABLED;
    process.env.PERMITWISE_PREREQUISITE_ENGINE_ENABLED = 'false';
    delete process.env.PERMITWISE_PREREQUISITE_PREVIEW_ENABLED;

    try {
      const { res, getStatusCode, getBody } = createMockRes();
      await handleConsentPrerequisitePreviewRequest(
        {
          params: { sg26: VALID_SG26 },
          headers: { 'x-trace-id': 'guest-creche-trace-1' },
          body: {
            intentQuery: 'creche for 20 children',
            zoning: 'SR1',
            scale: { children: 20 },
          },
        },
        res
      );

      assert.strictEqual(getStatusCode(), 200);
      const body = getBody() as TieredConsentPrerequisiteResponse;
      assert.strictEqual(body.accessTier, 'GUEST_PREVIEW');
      assert.strictEqual(body.isGuestPreview, true);
      assert.strictEqual(body.correlationId, 'guest-creche-trace-1');
      assert.strictEqual(body.zoning.code, 'SR1');
      assert.strictEqual(body.concept.resolvedStatutoryUse, 'Place of instruction');
      assert.strictEqual(body.primaryVerdict, 'CONSENT_REQUIRED');
      assert.strictEqual(
        body.pathways[0]?.applicationType?.citation,
        'Section 42(i) Consent Use Application'
      );

      // Full checklist & provenance must be withheld for guests
      assert.strictEqual(body.checklist, undefined);
      assert.strictEqual(body.checklistProvenance, undefined);

      // Checklist preview must include total count and max 2 teaser items without descriptions/guidanceNotes
      assert.ok(body.checklistPreview, 'checklistPreview must be present for guests');
      assert.strictEqual(body.checklistPreview.totalCount, 6);
      assert.strictEqual(body.checklistPreview.teaserItems.length, 2);
      assert.strictEqual(body.checklistPreview.lockedCount, 4);
      for (const teaser of body.checklistPreview.teaserItems) {
        assert.ok(teaser.id && teaser.label);
        assert.strictEqual('description' in teaser, false);
        assert.strictEqual('guidanceNote' in teaser, false);
      }

      // Related scale thresholds highlight Home child care 6-child cap vs Place of instruction
      assert.ok(body.relatedScaleThresholds && body.relatedScaleThresholds.length === 2);
      assert.ok(
        body.relatedScaleThresholds.some(
          (h) => h.useName === 'Home child care' && h.summary.includes('6 children')
        )
      );

      // No internal governance markers or tracker IDs leaked
      const serialized = JSON.stringify(body);
      assert.ok(!serialized.includes('§'));
      assert.ok(!serialized.includes('PBI-027'));
    } finally {
      process.env.PERMITWISE_PREREQUISITE_ENGINE_ENABLED = prevEngineFlag;
      process.env.PERMITWISE_PREREQUISITE_PREVIEW_ENABLED = prevPreviewFlag;
    }
  });

  test('authenticated caller receives full MPBL 2015 checklist parity and provenance', async () => {
    const { res, getStatusCode, getBody } = createMockRes();
    await handleConsentPrerequisitePreviewRequest(
      {
        params: { sg26: VALID_SG26 },
        headers: { authorization: 'Bearer test-valid-token' },
        body: {
          intentQuery: 'creche for 20 children',
          zoning: 'SR1',
          scale: { children: 20 },
        },
      },
      res,
      { verifyToken: async () => ({ uid: 'planner_user_1' }) }
    );

    assert.strictEqual(getStatusCode(), 200);
    const body = getBody() as TieredConsentPrerequisiteResponse;
    assert.strictEqual(body.accessTier, 'AUTHENTICATED');
    assert.strictEqual(body.isGuestPreview, false);
    assert.strictEqual(body.primaryVerdict, 'CONSENT_REQUIRED');
    assert.ok(Array.isArray(body.checklist) && body.checklist.length === 6);
    assert.ok(body.checklist[0].description.length > 0);
    assert.ok(body.checklistProvenance?.status === 'CURATED_UNVERIFIED');
  });

  test('natural-language home child care query resolves to Home child care and enforces 6-child ceiling', () => {
    const service = new ConsentPrerequisiteService();
    const withinLimit = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      intentQuery: 'home child care for 6 children',
    });
    assert.strictEqual(withinLimit.concept.resolvedStatutoryUse, 'Home child care');
    assert.strictEqual(withinLimit.primaryVerdict, 'ADDITIONAL_USE');
    assert.strictEqual(withinLimit.conditionAssessment, 'SATISFIED');

    const exceeded = service.evaluatePrerequisites({
      sg26: VALID_SG26,
      zoningCode: 'SR1',
      intentQuery: 'home child care for 8 children',
    });
    assert.strictEqual(exceeded.concept.resolvedStatutoryUse, 'Home child care');
    assert.strictEqual(exceeded.primaryVerdict, 'DEPARTURE_REQUIRED');
    assert.strictEqual(exceeded.conditionAssessment, 'EXCEEDED');

    const guestView = filterPrerequisiteResultForGuestView(exceeded);
    assert.strictEqual(guestView.checklist, undefined);
    assert.ok(guestView.checklistPreview && guestView.checklistPreview.totalCount === 3);
    assert.strictEqual(guestView.checklistPreview.teaserItems.length, 2);
    assert.ok(!JSON.stringify(guestView).includes('PBI-027'));
  });

  test('fails closed on invalid SG26, missing concept, invalid scale, missing zoning, and unknown intent', async () => {
    // 1. Invalid SG26
    {
      const { res, getStatusCode, getBody } = createMockRes();
      await handleConsentPrerequisitePreviewRequest(
        {
          params: { sg26: 'SHORT' },
          headers: {},
          body: { intentQuery: 'house shop', zoning: 'SR1' },
        },
        res
      );
      assert.strictEqual(getStatusCode(), 400);
      assert.strictEqual(getBody().code, 'INVALID_SG26_CODE');
    }

    // 2. Missing concept
    {
      const { res, getStatusCode, getBody } = createMockRes();
      await handleConsentPrerequisitePreviewRequest(
        {
          params: { sg26: VALID_SG26 },
          headers: {},
          body: { zoning: 'SR1' },
        },
        res
      );
      assert.strictEqual(getStatusCode(), 400);
      assert.strictEqual(getBody().code, 'MISSING_CONCEPT');
    }

    // 3. Invalid scale
    {
      const { res, getStatusCode, getBody } = createMockRes();
      await handleConsentPrerequisitePreviewRequest(
        {
          params: { sg26: VALID_SG26 },
          headers: {},
          body: { intentQuery: 'house shop', zoning: 'SR1', scale: { children: -5 } },
        },
        res
      );
      assert.strictEqual(getStatusCode(), 400);
      assert.strictEqual(getBody().code, 'INVALID_SCALE');
    }

    // 4. Missing zoning fails closed (never defaults to SR1)
    {
      const { res, getStatusCode, getBody } = createMockRes();
      await handleConsentPrerequisitePreviewRequest(
        {
          params: { sg26: VALID_SG26 },
          headers: {},
          body: { intentQuery: 'house shop' },
        },
        res,
        { parcelsStore: [] }
      );
      assert.strictEqual(getStatusCode(), 200);
      const body = getBody() as TieredConsentPrerequisiteResponse;
      assert.strictEqual(body.status, 'INSUFFICIENT_EVIDENCE');
      assert.strictEqual(body.primaryVerdict, 'INSUFFICIENT_EVIDENCE');
      assert.strictEqual(body.coverage.zoneCovered, false);
      assert.notStrictEqual(body.zoning.code, 'SR1');
    }

    // 5. Unknown intent fails closed (never defaults to Rezoning)
    {
      const { res, getStatusCode, getBody } = createMockRes();
      await handleConsentPrerequisitePreviewRequest(
        {
          params: { sg26: VALID_SG26 },
          headers: {},
          body: { intentQuery: 'orbital rocket launchpad', zoning: 'SR1' },
        },
        res
      );
      assert.strictEqual(getStatusCode(), 200);
      const body = getBody() as TieredConsentPrerequisiteResponse;
      assert.strictEqual(body.status, 'INSUFFICIENT_EVIDENCE');
      assert.strictEqual(body.ambiguity?.reason, 'UNKNOWN_INTENT');
      assert.strictEqual(body.primaryVerdict, 'INSUFFICIENT_EVIDENCE');
    }

    // 6. Explicit preview kill-switch returns 503
    const prevPreviewFlag = process.env.PERMITWISE_PREREQUISITE_PREVIEW_ENABLED;
    process.env.PERMITWISE_PREREQUISITE_PREVIEW_ENABLED = 'false';
    try {
      const { res, getStatusCode, getBody } = createMockRes();
      await handleConsentPrerequisitePreviewRequest(
        {
          params: { sg26: VALID_SG26 },
          headers: {},
          body: { intentQuery: 'house shop', zoning: 'SR1' },
        },
        res
      );
      assert.strictEqual(getStatusCode(), 503);
      assert.strictEqual(getBody().code, 'FEATURE_DISABLED');
    } finally {
      process.env.PERMITWISE_PREREQUISITE_PREVIEW_ENABLED = prevPreviewFlag;
    }
  });

  test('extractScaleFromQuery handles standard scale phrases and resists polynomial ReDoS on repeated digits', () => {
    assert.deepStrictEqual(extractScaleFromQuery('guest house with 6 guest rooms'), {
      guest_rooms: 6,
    });
    assert.deepStrictEqual(extractScaleFromQuery('second dwelling 120.5 m²'), {
      floor_area_sqm: 120.5,
    });
    assert.deepStrictEqual(extractScaleFromQuery('shop 85 sq m'), {
      floor_area_sqm: 85,
    });
    assert.deepStrictEqual(extractScaleFromQuery('creche for 20 children'), {
      children: 20,
    });
    assert.deepStrictEqual(extractScaleFromQuery('boarding for 6 paying guests'), {
      occupants: 6,
    });

    const adversarial = `${'0'.repeat(80_000)}!`;
    const startedAt = performance.now();
    const res = extractScaleFromQuery(adversarial);
    const elapsedMs = performance.now() - startedAt;

    assert.strictEqual(res, undefined);
    assert.ok(
      elapsedMs < 250,
      `Expected linear/bounded execution on adversarial input, got ${elapsedMs.toFixed(2)}ms`
    );
  });
});
