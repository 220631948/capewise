/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/subdivisionAndConveyancing.unit.test.ts
 * PURPOSE:
 *   Unit test suite verifying DMS 2015 subdivision thresholds, single-erf
 *   subdivision yield simulation, fail-closed unknown zone handling,
 *   MPBL s42(d) and s42(g) checklists, conveyancing register reconciliation,
 *   MPBL s137 clearance milestones, and POPIA redaction on exported
 *   Conveyancer's Certificate Packs.
 *
 * RESPONSIBILITIES:
 *   - Verify DMS 2015 minimum erf size, panhandle width (3-4m), and street frontage rules
 *   - Verify minimum erf size gating, panhandle width validation, and residual setback checks
 *   - Verify fail-closed handling for unknown zones, unknown subzones, and [0,0] coordinates
 *   - Verify getChecklistForVerdict for MPBL s42(d) and s42(g) alongside existing verdicts
 *   - Verify Conveyancer's Certificate Pack POPIA redaction and statutory disclaimers
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test executed by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - dms2015RulesMatrix, consentPrerequisiteChecklist, SubdivisionYieldService,
 *     ConveyancerPackService, conveyancing types
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for single-erf subdivision yield & conveyancing workspace.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DMS_2015_RULES_MATRIX,
  getDmsZoningRules,
} from '../dms2015RulesMatrix';
import {
  getChecklistForVerdict,
  SUBDIVISION_CHECKLIST,
  RESTRICTIVE_CONDITION_REMOVAL_CHECKLIST,
} from '../consentPrerequisiteChecklist';
import {
  SubdivisionYieldService,
  SUBDIVISION_STATUTORY_DISCLAIMER,
} from '../SubdivisionYieldService';
import {
  buildConveyancerCertificatePack,
  buildConveyancerPackExport,
  POPIA_REDACTED_OWNER_TOKEN,
} from '../ConveyancerPackService';
import {
  createDefaultS137Milestones,
  createEmptyConveyancingRegister,
  summarizeConveyancingClearance,
  type ConveyancingRegister,
} from '@/types/conveyancing';

describe('DMS 2015 Subdivision Rules Matrix', () => {
  it('defines minErfSizeSqm, panhandle width (3-4m), and street frontage for residential & mixed-use zones', () => {
    const supportedZones = ['SR1', 'SR2', 'GR1', 'GR2', 'GR4', 'MU1', 'MU2'];
    for (const code of supportedZones) {
      const rules = DMS_2015_RULES_MATRIX[code];
      assert.ok(rules, `Zone ${code} must exist in DMS_2015_RULES_MATRIX`);
      assert.strictEqual(rules.subdivisionAllowed, true, `${code} must allow subdivision`);
      assert.ok(
        typeof rules.minErfSizeSqm === 'number' && rules.minErfSizeSqm > 0,
        `${code} must define positive minErfSizeSqm`
      );
      assert.ok(
        typeof rules.panhandleMinWidthM === 'number' &&
          rules.panhandleMinWidthM >= 3.0 &&
          rules.panhandleMinWidthM <= 4.0,
        `${code} panhandleMinWidthM must be within 3-4m`
      );
      assert.ok(
        typeof rules.minStreetFrontageM === 'number' && rules.minStreetFrontageM > 0,
        `${code} must define positive minStreetFrontageM`
      );
    }
  });

  it('leaves subdivision thresholds undefined on fallback unknown zones', () => {
    const unknown = getDmsZoningRules('ZZ99');
    assert.strictEqual(unknown.category, 'OTHER');
    assert.strictEqual(unknown.minErfSizeSqm, undefined);
    assert.strictEqual(unknown.panhandleMinWidthM, undefined);
    assert.strictEqual(unknown.minStreetFrontageM, undefined);
  });
});

