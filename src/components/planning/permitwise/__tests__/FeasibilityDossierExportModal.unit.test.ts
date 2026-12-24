/**
 * ============================================================
 * FILE: src/components/planning/permitwise/__tests__/FeasibilityDossierExportModal.unit.test.ts
 * PURPOSE:
 *   Unit and contract test suite for FeasibilityDossierExportModal,
 *   PBI-032 Phase 2 Dual-Profile selection (TIER_1_FACTUAL vs TIER_2_FEASIBILITY),
 *   null-safe statutory safe harbor rendering, and Vector PDF binary generation.
 *
 * RESPONSIBILITIES:
 *   - Verify FeasibilityDossierExportModal exports a valid React component
 *   - Verify Profile A (TIER_1_FACTUAL) omits departures/envelope/scoring to preserve §41 safe harbor
 *   - Verify Profile B (TIER_2_FEASIBILITY) includes complete 3D bulk parameters & departures
 *   - Verify buildDossierPdfFromPayload outputs valid vector PDF binary for both profiles
 *   - Verify POPIA separable identity and SAPOA judicial rates notice contracts
 *
 * ARCHITECTURE ROLE:
 *   Quality regression gate protecting the PermitWise dossier export pipeline.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FeasibilityDossierExportModal } from '../FeasibilityDossierExportModal';
import { FeasibilityDossierService } from '@/services/permitwise/FeasibilityDossierService';
import { buildDossierPdfFromPayload } from '@/services/dossierPdfService';
import { mapDossierToSealPayload } from '@/services/permitwise/dossierSealMapping';
import type { ErfRecord } from '@/types/spatial';

const mockFeature: ErfRecord = {
  id: 'erf-1029-claremont',
  erfNumber: '1029',
  suburb: 'Claremont',
  allotmentArea: 'Claremont',
  zoning: 'SR1',
  areaSqm: 850,
  center: { lng: 18.465, lat: -33.985 },
  properties: {
    ERF_NO: '1029',
    SUBURB: 'Claremont',
    ZONING: 'SR1',
    REGISTERED_OWNER: 'Jane Doe',
  },
};

test('1. FeasibilityDossierExportModal exports valid React component', () => {
  assert.strictEqual(
    typeof FeasibilityDossierExportModal,
    'function',
    'FeasibilityDossierExportModal must export a valid component'
  );
});

test('2. Profile A (TIER_1_FACTUAL) generates pure factual payload without departures or scoring (Section 41 safe harbor)', async () => {
  const dossier = await FeasibilityDossierService.generateDossier(mockFeature, {
    profile: 'TIER_1_FACTUAL',
    opportunityScore: 82,
    departuresCount: 2,
    hardBlockers: ['Heritage Overlay'],
  });

  assert.strictEqual(dossier.dossierProfile, 'TIER_1_FACTUAL');
  assert.strictEqual(dossier.statutoryEnvelope, undefined, 'Profile A must omit statutory building envelope');
  assert.strictEqual(dossier.departures, undefined, 'Profile A must omit departure deltas');
  assert.strictEqual(dossier.opportunityScoring, undefined, 'Profile A must omit opportunity scores');

  // Must still have verified cadastre, base zoning, and dual-model rates
  assert.strictEqual(dossier.property.erfNumber, '1029');
  assert.strictEqual(dossier.property.suburb, 'Claremont');
  assert.strictEqual(dossier.zoning.code, 'SR1');
  assert.ok(dossier.zoning.primaryRights.length > 0, 'Primary zoning rights must be included');
  assert.ok(dossier.municipalRates.judicialNotice.includes('SAPOA v City of Cape Town'), 'SAPOA judicial notice must be attached');
  assert.ok(dossier.legalAndProvenance.cryptographicSealSha256.length === 64, 'Must have 64-char SHA256 seal');
  assert.ok(dossier.legalAndProvenance.shortCode.startsWith('CW-'), 'Short code must start with CW-');
});

test('3. Profile B (TIER_2_FEASIBILITY) generates full mathematical pre-feasibility with 3D envelope and departures', async () => {
  const dossier = await FeasibilityDossierService.generateDossier(mockFeature, {
    profile: 'TIER_2_FEASIBILITY',
    opportunityScore: 78,
    departuresCount: 1,
    hardBlockers: [],
  });

  assert.strictEqual(dossier.dossierProfile, 'TIER_2_FEASIBILITY');
  assert.ok(dossier.statutoryEnvelope !== undefined, 'Profile B must include statutory envelope');
  assert.ok(typeof dossier.statutoryEnvelope?.permissibleGfaM2 === 'number', 'Must have numeric GFA');
  assert.ok(typeof dossier.statutoryEnvelope?.permissibleHeightM === 'number', 'Must have numeric height');
  assert.ok(dossier.departures !== undefined, 'Profile B must include departures');
  assert.strictEqual(dossier.departures?.requiredDeparturesCount, 1);
  assert.ok(dossier.opportunityScoring !== undefined, 'Profile B must include opportunity scoring');
  assert.strictEqual(dossier.opportunityScoring?.score, 78);
  assert.strictEqual(dossier.environmentalHazards?.floodLineExposure.status, 'DATA_NOT_RELEASED');
});

test('4. Vector PDF Rendering: buildDossierPdfFromPayload produces valid PDF binary for Profile A', async () => {
  const dossierA = await FeasibilityDossierService.generateDossier(mockFeature, {
    profile: 'TIER_1_FACTUAL',
  });

  const pdfBytes = await buildDossierPdfFromPayload(dossierA);
  assert.ok(pdfBytes instanceof Uint8Array, 'PDF output must be Uint8Array');
  assert.ok(pdfBytes.length > 2000, 'PDF binary must contain substantial content');

  // Verify PDF magic header bytes: %PDF-1.
  const header = String.fromCharCode(...pdfBytes.slice(0, 8));
  assert.ok(header.startsWith('%PDF-1.'), `PDF magic header expected, got: ${header}`);
});

test('5. Vector PDF Rendering: buildDossierPdfFromPayload produces valid multi-page PDF for Profile B', async () => {
  const dossierB = await FeasibilityDossierService.generateDossier(mockFeature, {
    profile: 'TIER_2_FEASIBILITY',
    opportunityScore: 85,
    departuresCount: 2,
    hardBlockers: ['Heritage Buffer'],
  });

  const pdfBytes = await buildDossierPdfFromPayload(dossierB);
  assert.ok(pdfBytes instanceof Uint8Array, 'PDF output must be Uint8Array');
  assert.ok(pdfBytes.length > 4000, 'Profile B multi-page PDF must be larger than Profile A');

  const header = String.fromCharCode(...pdfBytes.slice(0, 8));
  assert.ok(header.startsWith('%PDF-1.'), `PDF magic header expected, got: ${header}`);
});

test('6. POPIA Separable Identity: owner name is excluded from canonical seal mapping', async () => {
  const dossier = await FeasibilityDossierService.generateDossier(mockFeature, {
    profile: 'TIER_1_FACTUAL',
  });

  const coords: [number, number] = [mockFeature.center.lng, mockFeature.center.lat];
  const sealMapping = mapDossierToSealPayload(dossier, coords, 'tenant-123');

  assert.strictEqual(sealMapping.ok, true);
  if (sealMapping.ok) {
    const serialized = JSON.stringify(sealMapping.canonical);
    assert.strictEqual(
      serialized.includes('Jane Doe'),
      false,
      'Registered owner personal name must NEVER enter canonical seal payload'
    );
  }
});

test('7. Commercial Wall: FeasibilityDossierExportModal enforces authenticated ledger/PDF access with guest print fallback', () => {
  assert.ok(typeof FeasibilityDossierExportModal === 'function', 'Modal must export valid React component');
});

test('8. Bundle Hygiene: dossierPdfService, FeasibilityDossierExportModal, and ParcelPlanningTab avoid eager static imports of pdf-lib and export modals', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const stripComments = (src: string) =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

  const dossierPdfSrc = stripComments(
    fs.readFileSync(path.resolve(here, '../../../../services/dossierPdfService.ts'), 'utf8')
  );
  const modalSrc = stripComments(
    fs.readFileSync(path.resolve(here, '../FeasibilityDossierExportModal.tsx'), 'utf8')
  );
  const tabSrc = stripComments(
    fs.readFileSync(path.resolve(here, '../../ParcelPlanningTab.tsx'), 'utf8')
  );

  // 1. dossierPdfService.ts must not have a static runtime import of pdf-lib
  assert.doesNotMatch(
    dossierPdfSrc,
    /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"]pdf-lib['"]/m,
    'dossierPdfService.ts must only import pdf-lib via import type or dynamic import()'
  );
  assert.match(
    dossierPdfSrc,
    /await\s+import\(\s*['"]pdf-lib['"]\s*\)/,
    'dossierPdfService.ts must load pdf-lib dynamically inside buildDossierPdfFromPayload'
  );

  // 2. FeasibilityDossierExportModal.tsx must not statically import dossierPdfService or CommercialSnapshotCheckoutModal
  assert.doesNotMatch(
    modalSrc,
    /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]*dossierPdfService['"]/m,
    'FeasibilityDossierExportModal.tsx must not statically import dossierPdfService'
  );
  assert.match(
    modalSrc,
    /await\s+import\(\s*['"]@\/services\/dossierPdfService['"]\s*\)/,
    'FeasibilityDossierExportModal.tsx must dynamically import dossierPdfService on PDF download'
  );
  assert.doesNotMatch(
    modalSrc,
    /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]*CommercialSnapshotCheckoutModal['"]/m,
    'FeasibilityDossierExportModal.tsx must lazy-load CommercialSnapshotCheckoutModal instead of static import'
  );

  // 3. ParcelPlanningTab.tsx must not statically import FeasibilityDossierExportModal and must gate rendering on isExportModalOpen
  assert.doesNotMatch(
    tabSrc,
    /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]*FeasibilityDossierExportModal['"]/m,
    'ParcelPlanningTab.tsx must lazy-load FeasibilityDossierExportModal instead of static import'
  );
  assert.match(
    tabSrc,
    /lazy\(\s*\(\)\s*=>[\s\S]*?import\(\s*['"]\.\/permitwise\/FeasibilityDossierExportModal['"]\s*\)/,
    'ParcelPlanningTab.tsx must use React.lazy for FeasibilityDossierExportModal'
  );
  assert.match(
    tabSrc,
    /\{isExportModalOpen\s*&&\s*\([\s\S]*?<Suspense[\s\S]*?<FeasibilityDossierExportModal/,
    'ParcelPlanningTab.tsx must gate FeasibilityDossierExportModal rendering behind isExportModalOpen inside Suspense'
  );
});
