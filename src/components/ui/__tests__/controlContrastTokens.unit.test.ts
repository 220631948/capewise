/**
 * ============================================================
 * FILE: src/components/ui/__tests__/controlContrastTokens.unit.test.ts
 * PURPOSE:
 *   Verifies WCAG 2.2 SC 1.4.11 (Non-text Contrast >= 3.0:1) and
 *   SC 1.4.3 (Contrast Minimum >= 4.5:1) for --border-control and
 *   --fg-placeholder tokens across :root, .dark, and .public-editorial,
 *   the 6 shared UI form primitives, and the scoped native form-control
 *   CSS rules in src/index.css.
 *
 * RESPONSIBILITIES:
 *   - Parse token blocks from src/index.css and compute WCAG relative luminance contrast
 *   - Assert all 29 shared primitive boundary, placeholder, icon, and switch pairs pass
 *   - Assert --border-default remains unchanged for decorative dividers
 *   - Assert scoped native form-control CSS rules preserve focus, error, and borderless states
 *
 * ARCHITECTURE ROLE:
 *   Deterministic regression suite for form-control contrast contracts.
 *
 * KEY ELEMENTS:
 *   - contrastRatio helper (WCAG 2.2 sRGB relative luminance)
 *   - Token presence and contrast assertions across light, dark, and .public-editorial
 *   - Shared UI primitive source contract checks
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *
 * DATA FLOW:
 *   Input: src/index.css and src/components/ui/{Input,Textarea,Checkbox,select,Button,PermissionToggle}.tsx
 *   Output: Pass/fail test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation covering 29 shared primitive pairs and scoped CSS rules.
 *   - 2026-12-31: Added IconButton surface border contrast assertions and scoped active
 *     button / [role="button"] CSS contract checks.
 *
 * AI AGENT NOTES:
 *   - Keep contrast calculations anchored directly to src/index.css values; never hardcode ratios.
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const CSS_PATH = path.join(ROOT, 'src/index.css');
const css = fs.readFileSync(CSS_PATH, 'utf8');

function readBlock(source: string, selectorRegex: string): string {
  const start = source.search(new RegExp(`(^|\\n)${selectorRegex}\\s*\\{`));
  assert.notEqual(start, -1, `Missing CSS block matching ${selectorRegex}`);
  const open = source.indexOf('{', start);
  const close = source.indexOf('\n}', open);
  assert.notEqual(close, -1, `Unterminated CSS block matching ${selectorRegex}`);
  return source.slice(open + 1, close);
}

function parseHexVars(block: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const match of block.matchAll(/--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g)) {
    vars[match[1]] = match[2].toUpperCase();
  }
  return vars;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

describe('Form control contrast tokens and scoped CSS rules', () => {
  const themeBlock = readBlock(css, '@theme');
  const rootVars = parseHexVars(readBlock(css, ':root'));
  const darkVars = parseHexVars(readBlock(css, '\\.dark'));
  const editorialVars = parseHexVars(readBlock(css, '\\.public-editorial'));

  it('defines --border-control and --fg-placeholder across @theme, :root, .dark, and .public-editorial while keeping --border-default unchanged', () => {
    assert.match(themeBlock, /--color-border-control:\s*var\(--border-control\);/);
    assert.match(themeBlock, /--color-fg-placeholder:\s*var\(--fg-placeholder\);/);

    assert.equal(rootVars['border-control'], '#64748B');
    assert.equal(rootVars['fg-placeholder'], '#5A677A');
    assert.equal(rootVars['border-default'], '#CBD5E1');

    assert.equal(darkVars['border-control'], '#94A3B8');
    assert.equal(darkVars['fg-placeholder'], '#A3B2C6');
    assert.equal(darkVars['border-default'], '#334155');

    assert.equal(editorialVars['border-control'], '#94A3B8');
    assert.equal(editorialVars['fg-placeholder'], '#A3B2C6');
    assert.equal(editorialVars['color-border-control'], '#94A3B8');
    assert.equal(editorialVars['color-fg-placeholder'], '#A3B2C6');
    assert.equal(editorialVars['border-default'], '#1E293B');
    assert.equal(editorialVars['color-border-default'], '#1E293B');
  });

  it('passes all 29 shared primitive WCAG 2.2 AA contrast pairs across light, dark, and .public-editorial themes', () => {
    const pairs: Array<[string, string, string, number]> = [
      // 1-4: Input border & placeholder (light + dark)
      ['Input border on bg-surface-50 (light)', rootVars['border-control'], rootVars['surface-50'], 3.0],
      ['Input border on bg-elevated (light)', rootVars['border-control'], rootVars['bg-elevated'], 3.0],
      ['Input border on bg-surface-50 (dark)', darkVars['border-control'], darkVars['surface-50'], 3.0],
      ['Input border on bg-elevated (dark)', darkVars['border-control'], darkVars['bg-elevated'], 3.0],
      ['Input placeholder on bg-surface-50 (light)', rootVars['fg-placeholder'], rootVars['surface-50'], 4.5],
      ['Input placeholder on bg-surface-50 (dark)', darkVars['fg-placeholder'], darkVars['surface-50'], 4.5],

      // 7-10: Textarea border & placeholder (light + dark, no double-inversion)
      ['Textarea border on bg-surface-50 (light)', rootVars['border-control'], rootVars['surface-50'], 3.0],
      ['Textarea border on bg-surface-50 (dark)', darkVars['border-control'], darkVars['surface-50'], 3.0],
      ['Textarea placeholder on bg-surface-50 (light)', rootVars['fg-placeholder'], rootVars['surface-50'], 4.5],
      ['Textarea placeholder on bg-surface-50 (dark)', darkVars['fg-placeholder'], darkVars['surface-50'], 4.5],

      // 11-14: Checkbox border across light/dark surfaces
      ['Checkbox border on bg-canvas (light)', rootVars['border-control'], rootVars['bg-canvas'], 3.0],
      ['Checkbox border on bg-muted (light)', rootVars['border-control'], rootVars['bg-muted'], 3.0],
      ['Checkbox border on bg-canvas (dark)', darkVars['border-control'], darkVars['bg-canvas'], 3.0],
      ['Checkbox border on bg-muted (dark)', darkVars['border-control'], darkVars['bg-muted'], 3.0],

      // 15-18: SelectTrigger border & ChevronDown icon (light + dark)
      ['SelectTrigger border on bg-elevated (light)', rootVars['border-control'], rootVars['bg-elevated'], 3.0],
      ['SelectTrigger border on bg-elevated (dark)', darkVars['border-control'], darkVars['bg-elevated'], 3.0],
      ['SelectTrigger ChevronDown on bg-elevated (light)', rootVars['fg-secondary'], rootVars['bg-elevated'], 3.0],
      ['SelectTrigger ChevronDown on bg-elevated (dark)', darkVars['fg-secondary'], darkVars['bg-elevated'], 3.0],

      // 19-22: Button outline & secondary borders (light + dark)
      ['Button outline border on bg-elevated (light)', rootVars['border-control'], rootVars['bg-elevated'], 3.0],
      ['Button secondary border on bg-muted (light)', rootVars['border-control'], rootVars['bg-muted'], 3.0],
      ['Button outline border on bg-elevated (dark)', darkVars['border-control'], darkVars['bg-elevated'], 3.0],
      ['Button secondary border on bg-muted (dark)', darkVars['border-control'], darkVars['bg-muted'], 3.0],

      // 23-29: PermissionToggle unchecked/checked tracks & thumb (light + dark) + editorial check
      ['PermissionToggle unchecked track on bg-canvas (light)', rootVars['border-control'], rootVars['bg-canvas'], 3.0],
      ['PermissionToggle thumb on unchecked track (light)', rootVars['fg-on-primary'], rootVars['border-control'], 3.0],
      ['PermissionToggle checked track on bg-canvas (light)', rootVars['bg-primary'], rootVars['bg-canvas'], 3.0],
      ['PermissionToggle unchecked track on bg-elevated (dark)', darkVars['border-control'], darkVars['bg-elevated'], 3.0],
      ['PermissionToggle thumb on unchecked track (dark)', darkVars['fg-on-primary'], darkVars['border-control'], 3.0],
      ['PermissionToggle checked track on bg-canvas (dark)', darkVars['bg-primary'], darkVars['bg-canvas'], 3.0],
      ['Public Editorial placeholder on bg-muted', editorialVars['fg-placeholder'], editorialVars['bg-muted'], 4.5],
    ];

    assert.equal(pairs.length, 29);

    for (const [label, fg, bg, minRatio] of pairs) {
      assert.ok(fg && bg, `Missing hex token for ${label}`);
      const ratio = contrastRatio(fg, bg);
      assert.ok(
        ratio >= minRatio,
        `${label} contrast ${ratio.toFixed(2)}:1 (${fg} on ${bg}) is below ${minRatio}:1`
      );
    }

    // Verify public-editorial border-control across all three editorial surfaces
    for (const surfaceKey of ['bg-canvas', 'bg-elevated', 'bg-muted'] as const) {
      const borderRatio = contrastRatio(editorialVars['border-control'], editorialVars[surfaceKey]);
      assert.ok(borderRatio >= 3.0, `Editorial --border-control on ${surfaceKey} failed: ${borderRatio.toFixed(2)}:1`);
      const placeholderRatio = contrastRatio(editorialVars['fg-placeholder'], editorialVars[surfaceKey]);
      assert.ok(placeholderRatio >= 4.5, `Editorial --fg-placeholder on ${surfaceKey} failed: ${placeholderRatio.toFixed(2)}:1`);
    }
  });

  it('wires all 6 shared UI primitives to the compliant control tokens', () => {
    const readUi = (file: string) => fs.readFileSync(path.join(ROOT, 'src/components/ui', file), 'utf8');

    const inputSrc = readUi('Input.tsx');
    assert.match(inputSrc, /border-border-control/);
    assert.match(inputSrc, /placeholder:text-fg-placeholder/);

    const textareaSrc = readUi('Textarea.tsx');
    assert.match(textareaSrc, /border-border-control/);
    assert.match(textareaSrc, /placeholder:text-fg-placeholder/);
    assert.doesNotMatch(
      textareaSrc,
      /dark:(?:border-surface-700|bg-surface-[789]00|text-surface-(?:50|100|200)|placeholder:text-surface-400)/
    );

    const checkboxSrc = readUi('Checkbox.tsx');
    assert.match(checkboxSrc, /border-border-control/);
    assert.doesNotMatch(checkboxSrc, /border-surface-300|dark:border-surface-600/);

    const selectSrc = readUi('select.tsx');
    assert.match(selectSrc, /SelectPrimitive\.Trigger[\s\S]*border-border-control/);
    assert.match(selectSrc, /<ChevronDown className="h-4 w-4 text-fg-secondary" \/>/);
    assert.doesNotMatch(selectSrc, /<ChevronDown className="h-4 w-4 opacity-50" \/>/);

    const buttonSrc = readUi('Button.tsx');
    assert.match(buttonSrc, /secondary:[^\n]*border-border-control/);
    assert.match(buttonSrc, /outline:[^\n]*border-border-control/);

    const toggleSrc = readUi('PermissionToggle.tsx');
    assert.match(toggleSrc, /checked \? 'bg-primary-fill' : 'bg-border-control'/);
    assert.match(toggleSrc, /rounded-full bg-fg-on-primary/);
  });

  it('includes scoped native form-control CSS rules preserving focus, error, and borderless states', () => {
    assert.match(css, /input:not\(\[type="hidden"\]\):not\(\[type="checkbox"\]\):not\(\[type="radio"\]\):not\(\[type="range"\]\):not\(\[data-borderless\]\)/);
    assert.match(css, /select:not\(\[data-borderless\]\)/);
    assert.match(css, /textarea:not\(\[data-borderless\]\)/);
    assert.match(css, /:is\(\.border-surface-200,\s*\.border-surface-300,\s*\.border-border-default\):not\(:focus\):not\(:focus-visible\):not\(\[aria-invalid="true"\]\)/);
    assert.match(css, /border-color:\s*var\(--border-control\);/);
    assert.match(css, /::placeholder\s*\{\s*color:\s*var\(--fg-placeholder\);\s*opacity:\s*1;\s*\}/);
  });

  it('wires IconButton surface variant to border-border-control with >= 4.04:1 contrast across all themes', () => {
    const iconButtonSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/ui/IconButton.tsx'),
      'utf8'
    );
    assert.match(iconButtonSrc, /surface:\s*\n?\s*["'][^"']*border-border-control[^"']*["']/);
    assert.doesNotMatch(iconButtonSrc, /surface:\s*\n?\s*["'][^"']*border-border-default[^"']*["']/);

    const buttonSurfacePairs: Array<[string, string, string]> = [
      ['IconButton surface border on bg-muted (light)', rootVars['border-control'], rootVars['bg-muted']],
      ['IconButton surface border on bg-muted (dark)', darkVars['border-control'], darkVars['bg-muted']],
      ['IconButton surface border on bg-muted (editorial)', editorialVars['border-control'], editorialVars['bg-muted']],
    ];

    for (const [label, fg, bg] of buttonSurfacePairs) {
      const ratio = contrastRatio(fg, bg);
      assert.ok(
        ratio >= 3.0 && Number(ratio.toFixed(2)) >= 4.04,
        `${label} contrast ${ratio.toFixed(2)}:1 (${fg} on ${bg}) is below 4.04:1`
      );
    }
  });

  it('includes scoped active button CSS rule upgrading .border-border-default while preserving focus, disabled, divider, hover/active, borderless, and state borders', () => {
    const buttonRuleMatch = css.match(
      /:is\(\s*button,\s*\[role="button"\]\s*\)\.border-border-default[^{]*\{\s*border-color:\s*var\(--border-control\);\s*\}/
    );
    assert.ok(buttonRuleMatch, 'Missing scoped active button contrast rule in src/index.css');

    const selector = buttonRuleMatch[0];
    const requiredExclusions = [
      ':not(:disabled)',
      ':not([aria-disabled="true"])',
      ':not([data-borderless])',
      ':not(:focus)',
      ':not(:focus-visible)',
      ':not([class*="hover:border-"]:hover)',
      ':not([class*="active:border-"]:active)',
      ':not(.border-b)',
      ':not(.border-t)',
      ':not(.border-l)',
      ':not(.border-r)',
      ':not(.border-transparent)',
      ':not(.border-none)',
      ':not(.border-0)',
      ':not(.border-state-error)',
      ':not(.border-state-error-border)',
      ':not(.border-state-success)',
      ':not(.border-state-success-border)',
      ':not(.border-state-warning)',
      ':not(.border-state-warning-border)',
      ':not(.border-state-info)',
      ':not(.border-state-info-border)',
    ];

    for (const exclusion of requiredExclusions) {
      assert.ok(
        selector.includes(exclusion),
        `Scoped button contrast rule is missing required exclusion ${exclusion}`
      );
    }
  });
});
