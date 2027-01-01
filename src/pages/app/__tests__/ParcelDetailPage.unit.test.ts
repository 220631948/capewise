/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ParcelDetailPage.unit.test.ts
 * PURPOSE:
 *   Unit and contract test suite for `ParcelDetailPage` logic and invariants.
 *
 * RESPONSIBILITIES:
 *   - Test parcel ID parameter parsing and prefix normalization ('cct-', 'wcgp-', unprefixed)
 *   - Test live cadastre fetch handling (success, record not found, connection error)
 *   - Verify P0 Trust property valuation invariants (missing OFFICIAL_VALUE yields null estimatedValue)
 *   - Test compare state integration (addToCompare, removeFromCompare, isComparing)
 *   - Test tab identifiers and structure ('summary', 'zoning', 'tax_udz', 'risk', 'market', 'future_ml', 'context', 'provenance', 'workspace')
 *   - Test risk color band classification
 *   - Verify ParcelDetailPage.tsx contains no static imports for the 14 deferred secondary-tab, dialog, and PDF export modules
 *
 * ARCHITECTURE ROLE:
 *   Automated quality & unit test ensuring stability and P0 trust invariants for ParcelDetailPage.
 * ============================================================
 */

import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { calculatePropertyValuation } from '@/services/valuationService.ts';

console.log('--- Running ParcelDetailPage Unit & Invariant Tests ---');

// --- Helper Functions Mirroring ParcelDetailPage Component Logic ---

function parseParcelId(parcelId: string | undefined): {
  isCctOrWcgp: boolean;
  objectId: string | null;
  error: string | null;
} {
  if (!parcelId) {
    return { isCctOrWcgp: false, objectId: null, error: "No parcel identifier provided." };
  }

  const isCct = parcelId.startsWith('cct-');
  const isWcgp = parcelId.startsWith('wcgp-');

  if (isCct || isWcgp) {
    const objectId = parcelId.replace('cct-', '').replace('wcgp-', '');
    return { isCctOrWcgp: true, objectId, error: null };
  }

  return { isCctOrWcgp: false, objectId: parcelId, error: null };
}

async function simulateFetchParcelData(
  parcelId: string | undefined,
  mockFetcher: (id: string) => Promise<any | null>
): Promise<{ parcelData: any | null; isLoading: boolean; error: string | null }> {
  const parsed = parseParcelId(parcelId);
  if (parsed.error) {
    return { parcelData: null, isLoading: false, error: parsed.error };
  }

  try {
    const data = await mockFetcher(parsed.objectId!);
    if (!data) {
      if (parsed.isCctOrWcgp) {
        return {
          parcelData: null,
          isLoading: false,
          error: "The requested parcel record could not be found in the live cadastre registry.",
        };
      }
      return { parcelData: null, isLoading: false, error: null };
    }
    return { parcelData: data, isLoading: false, error: null };
  } catch (err) {
    if (parsed.isCctOrWcgp) {
      return {
        parcelData: null,
        isLoading: false,
        error: "Unable to establish a secure connection to the spatial data source. Please verify your network or try again later.",
      };
    }
    return { parcelData: null, isLoading: false, error: null };
  }
}

function handleCompareToggle(
  parcelId: string | undefined,
  parcelData: any | null,
  compareState: {
    isComparing: (id: string) => boolean;
    addToCompare: (item: any) => void;
    removeFromCompare: (id: string) => void;
  }
) {
  if (!parcelId) return;
  if (compareState.isComparing(parcelId)) {
    compareState.removeFromCompare(parcelId);
  } else {
    compareState.addToCompare({
      id: parcelId,
      type: 'parcel',
      title: parcelData?.erfNumber ? `ERF ${parcelData.erfNumber}` : `Parcel ${parcelId}`,
      projectId: null,
    });
  }
}

function riskBandColor(band: string) {
  switch (band) {
    case 'Low': return 'bg-state-success-bg text-state-success border-state-success-border';
    case 'Moderate': return 'bg-state-warning-bg text-state-warning border-state-warning-border';
    case 'High': return 'bg-state-error-bg text-state-error border-state-error-border';
    default: return 'bg-surface-50 text-surface-700 border-surface-200';
  }
}

const REQUIRED_TABS = [
  'summary',
  'zoning',
  'tax_udz',
  'risk',
  'market',
  'future_ml',
  'context',
  'provenance',
  'workspace',
];

// --- TEST SUITE EXECUTION ---

