/**
 * ============================================================
 * FILE: src/lib/__tests__/utils.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/lib/utils.ts verifying that cn() merges custom
 *   @theme typography utilities (text-micro, text-caption, text-meta, etc.)
 *   as font-size utilities without stripping semantic text-color classes.
 *
 * RESPONSIBILITIES:
 *   - Assert custom @theme text-* size utilities preserve text-state-* and text-fg-* colors
 *   - Assert custom @theme text-* size utilities deduplicate against standard Tailwind sizes
 *   - Assert responsive variants and leading-* overrides compose cleanly
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting cn() / tailwind-merge compatibility with
 *   src/index.css @theme typography tokens.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/lib/utils (cn)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added regression tests for custom @theme typography token merging.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cn } from '@/lib/utils';

describe('cn() custom @theme typography token merging', () => {
  it('preserves semantic text-color classes when merging text-micro or text-caption after them', () => {
    const mergedMicro = cn(
      'text-xs border-state-success-border bg-state-success-bg text-state-success',
      'text-micro leading-tight'
    );
    assert.ok(mergedMicro.includes('text-state-success'), `Expected text-state-success in "${mergedMicro}"`);
    assert.ok(mergedMicro.includes('text-micro'), `Expected text-micro in "${mergedMicro}"`);
    assert.ok(!mergedMicro.includes('text-xs'), `Expected text-xs to be replaced by text-micro in "${mergedMicro}"`);
    assert.ok(mergedMicro.includes('leading-tight'), `Expected leading-tight in "${mergedMicro}"`);

    const mergedCaption = cn('text-sm text-fg-secondary', 'text-caption');
    assert.ok(mergedCaption.includes('text-fg-secondary'), `Expected text-fg-secondary in "${mergedCaption}"`);
    assert.ok(mergedCaption.includes('text-caption'), `Expected text-caption in "${mergedCaption}"`);
    assert.ok(!mergedCaption.includes('text-sm'), `Expected text-sm to be replaced by text-caption in "${mergedCaption}"`);
  });

  it('preserves custom typography size tokens when a text-color class follows them', () => {
    const merged = cn('text-micro font-semibold', 'text-state-warning');
    assert.ok(merged.includes('text-micro'), `Expected text-micro in "${merged}"`);
    assert.ok(merged.includes('text-state-warning'), `Expected text-state-warning in "${merged}"`);
  });

  it('deduplicates competing custom @theme font-size tokens while keeping color and responsive variants', () => {
    const merged = cn('text-meta text-primary-600 sm:text-small', 'text-micro sm:text-caption');
    assert.ok(merged.includes('text-primary-600'), `Expected text-primary-600 in "${merged}"`);
    assert.ok(merged.includes('text-micro'), `Expected text-micro in "${merged}"`);
    assert.ok(!merged.includes('text-meta'), `Expected text-meta to be replaced in "${merged}"`);
    assert.ok(merged.includes('sm:text-caption'), `Expected sm:text-caption in "${merged}"`);
    assert.ok(!merged.includes('sm:text-small'), `Expected sm:text-small to be replaced in "${merged}"`);
  });
});
