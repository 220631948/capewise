/**
 * ============================================================
 * FILE: src/components/planning/__tests__/Section82Integration.unit.test.tsx
 * PURPOSE:
 *   Integration unit tests verifying lazy-loaded Section82NoticeDrawer
 *   wiring in ParcelPlanningTab and RezoningWizard:
 *   - ParcelPlanningTab exposes the 'Sec. 82' sub-tab via React.lazy + Suspense
 *   - RezoningWizard replaces hardcoded static goodAdministration text with
 *     verified Section 82 buffer parameters and affected-parcel counts
 *   - Section82NoticeDrawer renders buffer mode selectors, POPIA-safe table,
 *     and statutory advisory disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:all` / `npm run gates`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { createRoot } from 'react-dom/client';
import { Section82NoticeDrawer } from '@/components/planning/permitwise/Section82NoticeDrawer';
import type { Section82ComputationResult } from '@/services/permitwise/Section82NotificationService';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');

async function withDom(
  fn: (container: HTMLElement) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  try {
    const container = dom.window.document.getElementById('root');
    assert.ok(container);
    await fn(container);
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('Section82NoticeDrawer & lazy mounting contracts', () => {
  it('verifies ParcelPlanningTab and RezoningWizard lazy-load Section82NoticeDrawer and remove static Section 82 compliance text', () => {
    const planningTabSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/planning/ParcelPlanningTab.tsx'),
      'utf8'
    );
    const wizardSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/pages/planning/RezoningWizard.tsx'),
      'utf8'
    );

    // Lazy-loading in ParcelPlanningTab
    assert.ok(planningTabSrc.includes("import('./permitwise/Section82NoticeDrawer')"));
    assert.ok(planningTabSrc.includes('value="section_82"'));
    assert.equal(
      /import\s+\{[^}]*Section82NoticeDrawer/.test(planningTabSrc),
      false,
      'ParcelPlanningTab must not statically import Section82NoticeDrawer'
    );

    // Lazy-loading & removal of hardcoded compliance prose in RezoningWizard
    assert.ok(
      wizardSrc.includes("import('@/components/planning/permitwise/Section82NoticeDrawer')")
    );
    assert.equal(
      wizardSrc.includes('Complies with procedural notice requirements under MPBL Section 82.'),
      false,
      'RezoningWizard must not hardcode static MPBL Section 82 compliance prose'
    );
    assert.ok(wizardSrc.includes('Section 82 Notices'));
    assert.ok(wizardSrc.includes('handleSection82PackComputed'));
  });

  it('renders Section82NoticeDrawer, computes affected parcels, and invokes onPackComputed without PII', async () => {
    const candidateFeatures: GeoJSON.Feature[] = [
      {
        type: 'Feature',
        id: 'nbr-1',
        geometry: {
          type: 'Point',
          coordinates: [18.4656, -33.9806],
        },
        properties: {
          ERF_NO: '2416',
          SUBURB: 'Claremont',
          ADDRESS: '12 Main Road, Claremont',
          ZONING_CODE: 'SR1',
          owner: 'Secret Owner Name',
          idNumber: '8801015009087',
          provenance: 'DEMO_FIXTURE_CADASTRE',
        },
      },
    ];

    let captured: Section82ComputationResult | null = null;

    await withDom(async (container) => {
      const root = createRoot(container);
      await act(async () => {
        root.render(
          <Section82NoticeDrawer
            subject={{
              id: 'erf-2415',
              erfNumber: '2415',
              suburb: 'Claremont',
              zoningCode: 'SR1',
              center: [18.4654, -33.9806],
              provenance: 'DEMO_FIXTURE_CADASTRE',
            }}
            candidateFeatures={candidateFeatures}
            initialMode="radius_50m"
            onPackComputed={(res) => {
              captured = res;
            }}
          />
        );
      });

      const html = container.innerHTML;
      assert.ok(html.includes('MPBL Section 82 Buffer'));
      assert.ok(html.includes('2416'));
      assert.ok(html.includes('DEMO_FIXTURE_CADASTRE'));
      assert.ok(html.includes('STATUTORY ADVISORY'));
      assert.equal(html.includes('Secret Owner Name'), false);
      assert.equal(html.includes('8801015009087'), false);
      assert.ok(captured !== null);
      assert.equal((captured as Section82ComputationResult).counts.total, 1);

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('surfaces explicit EPSG:4326 validation error on Null Island [0, 0] subject coordinates', async () => {
    await withDom(async (container) => {
      const root = createRoot(container);
      await act(async () => {
        root.render(
          <Section82NoticeDrawer
            subject={{
              erfNumber: '0',
              suburb: 'Invalid',
              center: [0, 0],
            }}
            candidateFeatures={[]}
          />
        );
      });

      const text = container.textContent ?? '';
      assert.ok(text.includes('Spatial Validation Error'));
      assert.ok(text.includes('Null Island'));

      await act(async () => {
        root.unmount();
      });
    });
  });
});