describe('SubdivisionYieldService', () => {
  it('approves indicative compliant 2-portion split on large SR1 erf with verified overlays', () => {
    const result = SubdivisionYieldService.evaluateSubdivision({
      erfNumber: '14289',
      zoningCode: 'SR1',
      erfAreaSqm: 1000,
      targetPortions: 2,
      accessType: 'DIRECT_STREET',
      streetFrontageM: 25,
      overlayDataVerified: true,
      coordinates: [18.4241, -33.9249],
    });

    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.status, 'ELIGIBLE_INDICATIVE');
    assert.strictEqual(result.portions.length, 2);
    assert.strictEqual(result.portions[0].netBuildableAreaSqm, 500);
    assert.strictEqual(result.portions[1].netBuildableAreaSqm, 500);
    assert.strictEqual(result.portions[0].meetsMinErfSize, true);
    assert.strictEqual(result.warnings.length, 0);
    assert.ok(result.requiredApplications.some((a) => a.code === 'MPBL_S42_D'));
    assert.strictEqual(result.statutoryDisclaimer, SUBDIVISION_STATUTORY_DISCLAIMER);
  });

  it('gates below-minimum erf size splits and honors subzone minimum erf thresholds', () => {
    const result = SubdivisionYieldService.evaluateSubdivision({
      zoningCode: 'SR1',
      subzoneCode: 'SR1-500',
      erfAreaSqm: 800,
      targetPortions: 2,
      accessType: 'DIRECT_STREET',
      streetFrontageM: 24,
      overlayDataVerified: true,
    });

    assert.strictEqual(result.status, 'INELIGIBLE');
    assert.strictEqual(result.appliedRules.minErfSizeSqm, 500);
    assert.ok(result.warnings.some((w) => w.code === 'BELOW_MIN_ERF_SIZE'));
    assert.ok(result.requiredApplications.some((a) => a.code === 'MPBL_S42_B'));
  });

  it('validates panhandle width (3-4m) and deducts panhandle strip area from rear portion', () => {
    const nonCompliant = SubdivisionYieldService.evaluateSubdivision({
      zoningCode: 'SR1',
      erfAreaSqm: 1000,
      targetPortions: 2,
      accessType: 'PANHANDLE',
      panhandleWidthM: 2.5,
      panhandleLengthM: 20,
      streetFrontageM: 18,
      overlayDataVerified: true,
    });

    assert.strictEqual(nonCompliant.status, 'INELIGIBLE');
    assert.ok(nonCompliant.warnings.some((w) => w.code === 'PANHANDLE_WIDTH_NON_COMPLIANT'));

    const compliant = SubdivisionYieldService.evaluateSubdivision({
      zoningCode: 'SR1',
      erfAreaSqm: 1000,
      targetPortions: 2,
      accessType: 'PANHANDLE',
      panhandleWidthM: 3.5,
      panhandleLengthM: 20,
      streetFrontageM: 18,
      overlayDataVerified: true,
    });

    assert.strictEqual(compliant.status, 'ELIGIBLE_INDICATIVE');
    assert.strictEqual(compliant.portions[1].panhandleDeductedSqm, 70);
    assert.strictEqual(compliant.portions[1].netBuildableAreaSqm, 430);
    assert.strictEqual(compliant.portions[1].meetsAccessRule, true);
  });

  it('flags residual building-line conflicts and missing overlay data as conditional warnings', () => {
    const result = SubdivisionYieldService.evaluateSubdivision({
      zoningCode: 'SR1',
      erfAreaSqm: 1000,
      targetPortions: 2,
      accessType: 'DIRECT_STREET',
      streetFrontageM: 24,
      existingStructureDistanceToNewBoundaryM: 1.5,
      overlayDataVerified: false,
    });

    assert.strictEqual(result.status, 'CONDITIONAL_WARNINGS');
    assert.ok(result.warnings.some((w) => w.code === 'RESIDUAL_BUILDING_LINE_CONFLICT'));
    assert.ok(result.warnings.some((w) => w.code === 'MISSING_OVERLAY_DATA'));
    assert.ok(result.requiredApplications.some((a) => a.code === 'MPBL_S42_B'));
  });

  it('fails closed on unknown/missing zones and unknown subzones without fabricating SR1 defaults', () => {
    for (const badZone of [null, undefined, '', 'XX9', 'TR1']) {
      const res = SubdivisionYieldService.evaluateSubdivision({
        zoningCode: badZone,
        erfAreaSqm: 1200,
        targetPortions: 2,
      });
      assert.strictEqual(res.status, 'UNVERIFIED_FAIL_CLOSED');
      assert.strictEqual(res.appliedRules.minErfSizeSqm, null);
      assert.strictEqual(res.portions.length, 0);
      assert.notStrictEqual(res.zoningCode, 'SR1');
      assert.ok(res.warnings.some((w) => w.code === 'UNVERIFIED_ZONE'));
    }

    const badSubzone = SubdivisionYieldService.evaluateSubdivision({
      zoningCode: 'SR1',
      subzoneCode: 'SR1-UNKNOWN-OVERLAY',
      erfAreaSqm: 1200,
      targetPortions: 2,
    });
    assert.strictEqual(badSubzone.status, 'UNVERIFIED_FAIL_CLOSED');
    assert.strictEqual(badSubzone.appliedRules.minErfSizeSqm, null);
    assert.ok(badSubzone.warnings.some((w) => w.code === 'MISSING_SUBZONE_MIN_ERF'));
  });

  it('rejects Null Island [0, 0] coordinates', () => {
    const res = SubdivisionYieldService.evaluateSubdivision({
      zoningCode: 'SR1',
      erfAreaSqm: 1000,
      targetPortions: 2,
      coordinates: [0, 0],
    });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.status, 'UNVERIFIED_FAIL_CLOSED');
    assert.ok(res.warnings.some((w) => w.code === 'INVALID_COORDINATES'));
  });
});

