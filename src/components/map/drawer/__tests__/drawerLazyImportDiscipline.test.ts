/**
 * ============================================================
 * FILE: src/components/map/drawer/__tests__/drawerLazyImportDiscipline.test.ts
 * PURPOSE:
 *   Static-import regression guard ensuring lazy chunk boundaries remain
 *   intact for RightDetailDrawer tabs, RecentActivityPanel, and
 *   dossierPdfService (pdf-lib).
 *
 * RESPONSIBILITIES:
 *   - Guard that RightDetailDrawer.tsx and DrawerShell.tsx import shell
 *     primitives directly and do not statically import lazy tab modules
 *   - Guard that no shipped source file under src/ statically imports
 *     RecentActivityPanel (callers must use RecentActivityUtils)
 *   - Guard that no shipped source file under src/ statically imports
 *     dossierPdfService and that FeasibilityDossierExportModal loads it
 *     dynamically
 *   - Guard that ParcelPlanningTab.tsx does not statically import non-default
 *     PermitWise sub-tabs (DepartureDeltaSimulator, OpportunityScoreCard,
 *     Planning3DMassingView)
 *
 * ARCHITECTURE ROLE:
 *   Quality-regression suite member, executed by `npm run test:quality`
 *   alongside src/utils/__tests__/turfImportDiscipline.test.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *
 * DATA FLOW:
 *   Input:  Source files under src/
 *   Output: Assertion failures if any static import bypasses a lazy boundary
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = process.cwd();
const SRC_ROOT = path.resolve(REPO_ROOT, 'src');

/** Strip block and line comments so prose in FILE: headers never triggers matches. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** Extract all static import/export `from '...'` specifiers from TypeScript source. */
function extractStaticFromSpecifiers(source: string): string[] {
  const code = stripComments(source);
  const specifiers: string[] = [];
  const regex = /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(code)) !== null) {
    specifiers.push(match[1]);
  }
  return specifiers;
}

/** Walk all non-test .ts/.tsx files under src/. */
function listShippedSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '__tests__') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listShippedSourceFiles(full));
      continue;
    }
    if (!/\.(ts|tsx)$/.test(entry.name)) continue;
    if (/\.test\.(ts|tsx)$/.test(entry.name)) continue;
    results.push(full);
  }
  return results;
}

function relPath(fullPath: string): string {
  return path.relative(REPO_ROOT, fullPath).split(path.sep).join('/');
}

