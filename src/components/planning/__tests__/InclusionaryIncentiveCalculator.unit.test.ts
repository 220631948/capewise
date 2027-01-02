/**
 * ============================================================
 * FILE: src/components/planning/__tests__/InclusionaryIncentiveCalculator.unit.test.ts
 * PURPOSE:
 *   Static contract and design-token hygiene tests for
 *   InclusionaryIncentiveCalculator and its ParcelDetailPage /
 *   ParcelPlanningTab integrations.
 *
 * RESPONSIBILITIES:
 *   - Verify InclusionaryIncentiveCalculator is lazy-loaded via React.lazy
 *     in ParcelDetailPage.tsx (no static value import)
 *   - Verify ParcelPlanningTab.tsx exposes a compact link to ?tab=inclusionary
 *   - Verify InclusionaryIncentiveCalculator.tsx uses only semantic CSS tokens
 *     (zero raw hex colors, zero slate/zinc utilities, zero legacy surface-* refs)
 *   - Verify required fail-closed Unavailable copy and statutory / draft policy
 *     provenance labels are present
 *
 * ARCHITECTURE ROLE:
 *   Automated unit & contract test executed by `npx tsx --test` and
 *   `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

describe('InclusionaryIncentiveCalculator integration and token contracts', () => {
  const calcSource = fs.readFileSync(
    path.join(ROOT, 'src/components/planning/InclusionaryIncentiveCalculator.tsx'),
    'utf8'
  );
  const parcelDetailSource = fs.readFileSync(
    path.join(ROOT, 'src/pages/app/ParcelDetailPage.tsx'),
    'utf8'
  );
  const planningTabSource = fs.readFileSync(
    path.join(ROOT, 'src/components/planning/ParcelPlanningTab.tsx'),
    'utf8'
  );

  it('lazy-loads InclusionaryIncentiveCalculator in ParcelDetailPage.tsx without static value imports', () => {
    const staticValueImports = parcelDetailSource
      .split('\n')
      .filter((line) => /^\s*import\s+(?!type\b)/.test(line));
    const staticCalcImport = staticValueImports.find((line) =>
      line.includes('InclusionaryIncentiveCalculator')
    );
    assert.equal(
      staticCalcImport,
      undefined,
      'ParcelDetailPage.tsx must not statically import InclusionaryIncentiveCalculator'
    );
    assert.ok(
      parcelDetailSource.includes("import('@/components/planning/InclusionaryIncentiveCalculator')"),
      'Expected React.lazy dynamic import of InclusionaryIncentiveCalculator'
    );
    assert.ok(
      parcelDetailSource.includes("id: 'inclusionary'"),
      'Expected inclusionary tab entry in ParcelDetailPage tabs'
    );
    assert.ok(
      parcelDetailSource.includes('<TabsContent value="inclusionary"'),
      'Expected inclusionary TabsContent panel in ParcelDetailPage'
    );
  });

  it('exposes a compact link to the inclusionary calculator from ParcelPlanningTab.tsx', () => {
    assert.ok(
      planningTabSource.includes('?tab=inclusionary'),
      'Expected ParcelPlanningTab.tsx to deep-link to ?tab=inclusionary'
    );
    assert.ok(
      planningTabSource.includes('Inclusionary &amp; SHRZ Incentive Calculator'),
      'Expected compact calculator callout label in ParcelPlanningTab.tsx'
    );
  });

  it('uses only semantic CSS tokens with no raw hex, slate/zinc, or legacy surface-* classes', () => {
    // Strip leading FILE header block comment before scanning code/JSX
    const codeBody = calcSource.replace(/^\/\*[\s\S]*?\*\//, '');
    assert.equal(
      /#[0-9a-fA-F]{3,8}\b/.test(codeBody),
      false,
      'InclusionaryIncentiveCalculator.tsx must not contain raw hex colors'
    );
    assert.equal(
      /\b(?:slate|zinc)-\d{2,3}\b/.test(codeBody),
      false,
      'InclusionaryIncentiveCalculator.tsx must not use slate-* or zinc-* classes'
    );
    assert.equal(
      /\bsurface-\d{2,3}\b/.test(codeBody),
      false,
      'InclusionaryIncentiveCalculator.tsx must not use legacy surface-* classes'
    );
    assert.ok(codeBody.includes('bg-canvas'));
    assert.ok(codeBody.includes('bg-elevated'));
    assert.ok(codeBody.includes('text-fg-primary'));
    assert.ok(codeBody.includes('border-border-default'));
  });

  it('surfaces fail-closed Unavailable state, draft policy labels, statutory provenance, and hardened conversion rail', () => {
    const railSource = fs.readFileSync(
      path.join(ROOT, 'src/components/planning/InclusionaryConversionRail.tsx'),
      'utf8'
    );
    assert.ok(calcSource.includes('Unavailable'));
    assert.ok(calcSource.includes('Draft Policy Modeling Assumptions'));
    assert.ok(calcSource.includes('MPBL Item 139'));
    assert.ok(calcSource.includes('Section 13quat(3A)(a)'));
    assert.ok(calcSource.includes('Section 13quat(3)(a)'));
    assert.ok(calcSource.includes('Social Housing Restructuring Zone (SHRZ)'));
    assert.ok(calcSource.includes('Indicative approximate boundary'));
    assert.ok(calcSource.includes('InclusionaryConversionRail'));
    assert.ok(railSource.includes('shrzVerificationStatus'));
    assert.ok(railSource.includes('shrzGazetteNotice'));
    assert.ok(railSource.includes('s13quatLowCostEligible'));
    assert.ok(railSource.includes('s13quatScheduleApplied'));
    assert.ok(railSource.includes('zoningEligible'));
    assert.ok(railSource.includes('Pre-Checkout Statutory Verification Summary'));
    assert.equal(
      railSource.replace(/^\/\*[\s\S]*?\*\//, '').includes('shrzEligible'),
      false,
      'InclusionaryConversionRail must not forward unverified boolean shrzEligible'
    );
  });
});