describe('MPBL s42(d) & s42(g) Prerequisite Checklists', () => {
  it('returns subdivision and restrictive-condition removal checklists alongside existing verdicts', () => {
    const subChecklist = getChecklistForVerdict('SUBDIVISION_REQUIRED');
    assert.deepStrictEqual(subChecklist, SUBDIVISION_CHECKLIST);
    assert.ok(subChecklist && subChecklist.some((i) => i.id === 'CHK-SUB-01'));
    assert.deepStrictEqual(getChecklistForVerdict('MPBL_S42_D'), SUBDIVISION_CHECKLIST);

    const remChecklist = getChecklistForVerdict('RESTRICTIVE_CONDITION_REMOVAL_REQUIRED');
    assert.deepStrictEqual(remChecklist, RESTRICTIVE_CONDITION_REMOVAL_CHECKLIST);
    assert.ok(remChecklist && remChecklist.some((i) => i.id === 'CHK-REM-01'));
    assert.deepStrictEqual(getChecklistForVerdict('MPBL_S42_G'), RESTRICTIVE_CONDITION_REMOVAL_CHECKLIST);

    // Existing verdicts preserved
    assert.ok(getChecklistForVerdict('CONSENT_REQUIRED')?.length);
    assert.ok(getChecklistForVerdict('REZONING_REQUIRED')?.length);
    assert.ok(getChecklistForVerdict('DEPARTURE_REQUIRED')?.length);
  });
});

