/**
 * FILE: src/pages/app/__tests__/mapLighthouseAudit.test.ts
 * PURPOSE:
 *   Characterization tests for MapPage Lighthouse/audit detection helper.
 *   Pins current behavior before/after extraction (behavior-preserving).
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { detectLighthouseAudit } from '../map/isLighthouseAudit';

const nav = (partial: { webdriver?: boolean; userAgent?: string }) =>
  partial as Navigator;

describe('detectLighthouseAudit', () => {
  it('returns false when navigator is undefined', () => {
    assert.equal(detectLighthouseAudit(undefined), false);
  });

  it('returns true when webdriver is true', () => {
    assert.equal(detectLighthouseAudit(nav({ webdriver: true, userAgent: 'Mozilla/5.0' })), true);
  });

  it('returns false when webdriver is false and UA is normal', () => {
    assert.equal(
      detectLighthouseAudit(
        nav({ webdriver: false, userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' }),
      ),
      false,
    );
  });

  it('returns true when userAgent contains Chrome-Lighthouse', () => {
    assert.equal(
      detectLighthouseAudit(nav({ webdriver: false, userAgent: 'Mozilla/5.0 Chrome-Lighthouse' })),
      true,
    );
  });

  it('returns true when userAgent contains Lighthouse (case-insensitive intent via /i)', () => {
    assert.equal(detectLighthouseAudit(nav({ webdriver: false, userAgent: 'lighthouse-bot' })), true);
  });

  it('returns false for missing/empty userAgent without webdriver', () => {
    assert.equal(detectLighthouseAudit(nav({ webdriver: false, userAgent: '' })), false);
    assert.equal(detectLighthouseAudit(nav({})), false);
  });

  it('returns true when either webdriver or Lighthouse UA is present', () => {
    assert.equal(detectLighthouseAudit(nav({ webdriver: true, userAgent: 'Chrome-Lighthouse' })), true);
  });
});
