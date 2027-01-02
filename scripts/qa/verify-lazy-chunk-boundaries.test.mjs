/**
 * ============================================================
 * FILE: scripts/qa/verify-lazy-chunk-boundaries.test.mjs
 * PURPOSE:
 *   Positive- and negative-control unit tests for
 *   scripts/qa/verify-lazy-chunk-boundaries.mjs.
 *
 * RESPONSIBILITIES:
 *   - Verify extractStaticImports captures minified static imports and
 *     ignores dynamic import() and __vite__mapDeps preload lists
 *   - Verify isStubReexportChunk distinguishes Rolldown re-export stubs
 *     from real component chunks
 *   - Verify verifyDistAssets passes on a clean build graph and fails on
 *     collapsed stubs, direct forbidden imports, and transitive leaks
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  extractStaticImports,
  isEsModuleWorkerChunk,
  isStubReexportChunk,
  verifyDistAssets,
} from './verify-lazy-chunk-boundaries.mjs';

function withTempAssets(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'capewise-lazy-chunks-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(dir, name), content, 'utf8');
    }
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makeCleanAssets() {
  return {
    'index-IDX111.js':
      'const __vite__mapDeps=["assets/Landing-LD1.js","assets/vendor-motion-VM1.js"];' +
      'import{a as r}from"./vendor-react-RRR.js";' +
      'export const App=()=>import("./Landing-LD1.js");',
    'Landing-LD1.js':
      'import{m}from"./vendor-motion-VM1.js";export function LandingPage(){return m("div")}',
    'CustomerSolutionsSection-CSS1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function CustomerSolutionsSection(){return r("section",null,import("./ParcelSchematicPreview-PSP1.js"))}',
    'ParcelSchematicPreview-PSP1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function ParcelSchematicPreview(){return r("svg")}',
    'vendor-motion-VM1.js': 'export const m=(t)=>t;',
    'MapPage-MMM111.js':
      'const __vite__mapDeps=["assets/geoExport-G1.js","assets/geminiService-G2.js"];' +
      'import{a as r}from"./vendor-react-RRR.js";' +
      'export const MapPage=()=>import("./SpatialCommandBar-S1.js");',
    'RightDetailDrawer-AAA111.js':
      'const __vite__mapDeps=["assets/vendor-pdf-PPP.js","assets/CartesianChart-CCC.js","assets/AddDealDialog-A1.js"];' +
      'import{a as r}from"./vendor-react-RRR.js";' +
      'export const RightDetailDrawer=()=>import("./PropertyTab-P1.js");',
    'PropertyTab-P1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function PropertyTab(){return r("div",null,"overview")}',
    'PlanningTab-P2.js':
      'import{a as r}from"./vendor-react-RRR.js";export function PlanningTab(){const dl=()=>import("./dossierPdfService-D1.js");return r("div",null,dl)}',
    'ValuationTab-V1.js':
      'import{a as r}from"./CartesianChart-CCC.js";export function ValuationTab(){return r("div",null,"val")}',
    'EnvironmentTab-E1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function EnvironmentTab(){return r("div",null,"env")}',
    'DealsTab-D1.js':
      'import{a as u}from"./UdzTaxSimulatorStudio-U1.js";export function DealsTab(){return u()}',
    'RecentActivityPanel-R1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function RecentActivityPanel(){return r("div",null,"act")}',
    'SiteMeasurementHUD-SM1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function SiteMeasurementHUD(){return r("div",null,"measure")}',
    'ArcGisSpatialGeoprocessingHUD-AG1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function ArcGisSpatialGeoprocessingHUD(){return r("div",null,"geoproc")}',
    'SpatialCommandBar-S1.js':
      'import{g}from"./geminiService-G2.js";export function SpatialCommandBar(){return g()}',
    'RailBookmarksPanel-RB1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function RailBookmarksPanel(){return r("div",null,"bookmarks")}',
    'RailProjectsPanel-RP1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function RailProjectsPanel(){return r("div",null,"projects")}',
    'SectionalUnitsTab-SU1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function SectionalUnitsTab(){return r("div",null,"units")}',
    'MultiParcelPortfolioSummary-MP1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function MultiParcelPortfolioSummary(){return r("div",null,"portfolio")}',
    'AddDealDialog-A1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function AddDealDialog(){return r("div",null,"deal")}',
    'CommercialSnapshotCheckoutModal-CS1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function CommercialSnapshotCheckoutModal(){return r("div",null,"checkout")}',
    'AnnotationEditor-AE1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function AnnotationEditor(){return r("div",null,"editor")}',
    'AnnotationCard-AC1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function AnnotationCard(){return r("div",null,"card")}',
    'RatesCalculatorPage-RCP1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function RatesCalculatorPage(){return r("div",null,"rates")}',
    'StrScreenerPage-STR1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function StrScreenerPage(){return r("div",null,"str")}',
    'WaterResilienceScreenerPage-WRS1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function WaterResilienceScreenerPage(){return r("div",null,"water")}',
    'MicroDeveloperScreenerPage-MDS1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function MicroDeveloperScreenerPage(){return r("div",null,"micro-dev")}',
    'SelectionWorkbench-SW1.js':
      'import{a as r}from"./vendor-react-RRR.js";export function SelectionWorkbench(){const fb=()=>import("./locationQueryService-LQ1.js");return r("div",null,fb)}',
    'locationQueryService-LQ1.js':
      'import{point as p}from"./vendor-turf-T1.js";export const evaluateIndexedLocationQuery=()=>p([18,-33]);',
    'locationQueryWorker-W1.js':
      'const loadBuf=()=>import("./esm-buf1.js");const loadDiff=()=>import("./esm-diff1.js");self.onmessage=()=>[loadBuf,loadDiff];',
    'esm-buf1.js': 'export default function BufferOp(){return null;}',
    'esm-diff1.js': 'export default function SweepEvent(){return null;}',
    'dossierPdfService-D1.js':
      'import{PDFDocument as p}from"./vendor-pdf-PPP.js";export const build=()=>p.create();',
    'geoExport-G1.js': 'export const exportDxf=()=>"dxf";',
    'geminiService-G2.js': 'export const g=()=>"ai";',
    'vendor-react-RRR.js': 'export const a=(t)=>t;',
    'vendor-pdf-PPP.js': 'export const PDFDocument={create:()=>null};',
    'vendor-turf-T1.js': 'export const point=(c)=>c;',
    'CartesianChart-CCC.js': 'export const a=(t)=>t;',
    'UdzTaxSimulatorStudio-U1.js': 'export const a=()=>null;',
  };
}

describe('verify-lazy-chunk-boundaries', () => {
  test('extractStaticImports captures minified static imports and ignores dynamic imports', () => {
    const code =
      'const __vite__mapDeps=["assets/vendor-pdf-AAA.js"];' +
      'import{a as b}from"./vendor-react-123.js";' +
      'import c from"./MapPage-456.js";' +
      'import"./side-effect-789.js";' +
      'const lazy=()=>import("./PlanningTab-999.js");';

    const imports = extractStaticImports(code).sort();
    assert.deepStrictEqual(imports, [
      'MapPage-456.js',
      'side-effect-789.js',
      'vendor-react-123.js',
    ]);
  });

  test('isStubReexportChunk flags Rolldown re-export stubs and accepts real chunks', () => {
    assert.strictEqual(
      isStubReexportChunk('import{t as o}from"./RightDetailDrawer-CL2Jg_u6.js";export{o as DealsTab};'),
      true,
    );
    assert.strictEqual(
      isStubReexportChunk('import{u as i}from"./MapPage-6IqGe4kr.js";export{i as RecentActivityPanel};'),
      true,
    );
    assert.strictEqual(
      isStubReexportChunk('import{a as r}from"./vendor-react-1.js";export function DealsTab(){return r("div")}'),
      false,
    );
  });

  test('verifyDistAssets passes when all lazy chunks are standalone and heavy deps are excluded', () => {
    const result = withTempAssets(makeCleanAssets(), (dir) => verifyDistAssets(dir));
    assert.strictEqual(result.ok, true, `Unexpected violations: ${result.violations.join('\n')}`);
    assert.strictEqual(result.violations.length, 0);
  });

  test('verifyDistAssets fails when a lazy tab collapses into a re-export stub', () => {
    const assets = makeCleanAssets();
    assets['DealsTab-D1.js'] = 'import{t as o}from"./RightDetailDrawer-AAA111.js";export{o as DealsTab};';

    const result = withTempAssets(assets, (dir) => verifyDistAssets(dir));
    assert.strictEqual(result.ok, false);
    assert.ok(
      result.violations.some((v) => v.includes('DealsTab-D1.js') && v.includes('re-export stub')),
      `Expected stub violation, got: ${result.violations.join('\n')}`,
    );
  });

  test('verifyDistAssets fails when RightDetailDrawer transitively statically imports CartesianChart', () => {
    const assets = makeCleanAssets();
    assets['LineChart-L1.js'] = 'import{a}from"./CartesianChart-CCC.js";export const LineChart=a;';
    assets['RightDetailDrawer-AAA111.js'] =
      'import{LineChart as l}from"./LineChart-L1.js";export const RightDetailDrawer=()=>l;';

    const result = withTempAssets(assets, (dir) => verifyDistAssets(dir));
    assert.strictEqual(result.ok, false);
    assert.ok(
      result.violations.some((v) => v.includes('RightDetailDrawer') && v.includes('CartesianChart-CCC.js')),
      `Expected transitive CartesianChart leak violation, got: ${result.violations.join('\n')}`,
    );
  });

  test('verifyDistAssets fails when PlanningTab statically imports vendor-pdf', () => {
    const assets = makeCleanAssets();
    assets['PlanningTab-P2.js'] =
      'import{build}from"./dossierPdfService-D1.js";export function PlanningTab(){return build()}';

    const result = withTempAssets(assets, (dir) => verifyDistAssets(dir));
    assert.strictEqual(result.ok, false);
    assert.ok(
      result.violations.some((v) => v.includes('PlanningTab-P2.js') && v.includes('vendor-pdf-PPP.js')),
      `Expected PlanningTab vendor-pdf leak violation, got: ${result.violations.join('\n')}`,
    );
  });

  test('verifyDistAssets fails when MapPage transitively statically imports geoExport or geminiService', () => {
    const assets = makeCleanAssets();
    assets['MapPage-MMM111.js'] =
      'import{exportDxf}from"./geoExport-G1.js";import{SpatialCommandBar}from"./SpatialCommandBar-S1.js";export const MapPage=()=>[exportDxf,SpatialCommandBar];';

    const result = withTempAssets(assets, (dir) => verifyDistAssets(dir));
    assert.strictEqual(result.ok, false);
    assert.ok(
      result.violations.some((v) => v.includes('MapPage-MMM111.js') && v.includes('geoExport-G1.js')),
      `Expected MapPage geoExport leak violation, got: ${result.violations.join('\n')}`,
    );
    assert.ok(
      result.violations.some((v) => v.includes('MapPage-MMM111.js') && v.includes('geminiService-G2.js')),
      `Expected MapPage geminiService leak violation, got: ${result.violations.join('\n')}`,
    );
  });

  test('verifyDistAssets fails when RightDetailDrawer statically imports deferred modals or annotation cards', () => {
    const assets = makeCleanAssets();
    assets['RightDetailDrawer-AAA111.js'] =
      'import{AddDealDialog}from"./AddDealDialog-A1.js";' +
      'import{CommercialSnapshotCheckoutModal}from"./CommercialSnapshotCheckoutModal-CS1.js";' +
      'import{AnnotationEditor}from"./AnnotationEditor-AE1.js";' +
      'import{AnnotationCard}from"./AnnotationCard-AC1.js";' +
      'export const RightDetailDrawer=()=>[AddDealDialog,CommercialSnapshotCheckoutModal,AnnotationEditor,AnnotationCard];';

    const result = withTempAssets(assets, (dir) => verifyDistAssets(dir));
    assert.strictEqual(result.ok, false);
    for (const forbidden of ['AddDealDialog-A1.js', 'CommercialSnapshotCheckoutModal-CS1.js', 'AnnotationEditor-AE1.js', 'AnnotationCard-AC1.js']) {
      assert.ok(
        result.violations.some((v) => v.includes('RightDetailDrawer-AAA111.js') && v.includes(forbidden)),
        `Expected RightDetailDrawer ${forbidden} leak violation, got: ${result.violations.join('\n')}`,
      );
    }
  });

  test('verifyDistAssets fails when PlanningTab statically imports non-default PermitWise sub-tabs', () => {
    for (const subTab of ['DepartureDeltaSimulator', 'OpportunityScoreCard', 'Planning3DMassingView']) {
      const assets = makeCleanAssets();
      assets[`${subTab}-S1.js`] = `export function ${subTab}(){return null}`;
      assets['PlanningTab-P2.js'] =
        `import{${subTab} as s}from"./${subTab}-S1.js";export function PlanningTab(){return s()}`;

      const result = withTempAssets(assets, (dir) => verifyDistAssets(dir));
      assert.strictEqual(result.ok, false, `Expected failure when PlanningTab statically imports ${subTab}`);
      assert.ok(
        result.violations.some((v) => v.includes('PlanningTab-P2.js') && v.includes(`${subTab}-S1.js`)),
        `Expected PlanningTab ${subTab} leak violation, got: ${result.violations.join('\n')}`,
      );
    }
  });

  test('verifyDistAssets fails when index entry chunk statically imports vendor-motion', () => {
    const assets = makeCleanAssets();
    assets['index-IDX111.js'] =
      'import{m}from"./vendor-motion-VM1.js";export const App=()=>m("div");';

    const result = withTempAssets(assets, (dir) => verifyDistAssets(dir));
    assert.strictEqual(result.ok, false);
    assert.ok(
      result.violations.some((v) => v.includes('index-IDX111.js') && v.includes('vendor-motion-VM1.js')),
      `Expected index vendor-motion leak violation, got: ${result.violations.join('\n')}`,
    );
  });

  test('verifyDistAssets fails when RatesCalculatorPage statically imports vendor-turf', () => {
    const assets = makeCleanAssets();
    assets['SpatialComputationService-S1.js'] =
      'import{point as p}from"./vendor-turf-T1.js";export const coct=()=>p([18,-33]);';
    assets['RatesCalculatorPage-RCP1.js'] =
      'import{coct as c}from"./SpatialComputationService-S1.js";export function RatesCalculatorPage(){return c()}';

    const result = withTempAssets(assets, (dir) => verifyDistAssets(dir));
    assert.strictEqual(result.ok, false);
    assert.ok(
      result.violations.some(
        (v) => v.includes('RatesCalculatorPage-RCP1.js') && v.includes('vendor-turf-T1.js'),
      ),
      `Expected RatesCalculatorPage vendor-turf leak violation, got: ${result.violations.join('\n')}`,
    );
  });

  test('verifyDistAssets fails when Landing, CustomerSolutionsSection, or ParcelSchematicPreview statically imports vendor-turf or SpatialComputationService', () => {
    const targets = [
      { file: 'Landing-LD1.js', label: 'Landing' },
      { file: 'CustomerSolutionsSection-CSS1.js', label: 'CustomerSolutionsSection' },
      { file: 'ParcelSchematicPreview-PSP1.js', label: 'ParcelSchematicPreview' },
    ];

    for (const target of targets) {
      const assets = makeCleanAssets();
      assets['SpatialComputationService-S1.js'] =
        'import{point as p}from"./vendor-turf-T1.js";export const coct=()=>p([18,-33]);';
      assets[target.file] =
        'import{coct as c}from"./SpatialComputationService-S1.js";export function Component(){return c()}';

      const result = withTempAssets(assets, (dir) => verifyDistAssets(dir));
      assert.strictEqual(result.ok, false, `Expected failure for ${target.label}`);
      assert.ok(
        result.violations.some(
          (v) => v.includes(target.file) && v.includes('vendor-turf-T1.js'),
        ),
        `Expected ${target.label} vendor-turf leak violation, got: ${result.violations.join('\n')}`,
      );
      assert.ok(
        result.violations.some(
          (v) => v.includes(target.file) && v.includes('SpatialComputationService-S1.js'),
        ),
        `Expected ${target.label} SpatialComputationService leak violation, got: ${result.violations.join('\n')}`,
      );
    }
  });

  test('verifyDistAssets fails when StrScreenerPage statically imports vendor-turf or SpatialComputationService', () => {
    const assets = makeCleanAssets();
    assets['SpatialComputationService-S1.js'] =
      'import{point as p}from"./vendor-turf-T1.js";export const coct=()=>p([18,-33]);';
    assets['StrScreenerPage-STR1.js'] =
      'import{coct as c}from"./SpatialComputationService-S1.js";export function StrScreenerPage(){return c()}';

    const result = withTempAssets(assets, (dir) => verifyDistAssets(dir));
    assert.strictEqual(result.ok, false, 'Expected failure for StrScreenerPage');
    assert.ok(
      result.violations.some(
        (v) => v.includes('StrScreenerPage-STR1.js') && v.includes('vendor-turf-T1.js'),
      ),
      `Expected StrScreenerPage vendor-turf leak violation, got: ${result.violations.join('\n')}`,
    );
    assert.ok(
      result.violations.some(
        (v) => v.includes('StrScreenerPage-STR1.js') && v.includes('SpatialComputationService-S1.js'),
      ),
      `Expected StrScreenerPage SpatialComputationService leak violation, got: ${result.violations.join('\n')}`,
    );
  });

  test('verifyDistAssets fails when WaterResilienceScreenerPage statically imports vendor-turf or SpatialComputationService', () => {
    const assets = makeCleanAssets();
    assets['SpatialComputationService-S1.js'] =
      'import{point as p}from"./vendor-turf-T1.js";export const coct=()=>p([18,-33]);';
    assets['WaterResilienceScreenerPage-WRS1.js'] =
      'import{coct as c}from"./SpatialComputationService-S1.js";export function WaterResilienceScreenerPage(){return c()}';

    const result = withTempAssets(assets, (dir) => verifyDistAssets(dir));
    assert.strictEqual(result.ok, false, 'Expected failure for WaterResilienceScreenerPage');
    assert.ok(
      result.violations.some(
        (v) => v.includes('WaterResilienceScreenerPage-WRS1.js') && v.includes('vendor-turf-T1.js'),
      ),
      `Expected WaterResilienceScreenerPage vendor-turf leak violation, got: ${result.violations.join('\n')}`,
    );
    assert.ok(
      result.violations.some(
        (v) => v.includes('WaterResilienceScreenerPage-WRS1.js') && v.includes('SpatialComputationService-S1.js'),
      ),
      `Expected WaterResilienceScreenerPage SpatialComputationService leak violation, got: ${result.violations.join('\n')}`,
    );
  });

  test('verifyDistAssets fails when MicroDeveloperScreenerPage statically imports vendor-turf or vendor-motion', () => {
    const turfAssets = makeCleanAssets();
    turfAssets['OpportunityScoringService-OSS1.js'] =
      'import{point as p}from"./vendor-turf-T1.js";export const calc=()=>p([18,-33]);';
    turfAssets['MicroDeveloperScreenerPage-MDS1.js'] =
      'import{calc as c}from"./OpportunityScoringService-OSS1.js";export function MicroDeveloperScreenerPage(){return c()}';

    const turfResult = withTempAssets(turfAssets, (dir) => verifyDistAssets(dir));
    assert.strictEqual(turfResult.ok, false, 'Expected failure when MicroDeveloperScreenerPage leaks vendor-turf');
    assert.ok(
      turfResult.violations.some(
        (v) => v.includes('MicroDeveloperScreenerPage-MDS1.js') && v.includes('vendor-turf-T1.js'),
      ),
      `Expected MicroDeveloperScreenerPage vendor-turf leak violation, got: ${turfResult.violations.join('\n')}`,
    );

    const motionAssets = makeCleanAssets();
    motionAssets['PricingSection-PS1.js'] =
      'import{m}from"./vendor-motion-VM1.js";export const formatMonthlyZar=()=>m("R299");';
    motionAssets['MicroDeveloperScreenerPage-MDS1.js'] =
      'import{formatMonthlyZar as f}from"./PricingSection-PS1.js";export function MicroDeveloperScreenerPage(){return f()}';

    const motionResult = withTempAssets(motionAssets, (dir) => verifyDistAssets(dir));
    assert.strictEqual(motionResult.ok, false, 'Expected failure when MicroDeveloperScreenerPage leaks vendor-motion');
    assert.ok(
      motionResult.violations.some(
        (v) => v.includes('MicroDeveloperScreenerPage-MDS1.js') && v.includes('vendor-motion-VM1.js'),
      ),
      `Expected MicroDeveloperScreenerPage vendor-motion leak violation, got: ${motionResult.violations.join('\n')}`,
    );
  });

  test('isEsModuleWorkerChunk distinguishes ES module workers from IIFE workers', () => {
    assert.strictEqual(
      isEsModuleWorkerChunk('const load=()=>import("./lazy-1.js");self.onmessage=()=>load();'),
      true,
    );
    assert.strictEqual(
      isEsModuleWorkerChunk('(function(){"use strict";self.onmessage=()=>{}})();'),
      false,
    );
    assert.strictEqual(
      isEsModuleWorkerChunk('!function(){self.onmessage=()=>{}}();'),
      false,
    );
  });

  test('verifyDistAssets fails when SelectionWorkbench directly statically imports vendor-turf or locationQueryService', () => {
    const assets = makeCleanAssets();
    assets['SelectionWorkbench-SW1.js'] =
      'import{point as p}from"./vendor-turf-T1.js";import{evaluateIndexedLocationQuery as e}from"./locationQueryService-LQ1.js";export function SelectionWorkbench(){return [p,e]}';

    const result = withTempAssets(assets, (dir) => verifyDistAssets(dir));
    assert.strictEqual(result.ok, false);
    assert.ok(
      result.violations.some(
        (v) => v.includes('SelectionWorkbench-SW1.js') && v.includes('vendor-turf-T1.js'),
      ),
      `Expected SelectionWorkbench vendor-turf leak violation, got: ${result.violations.join('\n')}`,
    );
    assert.ok(
      result.violations.some(
        (v) => v.includes('SelectionWorkbench-SW1.js') && v.includes('locationQueryService-LQ1.js'),
      ),
      `Expected SelectionWorkbench locationQueryService leak violation, got: ${result.violations.join('\n')}`,
    );
  });

  test('verifyDistAssets fails when locationQueryWorker is an IIFE or eagerly bundles BufferOp or SweepEvent', () => {
    const iifeAssets = makeCleanAssets();
    iifeAssets['locationQueryWorker-W1.js'] =
      '(function(){function BufferOp(){}function SweepEvent(){}self.onmessage=()=>[BufferOp,SweepEvent]})();';

    const result = withTempAssets(iifeAssets, (dir) => verifyDistAssets(dir));
    assert.strictEqual(result.ok, false);
    assert.ok(
      result.violations.some((v) => v.includes('locationQueryWorker-W1.js') && v.includes('ES module')),
      `Expected ES module violation, got: ${result.violations.join('\n')}`,
    );
    assert.ok(
      result.violations.some((v) => v.includes('locationQueryWorker-W1.js') && v.includes('BufferOp')),
      `Expected BufferOp violation, got: ${result.violations.join('\n')}`,
    );
    assert.ok(
      result.violations.some((v) => v.includes('locationQueryWorker-W1.js') && v.includes('SweepEvent')),
      `Expected SweepEvent violation, got: ${result.violations.join('\n')}`,
    );
  });
});