describe('Conveyancing Register, MPBL s137 Milestones & POPIA-Safe Pack Export', () => {
  it('initializes the 4 statutory MPBL s137 milestones and summarizes clearance state', () => {
    const milestones = createDefaultS137Milestones();
    assert.strictEqual(milestones.length, 4);
    assert.deepStrictEqual(
      milestones.map((m) => m.key),
      [
        'SG_DIAGRAM_APPROVAL',
        'MUNICIPAL_RATES_CLEARANCE',
        'ENGINEERING_SERVICES_CLEARANCE',
        'DEEDS_OFFICE_REGISTRATION',
      ]
    );

    const empty = createEmptyConveyancingRegister({ erfNumber: '14289' });
    const unverifiedSummary = summarizeConveyancingClearance(empty);
    assert.strictEqual(unverifiedSummary.overallStatus, 'UNVERIFIED');
    assert.strictEqual(unverifiedSummary.s137TransferReady, false);

    const verifiedRegister: ConveyancingRegister = {
      ...empty,
      deedSearchCompleted: true,
      deedSearchDate: '2026-12-28',
      titleDeeds: [
        {
          id: 'd-1',
          deedNumber: 'T45210/2019',
          sg26Code: 'C01600070000142890000',
          sgDiagramRef: 'SG 4812/1984',
          verificationStatus: 'CLEARED',
        },
      ],
      s137Milestones: milestones.map((m) => ({ ...m, status: 'CLEARED' })),
    };

    const verifiedSummary = summarizeConveyancingClearance(verifiedRegister);
    assert.strictEqual(verifiedSummary.overallStatus, 'MANUALLY_VERIFIED');
    assert.strictEqual(verifiedSummary.s137ClearedCount, 4);
    assert.strictEqual(verifiedSummary.s137TransferReady, true);
  });

  it('redacts natural-person owner names under POPIA in both JSON and Markdown packs', () => {
    const sensitiveOwnerName = 'Pieter van der Merwe';
    const sensitiveIdNumber = '8001015009087';

    const register: ConveyancingRegister = {
      ...createEmptyConveyancingRegister({ erfNumber: '14289', sg26Code: 'C01600070000142890000' }),
      deedSearchCompleted: true,
      deedSearchDate: '2026-12-28',
      titleDeeds: [
        {
          id: 'deed-1',
          deedNumber: 'T45210/2019',
          sg26Code: 'C01600070000142890000',
          verificationStatus: 'CLEARED',
          notes: `Deed held by ${sensitiveOwnerName} checked at Cape Town Deeds Office`,
        },
      ],
      servitudes: [
        {
          id: 'srv-1',
          servitudeType: 'MUNICIPAL_SERVICES',
          deedReference: 'K102/1995S',
          beneficiary: 'City of Cape Town',
          description: '3m stormwater servitude along southern boundary',
          clearanceStatus: 'CLEARED',
        },
      ],
      restrictiveClauses: [
        {
          id: 'cl-1',
          clauseReference: 'Condition C.3(b)',
          summary: 'Erf shall not be subdivided without consent',
          imposesSubdivisionBan: true,
          imposesBuildingLineOrUseLimit: false,
          requiresMpblS42gRemoval: true,
          clearanceStatus: 'IN_REVIEW',
        },
      ],
    };

    const subdivisionResult = SubdivisionYieldService.evaluateSubdivision({
      erfNumber: '14289',
      zoningCode: 'SR1',
      erfAreaSqm: 1000,
      targetPortions: 2,
      accessType: 'PANHANDLE',
      panhandleWidthM: 3.5,
      hasRestrictiveSubdivisionClause: true,
    });

    const pack = buildConveyancerCertificatePack({
      parcel: {
        erfNumber: '14289',
        sg26Code: 'C01600070000142890000',
        suburb: 'Claremont',
        zoningCode: 'SR1',
        areaSqm: 1000,
        coordinates: [18.464, -33.980],
        registeredOwner: sensitiveOwnerName,
        ownerName: sensitiveOwnerName,
        naturalPersonIdentity: sensitiveIdNumber,
      },
      register,
      subdivisionResult,
      automatedBlocker: {
        verdict: 'INSUFFICIENT_EVIDENCE',
        hasUnverifiedCoreLayers: true,
      },
    });

    assert.strictEqual(pack.popiaRedactionApplied, true);
    assert.strictEqual(pack.parcelIdentity.registeredOwner, POPIA_REDACTED_OWNER_TOKEN);
    assert.strictEqual(pack.statutoryBlockerReconciliation.manualDeedSearchCompleted, true);
    assert.strictEqual(pack.statutoryBlockerReconciliation.automatedLayersUnverified, true);
    assert.ok(pack.statutoryDisclaimers.length >= 3);

    const jsonExport = buildConveyancerPackExport(
      {
        parcel: {
          erfNumber: '14289',
          suburb: 'Claremont',
          registeredOwner: sensitiveOwnerName,
          naturalPersonIdentity: sensitiveIdNumber,
        },
        register,
        subdivisionResult,
      },
      'json'
    );
    const mdExport = buildConveyancerPackExport(
      {
        parcel: {
          erfNumber: '14289',
          suburb: 'Claremont',
          registeredOwner: sensitiveOwnerName,
          naturalPersonIdentity: sensitiveIdNumber,
        },
        register,
        subdivisionResult,
      },
      'markdown'
    );

    assert.ok(!jsonExport.content.includes(sensitiveOwnerName), 'JSON pack must redact natural-person owner name');
    assert.ok(!jsonExport.content.includes(sensitiveIdNumber), 'JSON pack must redact personal ID number');
    assert.ok(!mdExport.content.includes(sensitiveOwnerName), 'Markdown pack must redact natural-person owner name');
    assert.ok(!mdExport.content.includes(sensitiveIdNumber), 'Markdown pack must redact personal ID number');
    assert.ok(mdExport.content.includes('T45210/2019'));
    assert.ok(mdExport.content.includes('K102/1995S'));
    assert.ok(mdExport.content.includes('Condition C.3(b)'));
    assert.ok(mdExport.content.includes('Indicative statutory intelligence only'));
  });
});