describe('Drawer, Activity Panel & PDF Lazy-Import Discipline', () => {
  test('2. RightDetailDrawer.tsx and DrawerShell.tsx bypass the drawer barrel, lazy tab modules, and conditional modals/modes', () => {
    const shellFiles = [
      'src/components/map/RightDetailDrawer.tsx',
      'src/components/map/drawer/DrawerShell.tsx',
    ];
    const forbiddenPatterns = [
      /^@\/components\/map\/drawer$/,
      /^@\/components\/map\/drawer\/index$/,
      /^\.\/index$/,
      /(?:^|\/)(PropertyTab|ValuationTab|PlanningTab|EnvironmentTab|DealsTab|SectionalUnitsTab|MultiParcelPortfolioSummary|AddDealDialog|CommercialSnapshotCheckoutModal|AnnotationEditor|AnnotationCard)$/,
    ];

    const offenders: string[] = [];
    for (const file of shellFiles) {
      const text = fs.readFileSync(path.resolve(REPO_ROOT, file), 'utf8');
      const specifiers = extractStaticFromSpecifiers(text);
      for (const spec of specifiers) {
        if (forbiddenPatterns.some((re) => re.test(spec))) {
          offenders.push(`${file} -> ${spec}`);
        }
      }
      // Also guard inline `typeof import('@/components/map/drawer')` barrel references.
      const code = stripComments(text);
      if (/import\(\s*['"]@\/components\/map\/drawer['"]\s*\)/.test(code)) {
        offenders.push(`${file} -> inline import('@/components/map/drawer')`);
      }
    }

    assert.deepStrictEqual(
      offenders,
      [],
      `Drawer shell files must import target modules directly without pulling lazy tabs, modals, or secondary modes: ${offenders.join(', ')}`,
    );
  });

  test('2b. MapToolsZone.tsx, MapSearchZone.tsx, and MapPage.tsx keep conditional panels, HUDs, and export helpers lazy', () => {
    const guardedFiles: Array<{ file: string; forbidden: RegExp[] }> = [
      {
        file: 'src/pages/app/map/MapToolsZone.tsx',
        forbidden: [/(?:^|\/)(SiteMeasurementHUD|ArcGisSpatialGeoprocessingHUD)$/],
      },
      {
        file: 'src/pages/app/map/MapSearchZone.tsx',
        forbidden: [/(?:^|\/)SpatialCommandBar$/],
      },
      {
        file: 'src/pages/app/MapPage.tsx',
        forbidden: [/(?:^|\/)(RailBookmarksPanel|RailProjectsPanel|liveLayerExport|geoExport|geminiService)$/],
      },
    ];

    const offenders: string[] = [];
    for (const { file, forbidden } of guardedFiles) {
      const text = fs.readFileSync(path.resolve(REPO_ROOT, file), 'utf8');
      const specifiers = extractStaticFromSpecifiers(text);
      for (const spec of specifiers) {
        if (forbidden.some((re) => re.test(spec))) {
          offenders.push(`${file} -> ${spec}`);
        }
      }
    }

    assert.deepStrictEqual(
      offenders,
      [],
      `Map workspace files must not statically import deferred panels, HUDs, or export helpers: ${offenders.join(', ')}`,
    );
  });

  test('3. no shipped source file statically imports RecentActivityPanel', () => {
    const offenders: string[] = [];
    for (const full of listShippedSourceFiles(SRC_ROOT)) {
      const specifiers = extractStaticFromSpecifiers(fs.readFileSync(full, 'utf8'));
      for (const spec of specifiers) {
        if (/(?:^|\/)RecentActivityPanel$/.test(spec)) {
          offenders.push(`${relPath(full)} -> ${spec}`);
        }
      }
    }

    assert.deepStrictEqual(
      offenders,
      [],
      `Use RecentActivityUtils instead of statically importing RecentActivityPanel: ${offenders.join(', ')}`,
    );
  });

  test('4. FeasibilityDossierExportModal loads dossierPdfService dynamically and no shipped file imports it statically', () => {
    const offenders: string[] = [];
    for (const full of listShippedSourceFiles(SRC_ROOT)) {
      const specifiers = extractStaticFromSpecifiers(fs.readFileSync(full, 'utf8'));
      for (const spec of specifiers) {
        if (/(?:^|\/)dossierPdfService$/.test(spec)) {
          offenders.push(`${relPath(full)} -> ${spec}`);
        }
      }
    }

    assert.deepStrictEqual(
      offenders,
      [],
      `Shipped source files must not statically import dossierPdfService (keeps pdf-lib deferred): ${offenders.join(', ')}`,
    );

    const modalFile = path.join(
      SRC_ROOT,
      'components/planning/permitwise/FeasibilityDossierExportModal.tsx',
    );
    const modalCode = stripComments(fs.readFileSync(modalFile, 'utf8'));
    assert.match(
      modalCode,
      /await\s+import\(\s*['"]@\/services\/dossierPdfService['"]\s*\)/,
      'FeasibilityDossierExportModal.tsx must dynamically import @/services/dossierPdfService during PDF download',
    );
  });

  test('5. ParcelPlanningTab.tsx does not statically import non-default PermitWise sub-tabs', () => {
    const planningTabFile = path.join(SRC_ROOT, 'components/planning/ParcelPlanningTab.tsx');
    const source = fs.readFileSync(planningTabFile, 'utf8');
    const specifiers = extractStaticFromSpecifiers(source);
    const forbiddenSubTabs = [
      'DepartureDeltaSimulator',
      'OpportunityScoreCard',
      'Planning3DMassingView',
    ];
    const forbiddenPattern = new RegExp(`(?:^|/)(${forbiddenSubTabs.join('|')})$`);

    const offenders = specifiers
      .filter((spec) => forbiddenPattern.test(spec))
      .map((spec) => `src/components/planning/ParcelPlanningTab.tsx -> ${spec}`);

    assert.deepStrictEqual(
      offenders,
      [],
      `ParcelPlanningTab.tsx must lazy-load non-default PermitWise sub-tabs instead of statically importing them: ${offenders.join(', ')}`,
    );

    const code = stripComments(source);
    for (const subTab of forbiddenSubTabs) {
      assert.match(
        code,
        new RegExp(`import\\(\\s*['"]\\.\\/permitwise\\/${subTab}['"]\\s*\\)`),
        `ParcelPlanningTab.tsx must dynamically import ./permitwise/${subTab}`,
      );
    }
  });
});
