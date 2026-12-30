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
  DMS_SCHEDULE_3_ZONE_USE_ITEMS,
  getStatutoryCitation,
  getCitationSchemeVersion,
  formatStatutoryNotice,
  buildChecklistCitation,
  listStatutoryCitations,
  getAllowedMpblSections,
  getAllowedDmsSchedule3Items,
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
    assert.ok(!allowed.has(161), 'Nonexistent MPBL section 161 must not be allowlisted');
    assert.ok(!allowed.has(39), 'MPBL section 39 must not be allowlisted');
    assert.ok(!allowed.has(13), 'MPBL section 13 must not be allowlisted');

    const sec137 = getStatutoryCitation('MPBL_SECTION_137_ZONING_CERTIFICATE');
    assert.strictEqual(sec137.sectionRef, 'MPBL Section 137');

    assert.strictEqual(Object.keys(DMS_SCHEDULE_3_ZONE_USE_ITEMS).length, 27);
    assert.strictEqual(DMS_SCHEDULE_3_ZONE_USE_ITEMS.GR4, 40);
    assert.strictEqual(DMS_SCHEDULE_3_ZONE_USE_ITEMS.GB1, 59);
    assert.strictEqual(DMS_SCHEDULE_3_ZONE_USE_ITEMS.MU1, 63);
    assert.strictEqual(DMS_SCHEDULE_3_ZONE_USE_ITEMS.GI1, 67);

    const allowedItems = getAllowedDmsSchedule3Items();
    assert.ok(allowedItems.has(40));
    assert.ok(allowedItems.has(59));
    assert.ok(allowedItems.has(137));
    assert.ok(!allowedItems.has(41));
    assert.ok(!allowedItems.has(78));

    // Type-level smoke check on key union
    const sampleKey: StatutoryCitationKey = 'SEWER_CAPACITY_MORATORIUM';
    assert.strictEqual(getStatutoryCitation(sampleKey).key, sampleKey);
  });
});