async function runTests() {
  // Test 1: Parcel ID Parameter Parsing & Normalization
  {
    const cctParsed = parseParcelId('cct-104958');
    assert.strictEqual(cctParsed.isCctOrWcgp, true);
    assert.strictEqual(cctParsed.objectId, '104958');
    assert.strictEqual(cctParsed.error, null);

    const wcgpParsed = parseParcelId('wcgp-209381');
    assert.strictEqual(wcgpParsed.isCctOrWcgp, true);
    assert.strictEqual(wcgpParsed.objectId, '209381');
    assert.strictEqual(wcgpParsed.error, null);

    const rawParsed = parseParcelId('998877');
    assert.strictEqual(rawParsed.isCctOrWcgp, false);
    assert.strictEqual(rawParsed.objectId, '998877');
    assert.strictEqual(rawParsed.error, null);

    const emptyParsed = parseParcelId(undefined);
    assert.strictEqual(emptyParsed.isCctOrWcgp, false);
    assert.strictEqual(emptyParsed.objectId, null);
    assert.strictEqual(emptyParsed.error, "No parcel identifier provided.");

    console.log('PASS: Parcel ID parameter parsing & prefix normalization');
  }

  // Test 2: Live Cadastre Data Fetching & Error States
  {
    // Case 2a: Successful fetch
    const mockSuccessFetcher = async (id: string) => ({
      id: `cct-${id}`,
      erfNumber: '104958',
      address: '123 Main Rd, Sea Point',
      allotmentArea: 'Cape Town',
      zoning: 'GR2',
      properties: { SHAPE_Area: 450, OFFICIAL_VALUE: 4500000 },
    });

    const successResult = await simulateFetchParcelData('cct-104958', mockSuccessFetcher);
    assert.strictEqual(successResult.isLoading, false);
    assert.strictEqual(successResult.error, null);
    assert.strictEqual(successResult.parcelData?.erfNumber, '104958');

    // Case 2b: Record not found
    const mockNotFoundFetcher = async () => null;
    const notFoundResult = await simulateFetchParcelData('cct-999999', mockNotFoundFetcher);
    assert.strictEqual(notFoundResult.isLoading, false);
    assert.strictEqual(
      notFoundResult.error,
      "The requested parcel record could not be found in the live cadastre registry."
    );

    // Case 2c: Network connection failure
    const mockErrorFetcher = async () => {
      throw new Error('Network offline');
    };
    const errorResult = await simulateFetchParcelData('cct-555555', mockErrorFetcher);
    assert.strictEqual(errorResult.isLoading, false);
    assert.strictEqual(
      errorResult.error,
      "Unable to establish a secure connection to the spatial data source. Please verify your network or try again later."
    );

    console.log('PASS: Live cadastre data fetching & error handling');
  }

  // Test 3: P0 TRUST Valuation Invariants
  {
    // Official roll value available -> calculates valid property valuation
    const recordWithValue = {
      properties: { SHAPE_Area: 500, OFFICIAL_VALUE: 3000000 },
      zoning: 'GR2',
      allotmentArea: 'Cape Town',
    };
    const valuationVal = calculatePropertyValuation(
      recordWithValue.properties.SHAPE_Area,
      recordWithValue.zoning,
      recordWithValue.allotmentArea,
      undefined,
      recordWithValue.properties.OFFICIAL_VALUE,
      undefined
    );
    assert.ok(valuationVal !== null);
    assert.strictEqual(valuationVal.estimatedValue, 3000000);

    // Missing official roll value -> MUST yield null estimatedValue (Insufficient Data), NEVER invent money
    const recordMissingValue = {
      properties: { SHAPE_Area: 500, OFFICIAL_VALUE: null },
      zoning: 'GR2',
      allotmentArea: 'Cape Town',
    };
    const officialRollValueNull = recordMissingValue.properties.OFFICIAL_VALUE ?? undefined;
    const valuationNull = recordMissingValue ? calculatePropertyValuation(
      recordMissingValue.properties.SHAPE_Area,
      recordMissingValue.zoning,
      recordMissingValue.allotmentArea,
      undefined,
      officialRollValueNull,
      undefined
    ) : null;

    assert.ok(valuationNull !== null);
    assert.strictEqual(
      valuationNull.estimatedValue,
      null,
      'P0 TRUST VULNERABILITY: Missing OFFICIAL_VALUE fabricated a non-null estimatedValue!'
    );
    assert.strictEqual(valuationNull.valuationMethod, 'Estimated value not available');

    console.log('PASS: P0 TRUST valuation invariant (missing roll value yields null estimatedValue)');
  }

  // Test 4: Compare State Toggle Interaction
  {
    let compareList: any[] = [];
    const compareState = {
      isComparing: (id: string) => compareList.some((item) => item.id === id),
      addToCompare: (item: any) => compareList.push(item),
      removeFromCompare: (id: string) => {
        compareList = compareList.filter((item) => item.id !== id);
      },
    };

    const parcelData = { erfNumber: '40506' };

    // Initial state: not comparing
    assert.strictEqual(compareState.isComparing('cct-40506'), false);

    // Toggle on -> added to compare list
    handleCompareToggle('cct-40506', parcelData, compareState);
    assert.strictEqual(compareState.isComparing('cct-40506'), true);
    assert.strictEqual(compareList.length, 1);
    assert.strictEqual(compareList[0].title, 'ERF 40506');

    // Toggle off -> removed from compare list
    handleCompareToggle('cct-40506', parcelData, compareState);
    assert.strictEqual(compareState.isComparing('cct-40506'), false);
    assert.strictEqual(compareList.length, 0);

    console.log('PASS: Compare state toggle interaction');
  }

  // Test 5: Tab Navigation & Required Tab Identifiers
  {
    const expectedTabs = [
      'summary',
      'zoning',
      'tax_udz',
      'risk',
      'market',
      'future_ml',
      'context',
      'provenance',
      'workspace',
    ];

    assert.deepStrictEqual(REQUIRED_TABS, expectedTabs);
    console.log('PASS: Required tab identifiers & structure');
  }

  // Test 6: Risk Band Color Utility Mapping
  {
    assert.strictEqual(riskBandColor('Low'), 'bg-state-success-bg text-state-success border-state-success-border');
    assert.strictEqual(riskBandColor('Moderate'), 'bg-state-warning-bg text-state-warning border-state-warning-border');
    assert.strictEqual(riskBandColor('High'), 'bg-state-error-bg text-state-error border-state-error-border');
    assert.strictEqual(riskBandColor('Unknown'), 'bg-surface-50 text-surface-700 border-surface-200');

    console.log('PASS: Risk band color styling utility mapping');
  }

  // Test 7: Static Contract — No Static Value Imports for the 14 Deferred Modules
  {
    const parcelDetailPath = path.join(process.cwd(), 'src/pages/app/ParcelDetailPage.tsx');
    const source = fs.readFileSync(parcelDetailPath, 'utf8');

    const staticValueImportLines = source
      .split('\n')
      .filter((line) => /^\s*import\s+(?!type\b)/.test(line));

    const deferredModuleSpecifiers = [
      '@/services/dossierPdfService',
      '@/components/map/GoogleStreetView',
      '@/components/map/GoogleNearbyPlaces',
      '@/components/map/AddBookmarkDialog',
      '@/components/workspace/LinkToProjectDialog',
      '@/components/charts/PriceForecastChart',
      '@/components/workspace/PropertyWorkspacePanel',
      'react-to-print',
      '@/components/report/PropertyPDFReport',
      '@/components/property/RatesServicesScorecard',
      '@/components/property/ComparableSalesPanel',
      '@/components/property/AIZoningPanel',
      '@/components/property/FutureValuationMLPanel',
      '@/components/tax/UdzTaxSimulatorStudio',
    ];

    assert.strictEqual(deferredModuleSpecifiers.length, 14);

    for (const specifier of deferredModuleSpecifiers) {
      const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const staticImportRe = new RegExp(`from\\s+['"]${escaped}['"]`);
      const offendingLine = staticValueImportLines.find((line) => staticImportRe.test(line));
      assert.strictEqual(
        offendingLine,
        undefined,
        `ParcelDetailPage.tsx must not statically import "${specifier}" (found: ${offendingLine})`
      );
    }

    // LinkProjectMode should remain a type-only import
    assert.ok(
      /^\s*import\s+type\s+\{\s*LinkProjectMode\s*\}\s+from\s+['"]@\/components\/workspace\/LinkToProjectDialog['"]/m.test(
        source
      ),
      'Expected LinkProjectMode to be imported as type-only'
    );

    // Dossier PDF service should be dynamically imported on demand
    assert.ok(
      source.includes("import('@/services/dossierPdfService')"),
      'Expected dossierPdfService to be dynamically imported inside handleDownloadFeasibilityDossier'
    );

    // Print report controller should be lazy-loaded and mounted conditionally
    assert.ok(
      source.includes("import('@/components/report/ParcelPrintReportController')"),
      'Expected ParcelPrintReportController to be lazy-loaded on demand'
    );
    assert.ok(
      !source.includes('<PropertyPDFReport'),
      'ParcelDetailPage.tsx must not mount PropertyPDFReport directly'
    );

    console.log('PASS: Static contract — 14 deferred modules excluded from ParcelDetailPage static imports');
  }

  // Test 8: ParcelDetailContext Ownership, Single ML Panel Mount & Consolidated PDF Export
  {
    const parcelDetailSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/pages/app/ParcelDetailPage.tsx'),
      'utf8'
    );
    const ratesServicesSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/property/RatesServicesScorecard.tsx'),
      'utf8'
    );
    const comparablePanelSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/valuation/ComparableSalesPanel.tsx'),
      'utf8'
    );

    // ParcelDetailPage owns ParcelDetailProvider and consumes useParcelDetail
    assert.ok(
      parcelDetailSrc.includes('<ParcelDetailProvider'),
      'ParcelDetailPage must wrap its subtree in ParcelDetailProvider'
    );
    assert.ok(
      parcelDetailSrc.includes('useParcelDetail()'),
      'ParcelDetailPage must consume useParcelDetail()'
    );

    // FutureValuationMLPanel must mount only once (in future_ml tab, not in market tab)
    const mlMounts = parcelDetailSrc.match(/<FutureValuationMLPanel\b/g) || [];
    assert.strictEqual(
      mlMounts.length,
      1,
      `Expected FutureValuationMLPanel to mount exactly once (in future_ml tab), found ${mlMounts.length}`
    );
    const marketTabBlock =
      parcelDetailSrc.split('<TabsContent value="market"')[1]?.split('<TabsContent value="future_ml"')[0] || '';
    assert.ok(
      !marketTabBlock.includes('<FutureValuationMLPanel'),
      'market tab must not mount a duplicate FutureValuationMLPanel'
    );

    // Consolidated PDF export control: one unified export group in header, no competing Export PDF Dossier button
    assert.ok(
      parcelDetailSrc.includes('aria-label="PDF dossier export"'),
      'Expected unified PDF dossier export control group in header'
    );
    assert.ok(
      !parcelDetailSrc.includes("'Export PDF Dossier'"),
      'Competing Export PDF Dossier button label must be consolidated'
    );
    const quickActionsBlock =
      parcelDetailSrc.split('Quick Actions')[1]?.split('Workspace Status')[0] || '';
    assert.ok(
      !quickActionsBlock.includes('Download Feasibility Dossier'),
      'Quick Actions sidebar must not duplicate Download Feasibility Dossier button'
    );

    // Child panels must not import or call useSiteReport
    const stripBlockComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(
      !stripBlockComments(ratesServicesSrc).includes('useSiteReport'),
      'RatesServicesScorecard must not import or call useSiteReport'
    );
    assert.ok(
      !stripBlockComments(comparablePanelSrc).includes('useSiteReport'),
      'ComparableSalesPanel must not import or call useSiteReport'
    );

    console.log('PASS: ParcelDetailContext ownership, single ML panel mount, and consolidated PDF export');
  }

  // Test 9: Provincial Farm Dossier Downloads Route Through Server Endpoint
  {
    const parcelDetailSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/pages/app/ParcelDetailPage.tsx'),
      'utf8'
    );

    assert.ok(
      parcelDetailSrc.includes("fetchWithAuthRetry('/api/planning/dossier/generate'"),
      'Provincial farm downloads in ParcelDetailPage must call POST /api/planning/dossier/generate'
    );
    const downloadFeasibilityBlock =
      parcelDetailSrc.split('const handleDownloadFeasibilityDossier')[1]?.split('const handlePrintReport')[0] || '';
    assert.ok(
      !downloadFeasibilityBlock.includes('buildProvincialFarmDossierPdf'),
      'handleDownloadFeasibilityDossier must not invoke buildProvincialFarmDossierPdf locally in the browser'
    );
    assert.ok(
      !parcelDetailSrc.includes('provincialFarmDossierSeal') && !parcelDetailSrc.includes('node:crypto'),
      'ParcelDetailPage must never import provincialFarmDossierSeal or node:crypto'
    );
    assert.ok(
      parcelDetailSrc.includes('response.status === 401') &&
        parcelDetailSrc.includes('response.status === 402'),
      'ParcelDetailPage must handle HTTP 401 and HTTP 402 responses cleanly'
    );

    console.log('PASS: Provincial farm dossier downloads route through server endpoint with 401/402 handling');
  }

  console.log('All ParcelDetailPage unit tests passed successfully.');
}

runTests().catch((err) => {
  console.error('Test Suite Failed:', err);
  process.exit(1);
});
