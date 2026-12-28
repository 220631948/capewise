/**
 * ============================================================
 * FILE: src/lib/__tests__/cn.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying that cn() in src/lib/utils.ts recognizes CapeWise's
 *   custom @theme --text-* typography scale tokens as font-size utilities
 *   rather than text-color utilities when merging Tailwind classes.
 *
 * RESPONSIBILITIES:
 *   - Assert custom typography tokens (text-caption, text-meta, text-small,
 *     text-body, text-h1/h2/h3, text-display-md/lg/xl) preserve text color tokens
 *   - Assert conflicting font-size tokens resolve cleanly to the later token
 *   - Assert explicit leading-* overrides placed after text-meta/text-caption
 *     are preserved
 *   - Assert semantic scrim/on-dark overlay tokens merge cleanly
 *
 * ARCHITECTURE ROLE:
 *   Regression test protecting tailwind-merge integration with src/index.css
 *   @theme tokens across all UI primitives (e.g. Badge, StatusBadge).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/lib/utils (cn)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created regression suite after StatusBadge revealed that
 *     unregistered text-meta was stripping text-state-* color classes.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cn } from '@/lib/utils';

const CUSTOM_TEXT_TOKENS = [
  'text-display-xl',
  'text-display-lg',
  'text-display-md',
  'text-h1',
  'text-h2',
  'text-h3',
  'text-body',
  'text-small',
  'text-meta',
  'text-caption',
] as const;

describe('cn() custom @theme typography token merging', () => {
  it('preserves text color classes when merging with custom typography size tokens', () => {
    for (const sizeToken of CUSTOM_TEXT_TOKENS) {
      const merged = cn('text-xs text-state-success', sizeToken);
      assert.ok(
        merged.includes('text-state-success'),
        `Expected text-state-success to be preserved with ${sizeToken}, got: ${merged}`
      );
      assert.ok(
        merged.includes(sizeToken),
        `Expected ${sizeToken} to be present, got: ${merged}`
      );
      assert.ok(
        !merged.includes('text-xs'),
        `Expected ${sizeToken} to supersede text-xs, got: ${merged}`
      );
    }
  });

  it('resolves conflicting custom and built-in font-size utilities cleanly', () => {
    assert.equal(cn('text-meta text-fg-secondary', 'text-caption'), 'text-fg-secondary text-caption');
    assert.equal(cn('text-caption text-fg-primary', 'text-state-error'), 'text-caption text-state-error');
  });

  it('preserves explicit leading-* overrides placed after custom typography tokens', () => {
    const merged = cn('text-xs text-state-warning', 'text-meta leading-tight');
    assert.ok(merged.includes('text-state-warning'));
    assert.ok(merged.includes('text-meta'));
    assert.ok(merged.includes('leading-tight'));
    assert.ok(!merged.includes('text-xs'));
  });

  it('merges semantic scrim and on-dark overlay tokens without dropping unrelated utilities', () => {
    assert.equal(cn('bg-surface-900 text-fg-primary', 'bg-scrim'), 'text-fg-primary bg-scrim');
    assert.equal(
      cn('border border-border-default', 'border-on-dark-border'),
      'border border-on-dark-border'
    );
  });
});
