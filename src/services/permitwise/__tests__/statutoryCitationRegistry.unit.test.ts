/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/statutoryCitationRegistry.unit.test.ts
 * PURPOSE:
 *   Unit tests for `src/services/permitwise/statutoryCitationRegistry.ts`.
 *   Verifies primary-source metadata completeness, scheme version linkage,
 *   valid MPBL section ranges (1..142), helper lookup contracts, and absence
 *   of known defective citations across all registered entries.
 *
 * RESPONSIBILITIES:
 *   - Verify every registry entry has required metadata and valid schemeVersionId
 *   - Verify every allowlisted MPBL section is an integer in 1..142
 *   - Verify all five remediated citations and road compensation wording
 *   - Verify helper functions (`getStatutoryCitation`, `formatStatutoryNotice`,
 *     `buildChecklistCitation`, `getCitationSchemeVersion`, `getAllowedMpblSections`)
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by `npm run test:quality` and `npm run test:discover`.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUTORY_CITATION_REGISTRY,
  getStatutoryCitation,
  getCitationSchemeVersion,
  formatStatutoryNotice,
  buildChecklistCitation,
  listStatutoryCitations,
  getAllowedMpblSections,
  type StatutoryCitationKey,
} from '../statutoryCitationRegistry';
import { getCurrentSchemeVersion } from '../statutoryVersions';

describe('statutoryCitationRegistry', () => {
  test('every registry entry has complete metadata and links to a valid statutory scheme version', () => {
    const entries = listStatutoryCitations();
    assert.ok(entries.length >= 20, 'Registry must cover all PermitWise blocker and checklist rules');

    const currentVersion = getCurrentSchemeVersion();
    for (const entry of entries) {
      assert.strictEqual(STATUTORY_CITATION_REGISTRY[entry.key], entry);
      assert.ok(entry.statuteName.trim().length > 0, `${entry.key} must have statuteName`);
      assert.ok(entry.sectionRef.trim().length > 0, `${entry.key} must have sectionRef`);
      assert.ok(entry.fullCitation.trim().length > 0, `${entry.key} must have fullCitation`);
      assert.ok(entry.noticePrefix.trim().length > 0, `${entry.key} must have noticePrefix`);
      assert.ok(entry.verificationNote.trim().length > 0, `${entry.key} must have verificationNote`);
      assert.strictEqual(entry.schemeVersionId, currentVersion.versionId);

      const linkedVersion = getCitationSchemeVersion(entry.key);
      assert.strictEqual(linkedVersion.versionId, entry.schemeVersionId);

      for (const sec of entry.mpblSections) {
        assert.ok(
          Number.isInteger(sec) && sec >= 1 && sec <= 142,
          `${entry.key} MPBL section ${sec} must be within 1..142`
        );
      }
    }
  });

  test('contains verified primary-source entries for all five remediated statutory rules', () => {
    const sewer = getStatutoryCitation('SEWER_CAPACITY_MORATORIUM');
    assert.ok(sewer.fullCitation.includes('City of Cape Town Water By-Law'));
    assert.ok(sewer.fullCitation.includes('MPBL Section 66'));
    assert.ok(sewer.fullCitation.includes('MPBL Section 99(2)(g)'));

    const coastalCpz = getStatutoryCitation('COASTAL_CPZ_100M_EIA');
    assert.ok(coastalCpz.fullCitation.includes('NEM:ICMA (Act 24 of 2008) Section 17'));
    assert.ok(coastalCpz.fullCitation.includes('NEMA (Act 107 of 1998) Section 24(2)'));
    assert.ok(coastalCpz.fullCitation.includes('GN R983'));
    assert.ok(coastalCpz.fullCitation.includes('Activities 17, 18, and 19A'));

    const road = getStatutoryCitation('ROAD_RESERVE_WIDENING');
    assert.ok(road.fullCitation.includes('Constitution Section 25(2)-(3)'));
    assert.ok(road.fullCitation.includes('Roads Ordinance 19 of 1976'));
    assert.ok(road.fullCitation.includes('MPBL Sections 49, 50, and 66'));

    const slope = getStatutoryCitation('STEEP_SLOPE_GEOTECHNICAL');
    assert.ok(slope.fullCitation.includes('CoCT MPBL Schedule 3 (DMS) Item 126'));
    assert.ok(slope.fullCitation.includes('National Building Regulations and Building Standards Act 103 of 1977'));
    assert.ok(slope.fullCitation.includes('SANS 10400-H'));

    const preApp = getStatutoryCitation('MPBL_SECTION_70_PRE_APP');
    assert.strictEqual(preApp.sectionRef, 'MPBL Section 70');

    const titleDeed = getStatutoryCitation('MPBL_TITLE_DEED_CONVEYANCER');
    assert.ok(titleDeed.sectionRef.includes('MPBL Sections 42(g)-(h), 47-48, and 71(1)(d)-(e)'));

    const zoningCert = getStatutoryCitation('MPBL_SECTION_137_ZONING_CERTIFICATE');
    assert.strictEqual(zoningCert.sectionRef, 'MPBL Section 137');
    assert.ok(zoningCert.checklistLabel.includes('Section 137 Zoning Certificate'));
    assert.deepStrictEqual([...zoningCert.mpblSections], [137]);

    const secondaryDwelling = getStatutoryCitation('DMS_ITEM_21B_53_SECONDARY_DWELLING');
    assert.strictEqual(secondaryDwelling.sectionRef, 'DMS Item 21(b) and Item 53');
    assert.ok(secondaryDwelling.fullCitation.includes('Item 21(b) and Item 53'));

    const sans1544 = getStatutoryCitation('DMRE_EPC_SANS_1544');
    assert.ok(sans1544.fullCitation.includes('National Energy Act 34 of 2008'));
    assert.ok(sans1544.fullCitation.includes('SANS 1544'));
    assert.ok(!sans1544.fullCitation.includes('§'));

    const sans10400Xa = getStatutoryCitation('SANS_10400_XA_ENERGY_USAGE');
    assert.ok(
      sans10400Xa.fullCitation.includes('National Building Regulations and Building Standards Act 103 of 1977')
    );
    assert.ok(sans10400Xa.fullCitation.includes('SANS 10400-XA'));
    assert.ok(!sans10400Xa.fullCitation.includes('§'));
  });

  test('contains verified primary-source entries for Cape Town seller transfer compliance', () => {
    const msa118 = getStatutoryCitation('MSA_SECTION_118_RATES_CLEARANCE');
    assert.ok(msa118.fullCitation.includes('Municipal Systems Act (Act 32 of 2000) Section 118'));
    assert.deepStrictEqual(msa118.mpblSections, []);

    const water14 = getStatutoryCitation('COCT_WATER_BYLAW_SECTION_14_COC');
    assert.ok(water14.fullCitation.includes('City of Cape Town Water By-law'));
    assert.ok(water14.fullCitation.includes('Section 14'));

    const electrical = getStatutoryCitation('OHS_ELECTRICAL_COC');
    assert.ok(electrical.fullCitation.includes('Occupational Health and Safety Act (Act 85 of 1993)'));
    assert.ok(electrical.fullCitation.includes('Electrical Installation Regulations'));

    const gas = getStatutoryCitation('OHS_GAS_COC');
    assert.ok(gas.fullCitation.includes('Pressure Equipment Regulations'));

    const fence = getStatutoryCitation('OHS_ELECTRIC_FENCE_COC');
    assert.ok(fence.fullCitation.includes('Electrical Machinery Regulations'));

    const beetle = getStatutoryCitation('WESTERN_CAPE_BEETLE_COC');
    assert.ok(beetle.fullCitation.includes('Western Cape'));
  });

  test('contains verified plain-English entries for distressed auction underwriting (Rule 46A, Section 118(3), PIE Act Section 4)', () => {
    const rule46a = getStatutoryCitation('UNIFORM_RULE_46A_EXECUTION_SALE');
    assert.ok(rule46a.fullCitation.includes('Rule 46A'));
    assert.ok(!rule46a.fullCitation.includes('§'));
    assert.deepStrictEqual(rule46a.mpblSections, []);

    const s118Three = getStatutoryCitation('MSA_SECTION_118_3_HISTORICAL_DEBT');
    assert.ok(s118Three.fullCitation.includes('Municipal Systems Act (Act 32 of 2000) Section 118(3)'));
    assert.ok(s118Three.fullCitation.includes('Jordaan'));
    assert.ok(!s118Three.fullCitation.includes('§'));
    assert.deepStrictEqual(s118Three.mpblSections, []);

    const pie4 = getStatutoryCitation('PIE_ACT_SECTION_4_EVICTION');
    assert.ok(pie4.fullCitation.includes('Prevention of Illegal Eviction'));
    assert.ok(pie4.fullCitation.includes('Section 4'));
    assert.ok(!pie4.fullCitation.includes('§'));
    assert.deepStrictEqual(pie4.mpblSections, []);
  });

  test('contains primary-source-verified Western Cape Liquor Act (Act 4 of 2008) entries', () => {
    const expectedWcla: Array<[StatutoryCitationKey, string]> = [
      ['WCLA_SECTION_34_1_A_PUBLIC_INTEREST', 'Section 34(1)(a)'],
      ['WCLA_SECTION_34_1_E_PROTECTED_GROUPS', 'Section 34(1)(e)'],
      ['WCLA_SECTION_34_1_E_I_RESIDENTS', 'Section 34(1)(e)(i)'],
      ['WCLA_SECTION_34_1_E_II_AGED_CARE', 'Section 34(1)(e)(ii)'],
      ['WCLA_SECTION_34_1_E_III_SCHOOLS', 'Section 34(1)(e)(iii)'],
      ['WCLA_SECTION_34_1_E_IV_REHABILITATION', 'Section 34(1)(e)(iv)'],
      ['WCLA_SECTION_34_1_E_V_WORSHIP', 'Section 34(1)(e)(v)'],
      ['WCLA_SECTION_36_1_B_ZONING', 'Section 36(1)(b)'],
      ['WCLA_SECTION_59_1_TRADING_HOURS', 'Section 59(1)'],
      ['WCLA_REGULATIONS_2011', 'Regulations, 2011'],
    ];

    for (const [key, expectedRef] of expectedWcla) {
      const entry = getStatutoryCitation(key);
      assert.ok(
        entry.fullCitation.includes(expectedRef),
        `${key} fullCitation must include "${expectedRef}", got "${entry.fullCitation}"`,
      );
      assert.deepStrictEqual(entry.mpblSections, []);
    }
  });

  test('registry contains zero banned statutory citations or false claims', () => {
    const serialized = JSON.stringify(listStatutoryCitations());
    for (const banned of [
      'MPBL §161',
      'DMS Section 161',
      'NEMA §17',
      'CoCT Transport By-Law',
      'uncompensated land surrender',
      'MPBL §42(e)',
      'MPBL s39',
      'MPBL 2015 s38',
      '36(1)(b)-(c)',
      '36(1)(c)',
      '59(1)-(2)',
      '59(2)',
      'Section 34(e)',
    ]) {
      assert.ok(!serialized.includes(banned), `Registry must not contain banned string "${banned}"`);
    }
  });

  test('helper functions format notices, build checklist citations, and return allowlisted MPBL sections', () => {
    const notice = formatStatutoryNotice('NHRA_SECTION_27', 'Test notice.');
    assert.strictEqual(notice, 'NHRA §27: Test notice.');

    const chk = buildChecklistCitation('MPBL_SECTION_42_I_CONSENT_USE', 'DMS-2015-v2.4');
    assert.strictEqual(chk.citation, 'Section 42(i) Consent Use Application');
    assert.strictEqual(chk.sourceRef, 'CoCT MPBL 2015 s42(i)');
    assert.strictEqual(chk.statutoryVersion, 'DMS-2015-v2.4');
    assert.ok(!Number.isNaN(Date.parse(chk.retrievedAt)));

    const allowed = getAllowedMpblSections();
    for (const expectedSection of [35, 38, 42, 47, 48, 49, 50, 65, 66, 70, 71, 79, 80, 81, 82, 99, 137]) {
      assert.ok(allowed.has(expectedSection), `Expected MPBL section ${expectedSection} to be allowlisted`);
    }
    assert.ok(!allowed.has(13), 'MPBL section 13 must not be allowlisted for zoning certificates');
    assert.ok(!allowed.has(161), 'Nonexistent MPBL section 161 must not be allowlisted');
    assert.ok(!allowed.has(39), 'MPBL section 39 must not be allowlisted');

    // Type-level smoke check on key union
    const sampleKey: StatutoryCitationKey = 'SEWER_CAPACITY_MORATORIUM';
    assert.strictEqual(getStatutoryCitation(sampleKey).key, sampleKey);
  });
});
