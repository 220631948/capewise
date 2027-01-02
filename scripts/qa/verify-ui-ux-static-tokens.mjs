/**
 * ============================================================
 * FILE: scripts/qa/verify-ui-ux-static-tokens.mjs
 * PURPOSE:
 *   Static design-token and UI-hygiene gate for CapeWise. Reads the canonical
 *   token values out of src/index.css (never a duplicated table), computes the
 *   WCAG contrast of the documented text/surface pairs, and scans source text
 *   for off-contract colour utilities, invalid surface shades, raw hex values,
 *   unguarded viewport widths and unlabelled icon buttons.
 *
 * RESPONSIBILITIES:
 *   - Parse --surface-*, --color-primary-* from :root and .dark in src/index.css
 *   - FAIL on forbidden palettes (slate/zinc), off-contract neutral-*,
 *     nonexistent surface shades, raw hex arbitrary values, unguarded
 *     w-screen, and icon-only buttons without an accessible name
 *   - LEDGER (warn, promoted to FAIL by --strict) the mass-migration classes:
 *     surface-950 outside .public-editorial and white/black surface utilities
 *   - Honour `token-exempt-file: <reason>` in a file's first 60 lines (FILE: headers run 35-60 lines per §8)
 *
 * ARCHITECTURE ROLE:
 *   Deterministic headless gate; pinned to the runtime token source so the
 *   numbers in this script can never drift from what the app renders.
 *
 * DEPENDENCIES:
 *   - node:fs, node:path
 *
 * DATA FLOW:
 *   Input: src/index.css (tokens), every .ts/.tsx/.jsx source file, CLI flags
 *   Output: per-class findings + summary; exit 1 when any FAIL class is non-zero
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added 18 WCAG AA (4.5:1) contrast pairs for --fg-brand and
 *     --fg-brand-hover across :root, .dark, and .public-editorial (on bg-canvas,
 *     bg-elevated, and bg-muted) and added fail-closed AST check rejecting
 *     unscoped text-primary-600 / hover:text-primary-600 / text-primary-400 on
 *     authenticated workspace surfaces (preserving aria-hidden icons, native
 *     checkbox/radio controls, dark-only containers, and .public-editorial).
 *   - 2026-12-31: Replaced immediate process.exit(0/1) with process.exitCode so
 *     Node.js drains buffered stdout completely to pipes under parallel test load.
 *   - 2026-12-31: Added fail-closed AST check rejecting active border-border-default
 *     on <button>, <Button>, <IconButton>, and role="button" elements (and shared
 *     Button/IconButton primitive variant maps) while preserving verified WCAG 2.2
 *     SC 1.4.11 exclusions (directional dividers, disabled-only branches, hover-only
 *     rules, and high-contrast filled buttons).
 *   - 2026-12-30: Expanded .dark and .public-editorial --link-prose AA (4.5:1) contrast
 *     checks to cover bg-canvas, bg-elevated, and bg-muted; removed dark/editorial
 *     color-only G183 pairs since dark inline links rely on resting underlines for SC 1.4.1.
 *   - 2026-12-30: Added fail-closed AST check rejecting text-surface-400 and
 *     dark:text-surface-400 on text-bearing elements and interactive controls in
 *     authenticated non-editorial files (use text-fg-secondary), and ratcheted
 *     DEFAULT_MAX_LEGACY_SURFACE_REFS down after migrating workspace call sites.
 *   - 2026-12-28: Added CSS shadow contract assertion verifying @theme --shadow-2xs..2xl
 *     and --shadow-elevation-1/2/3 resolve through :root and .dark custom properties
 *     and flagging raw hardcoded box-shadow: declarations in src/index.css.
 *   - 2026-12-27: Added fail-closed checks rejecting unbacked tailwindcss-animate
 *     classes (animate-in, animate-out, animate-fade-in, fade-in/out, zoom-in/out,
 *     slide-in-from-*, slide-out-to-*, shake-in-*) across src/ and raw shadow-*
 *     utilities on the 8 shared Radix overlay primitives (use shadow-elevation-1/2/3).
 *   - 2026-12-27: Scoped surface-950 and white/black checks to authenticated app files
 *     (excluding .public-editorial routes and test files), promoted both to fail: true
 *     (show: 50) in default mode, and added a separate warning ledger for authenticated
 *     opacity-qualified white/* and black/* utilities.
 *   - 2026-12-27: Added fail-closed checks for undefined --z-* custom properties
 *     (parsed from src/index.css) and raw numeric z-* classes in src/components/map/
 *     and src/pages/app/.
 *   - 2026-12-27: Added @font-face variable weight range checks (Inter 100 900,
 *     Space Grotesk 300 700, JetBrains Mono 400 800), fail-closed sub-10px
 *     arbitrary text-[...px] gate, >=10px arbitrary text-[Npx] ledger class
 *     (promoted to failure under --strict), and --css-path CLI flag for tests.
 *   - 2026-12-27: Added --border-control (min 3.0:1) and --fg-placeholder (min 4.5:1)
 *     contrast checks across :root, .dark, and .public-editorial.
 *   - 2026-12-27: Added WCAG 2.2 SC 1.4.3 semantic role contrast pairs across
 *     bg-canvas, bg-elevated, and bg-muted in both :root and .dark, plus
 *     fail-closed static/AST checks rejecting dark:(state:)*bg-surface-{700,800,900},
 *     dark:(state:)*text-surface-{50,100,200}, and same-polarity surface bg/text pairings.
 *   - 2026-12-25: Added fail-closed check for deprecated Tailwind CSS v3
 *     utility aliases (bg-gradient-to-*, flex-shrink-*, flex-grow*).
 *   - 2026-12-24: Added .dark and .public-editorial status token contrast checks
 *     (with rgba compositing over bg-elevated) and AST guard failing when a JSX
 *     element combines bg-state-<role>/[3-9]0 with text-state-<role>.
 *   - 2026-12-21: Added --src-dir CLI flag for isolated regression testing of
 *     the strict zero-tolerance raw neutral and chromatic Tailwind palette gate.
 *   - 2026-10-28 (B2): the icon-only-button check now parses with the TypeScript
 *     AST instead of a regex. The regex only saw `<button …><Icon/>` written on
 *     one line, so 9 real icon-only buttons were invisible, and it called every
 *     `{cond ? 'A' : 'B'}` button a violation. Detection went 7 → 17 findings.
 *   - 2026-10-28 (B1): token table replaced with a src/index.css parser; the
 *     exit predicate previously ignored overflow and a11y findings, so the gate
 *     reported 112 violations and still passed. neutral-*, raw hex and the
 *     surface-950 ledger added; `token-exempt-file:` marker added for the
 *     printable A4 dossier (decision 6).
 *   - 2026-12-31: Use `process.exitCode` instead of `process.exit()` so piped
 *     stdout (>16 KiB) flushes completely before termination under parallel CI load.
 *   - 2026-10-28: Initial authoring.
 * AI AGENT NOTES:
 *   - Never widen an exemption to get a green run; exemptions carry a reason.
 *   - `--strict` is the post-migration mode: ledger classes become failures.
 *   - The a11y class accepts aria-label, aria-labelledby or title, and any text
 *     child; a toggle switch needs role="switch" + aria-checked to pass review
 *     even though this gate only checks the name.
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

function getArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && idx + 1 < process.argv.length ? process.argv[idx + 1] : null;
}

const STRICT = process.argv.includes('--strict');
const SRC_DIR = path.resolve(getArgValue('--src-dir') || 'src');
const CSS_PATH = path.resolve(getArgValue('--css-path') || 'src/index.css');
const DEFAULT_MAX_LEGACY_SURFACE_REFS = 7044;
const maxLegacyArg = getArgValue('--max-legacy-surface-refs');
const MAX_LEGACY_SURFACE_REFS =
  maxLegacyArg !== null && Number.isFinite(Number(maxLegacyArg))
    ? Number(maxLegacyArg)
    : DEFAULT_MAX_LEGACY_SURFACE_REFS;

console.log('--- CapeWise UI/UX, Responsiveness & Contrast Token Verification ---');
if (STRICT) console.log('Mode: --strict (ledger classes are failures)\n');

// ---------------------------------------------------------------- tokens ---
function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}

function luminance([r, g, b]) {
  const s = [r / 255, g / 255, b / 255].map((v) =>
    v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  );
  return 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2];
}

function parseColor(value, backdropHex) {
  if (!value) return null;
  if (value.startsWith('#')) return hexToRgb(value);
  const rgba = value.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)$/i);
  if (!rgba) return null;
  const [r, g, b] = [Number(rgba[1]), Number(rgba[2]), Number(rgba[3])];
  const alpha = rgba[4] !== undefined ? Number(rgba[4]) : 1;
  if (alpha >= 1) return [r, g, b];
  if (!backdropHex) return null;
  const [br, bg, bb] = hexToRgb(backdropHex);
  return [
    Math.round(r * alpha + br * (1 - alpha)),
    Math.round(g * alpha + bg * (1 - alpha)),
    Math.round(b * alpha + bb * (1 - alpha)),
  ];
}

function contrast(fg, bg, backdropHex) {
  const rgb1 = parseColor(fg, backdropHex);
  const rgb2 = parseColor(bg, backdropHex);
  if (!rgb1 || !rgb2) return NaN;
  const l1 = luminance(rgb1);
  const l2 = luminance(rgb2);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

// Top-level blocks in index.css hold only declarations, so a brace-depth scan
// is unnecessary: the block ends at the first line that is just "}".
function readBlock(css, selector) {
  const start = css.search(new RegExp(`(^|\\n)${selector}\\s*\\{`));
  if (start === -1) throw new Error(`src/index.css: missing ${selector} block`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('\n}', open);
  return css.slice(open + 1, close);
}

function declarations(block) {
  const out = {};
  for (const m of block.matchAll(
    /--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8}|rgba?\([^;)]+\))\s*;/g
  )) {
    out[m[1]] = m[2].trim();
  }
  return out;
}

function allCustomProperties(block) {
  const clean = block.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = {};
  for (const m of clean.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    out[m[1]] = m[2].trim();
  }
  return out;
}

const css = fs.readFileSync(CSS_PATH, 'utf8');
const rootBlock = readBlock(css, ':root');
const darkBlock = readBlock(css, '\\.dark');
const editorialBlock = readBlock(css, '\\.public-editorial');
const themeBlock = readBlock(css, '@theme');
const rootTokens = declarations(rootBlock);
const darkTokens = declarations(darkBlock);
const editorialTokens = declarations(editorialBlock);
// Palette primaries live in the Tailwind @theme block, not in :root.
const themeTokens = declarations(themeBlock);
const rootAllProps = allCustomProperties(rootBlock);
const darkAllProps = allCustomProperties(darkBlock);
const themeAllProps = allCustomProperties(themeBlock);
const definedZTokens = new Set(
  Array.from(css.matchAll(/(--z-[a-z0-9-]+)\s*:\s*-?\d+\s*;/g), (m) => m[1])
);

function surfaces(tokens, theme) {
  const out = {};
  for (const [name, value] of Object.entries(tokens)) {
    const m = name.match(/^surface-(\d{2,3})$/);
    if (m) out[m[1]] = value;
  }
  if (Object.keys(out).length === 0) throw new Error(`src/index.css: no --surface-* in ${theme}`);
  return out;
}

const light = surfaces(rootTokens, ':root');
const dark = surfaces(darkTokens, '.dark');
const primaryLight = rootTokens['color-primary-600'] ?? themeTokens['color-primary-600'];
const primaryDark = themeTokens['color-primary-400'];

const semanticSurfaceRoles = ['bg-canvas', 'bg-elevated', 'bg-muted'];
const semanticRolePairs = [
  ...semanticSurfaceRoles.flatMap((surfaceKey) => [
    [`Light Mode Semantic: Primary text (fg-primary on ${surfaceKey})`, rootTokens['fg-primary'], rootTokens[surfaceKey], 4.5],
    [`Light Mode Semantic: Secondary text (fg-secondary on ${surfaceKey})`, rootTokens['fg-secondary'], rootTokens[surfaceKey], 4.5],
    [`Light Mode Semantic: Brand text (fg-brand on ${surfaceKey})`, rootTokens['fg-brand'], rootTokens[surfaceKey], 4.5],
    [`Light Mode Semantic: Brand hover text (fg-brand-hover on ${surfaceKey})`, rootTokens['fg-brand-hover'], rootTokens[surfaceKey], 4.5],
    [`Light Mode Semantic: Action link (primary-600 on ${surfaceKey})`, primaryLight, rootTokens[surfaceKey], 4.5],
    [`Light Mode Semantic: Success text (state-success on ${surfaceKey})`, rootTokens['state-success'], rootTokens[surfaceKey], 4.5],
    [`Light Mode Semantic: Warning text (state-warning on ${surfaceKey})`, rootTokens['state-warning'], rootTokens[surfaceKey], 4.5],
    [`Light Mode Semantic: Error text (state-error on ${surfaceKey})`, rootTokens['state-error'], rootTokens[surfaceKey], 4.5],
    [`Light Mode Semantic: Info text (state-info on ${surfaceKey})`, rootTokens['state-info'], rootTokens[surfaceKey], 4.5],
  ]),
  ...semanticSurfaceRoles.flatMap((surfaceKey) => [
    [`Dark Mode Semantic: Primary text (fg-primary on ${surfaceKey})`, darkTokens['fg-primary'], darkTokens[surfaceKey], 4.5],
    [`Dark Mode Semantic: Secondary text (fg-secondary on ${surfaceKey})`, darkTokens['fg-secondary'], darkTokens[surfaceKey], 4.5],
    [`Dark Mode Semantic: Brand text (fg-brand on ${surfaceKey})`, darkTokens['fg-brand'], darkTokens[surfaceKey], 4.5],
    [`Dark Mode Semantic: Brand hover text (fg-brand-hover on ${surfaceKey})`, darkTokens['fg-brand-hover'], darkTokens[surfaceKey], 4.5],
    [`Dark Mode Semantic: Action link (primary-400 on ${surfaceKey})`, primaryDark, darkTokens[surfaceKey], 4.5],
    [`Dark Mode Semantic: Success text (state-success on ${surfaceKey})`, darkTokens['state-success'], darkTokens[surfaceKey], 4.5],
    [`Dark Mode Semantic: Warning text (state-warning on ${surfaceKey})`, darkTokens['state-warning'], darkTokens[surfaceKey], 4.5],
    [`Dark Mode Semantic: Error text (state-error on ${surfaceKey})`, darkTokens['state-error'], darkTokens[surfaceKey], 4.5],
    [`Dark Mode Semantic: Info text (state-info on ${surfaceKey})`, darkTokens['state-info'], darkTokens[surfaceKey], 4.5],
  ]),
  ...semanticSurfaceRoles.flatMap((surfaceKey) => [
    [`Public Editorial Semantic: Brand text (fg-brand on ${surfaceKey})`, editorialTokens['fg-brand'], editorialTokens[surfaceKey], 4.5],
    [`Public Editorial Semantic: Brand hover text (fg-brand-hover on ${surfaceKey})`, editorialTokens['fg-brand-hover'], editorialTokens[surfaceKey], 4.5],
  ]),
  ['Light Mode Semantic: Inverse text (fg-inverse on bg-inverse)', rootTokens['fg-inverse'], rootTokens['bg-inverse'], 4.5],
  ['Dark Mode Semantic: Inverse text (fg-inverse on bg-inverse)', darkTokens['fg-inverse'], darkTokens['bg-inverse'], 4.5],
];

const primaryTintPairs = [
  // Light mode (:root)
  ['Light Mode Primary Tint: fg-primary on bg-primary-tint', rootTokens['fg-primary'], rootTokens['bg-primary-tint'], 4.5],
  ['Light Mode Primary Tint: fg-secondary on bg-primary-tint', rootTokens['fg-secondary'], rootTokens['bg-primary-tint'], 4.5],
  ['Light Mode Primary Tint: surface-600 on bg-primary-tint', light['600'], rootTokens['bg-primary-tint'], 4.5],
  ['Light Mode Primary Tint: surface-700 on bg-primary-tint', light['700'], rootTokens['bg-primary-tint'], 4.5],
  ['Light Mode Primary Tint: surface-900 on bg-primary-tint', light['900'], rootTokens['bg-primary-tint'], 4.5],
  ['Light Mode Primary Tint: state-success on bg-primary-tint', rootTokens['state-success'], rootTokens['bg-primary-tint'], 4.5],
  ['Light Mode Primary Tint: fg-primary-tint on bg-primary-tint', rootTokens['fg-primary-tint'], rootTokens['bg-primary-tint'], 4.5],
  ['Light Mode Primary Tint: fg-primary on bg-primary-tint-strong', rootTokens['fg-primary'], rootTokens['bg-primary-tint-strong'], 4.5],
  ['Light Mode Primary Tint: fg-secondary on bg-primary-tint-strong', rootTokens['fg-secondary'], rootTokens['bg-primary-tint-strong'], 4.5],
  ['Light Mode Primary Tint: fg-primary-tint on bg-primary-tint-strong', rootTokens['fg-primary-tint'], rootTokens['bg-primary-tint-strong'], 4.5],
  ['Light Mode Primary Tint: fg-primary-tint on bg-elevated', rootTokens['fg-primary-tint'], rootTokens['bg-elevated'], 4.5],
  // Dark mode (.dark) composited over both bg-canvas (#0F172A) and bg-elevated (#1E293B)
  ...['bg-primary-tint', 'bg-primary-tint-strong'].flatMap((tintKey) =>
    ['bg-canvas', 'bg-elevated'].flatMap((backdropKey) => [
      [`Dark Mode Primary Tint: fg-primary on ${tintKey} over ${backdropKey}`, darkTokens['fg-primary'], darkTokens[tintKey], 4.5, darkTokens[backdropKey]],
      [`Dark Mode Primary Tint: fg-secondary on ${tintKey} over ${backdropKey}`, darkTokens['fg-secondary'], darkTokens[tintKey], 4.5, darkTokens[backdropKey]],
      [`Dark Mode Primary Tint: surface-600 on ${tintKey} over ${backdropKey}`, dark['600'], darkTokens[tintKey], 4.5, darkTokens[backdropKey]],
      [`Dark Mode Primary Tint: surface-700 on ${tintKey} over ${backdropKey}`, dark['700'], darkTokens[tintKey], 4.5, darkTokens[backdropKey]],
      [`Dark Mode Primary Tint: surface-900 on ${tintKey} over ${backdropKey}`, dark['900'], darkTokens[tintKey], 4.5, darkTokens[backdropKey]],
      [`Dark Mode Primary Tint: state-success on ${tintKey} over ${backdropKey}`, darkTokens['state-success'], darkTokens[tintKey], 4.5, darkTokens[backdropKey]],
      [`Dark Mode Primary Tint: fg-primary-tint on ${tintKey} over ${backdropKey}`, darkTokens['fg-primary-tint'], darkTokens[tintKey], 4.5, darkTokens[backdropKey]],
    ])
  ),
  ['Dark Mode Primary Tint: fg-primary-tint on bg-canvas', darkTokens['fg-primary-tint'], darkTokens['bg-canvas'], 4.5],
  ['Dark Mode Primary Tint: fg-primary-tint on bg-elevated', darkTokens['fg-primary-tint'], darkTokens['bg-elevated'], 4.5],
  // Public Editorial (.public-editorial)
  ['Public Editorial Primary Tint: fg-primary on bg-primary-tint over bg-elevated', editorialTokens['fg-primary'], editorialTokens['bg-primary-tint'], 4.5, editorialTokens['bg-elevated']],
  ['Public Editorial Primary Tint: fg-secondary on bg-primary-tint over bg-elevated', editorialTokens['fg-secondary'], editorialTokens['bg-primary-tint'], 4.5, editorialTokens['bg-elevated']],
  ['Public Editorial Primary Tint: fg-primary-tint on bg-primary-tint over bg-elevated', editorialTokens['fg-primary-tint'], editorialTokens['bg-primary-tint'], 4.5, editorialTokens['bg-elevated']],
  ['Public Editorial Primary Tint: fg-primary-tint on bg-primary-tint-strong over bg-elevated', editorialTokens['fg-primary-tint'], editorialTokens['bg-primary-tint-strong'], 4.5, editorialTokens['bg-elevated']],
  ['Public Editorial Primary Tint: fg-primary-tint on bg-elevated', editorialTokens['fg-primary-tint'], editorialTokens['bg-elevated'], 4.5],
];

const pairs = [
  ['Light Mode: Body text (surface-900 on surface-50)', light['900'], light['50'], 4.5],
  ['Light Mode: Secondary text (surface-700 on surface-50)', light['700'], light['50'], 4.5],
  ['Light Mode: Muted text (surface-600 on surface-50)', light['600'], light['50'], 4.5],
  ['Light Mode: Tertiary meta (surface-500 on surface-50)', light['500'], light['50'], 4.5],
  ['Light Mode: Action link (primary-600 on surface-50)', primaryLight, light['50'], 4.5],
  ['Light Mode: Inline prose link G183 (--link-prose vs surface-500 prose)', rootTokens['link-prose'], light['500'], 3.0],
  ['Light Mode: Inline prose link AA (--link-prose on surface-50)', rootTokens['link-prose'], light['50'], 4.5],
  ['Light Mode: Success text on subtle bg (state-success on state-success-bg)', rootTokens['state-success'], rootTokens['state-success-bg'], 4.5],
  ['Light Mode: Warning text on subtle bg (state-warning on state-warning-bg)', rootTokens['state-warning'], rootTokens['state-warning-bg'], 4.5],
  ['Light Mode: Error text on subtle bg (state-error on state-error-bg)', rootTokens['state-error'], rootTokens['state-error-bg'], 4.5],
  ['Light Mode: Info text on subtle bg (state-info on state-info-bg)', rootTokens['state-info'], rootTokens['state-info-bg'], 4.5],
  ['Light Mode: Success text on solid bg (state-success-on-solid on state-success-solid)', rootTokens['state-success-on-solid'], rootTokens['state-success-solid'], 4.5],
  ['Light Mode: Warning text on solid bg (state-warning-on-solid on state-warning-solid)', rootTokens['state-warning-on-solid'], rootTokens['state-warning-solid'], 4.5],
  ['Light Mode: Error text on solid bg (state-error-on-solid on state-error-solid)', rootTokens['state-error-on-solid'], rootTokens['state-error-solid'], 4.5],
  ['Light Mode: Info text on solid bg (state-info-on-solid on state-info-solid)', rootTokens['state-info-on-solid'], rootTokens['state-info-solid'], 4.5],
  ['Light Mode: Chart axis tick (chart-axis on surface-100)', rootTokens['chart-axis'], light['100'], 4.5],
  ['Light Mode: Chart tooltip text (chart-tooltip-fg on chart-tooltip-bg)', rootTokens['chart-tooltip-fg'], rootTokens['chart-tooltip-bg'], 4.5],
  ['Light Mode: Chart series 1 (chart-series-1 on surface-100)', rootTokens['chart-series-1'], light['100'], 3.0],
  ['Light Mode: Chart series 2 (chart-series-2 on surface-100)', rootTokens['chart-series-2'], light['100'], 3.0],
  ['Light Mode: Chart series 3 (chart-series-3 on surface-100)', rootTokens['chart-series-3'], light['100'], 3.0],
  ['Light Mode: Chart series 4 (chart-series-4 on surface-100)', rootTokens['chart-series-4'], light['100'], 3.0],
  ['Light Mode: Chart series 5 (chart-series-5 on surface-100)', rootTokens['chart-series-5'], light['100'], 3.0],
  ['Light Mode: Chart series 6 (chart-series-6 on surface-100)', rootTokens['chart-series-6'], light['100'], 3.0],
  ['Light Mode: Control border on canvas (border-control on bg-canvas)', rootTokens['border-control'], rootTokens['bg-canvas'], 3.0],
  ['Light Mode: Control border on elevated (border-control on bg-elevated)', rootTokens['border-control'], rootTokens['bg-elevated'], 3.0],
  ['Light Mode: Control border on muted (border-control on bg-muted)', rootTokens['border-control'], rootTokens['bg-muted'], 3.0],
  ['Light Mode: Placeholder text on canvas (fg-placeholder on bg-canvas)', rootTokens['fg-placeholder'], rootTokens['bg-canvas'], 4.5],
  ['Light Mode: Placeholder text on elevated (fg-placeholder on bg-elevated)', rootTokens['fg-placeholder'], rootTokens['bg-elevated'], 4.5],
  ['Light Mode: Placeholder text on muted (fg-placeholder on bg-muted)', rootTokens['fg-placeholder'], rootTokens['bg-muted'], 4.5],
  ['Light Mode: Overlay scrim foreground (overlay-fg on overlay-scrim)', rootTokens['overlay-fg'], rootTokens['overlay-scrim'], 4.5],
  ['Dark Mode: Body text (surface-900 on surface-50)', dark['900'], dark['50'], 4.5],
  ['Dark Mode: Secondary text (surface-800 on surface-50)', dark['800'], dark['50'], 4.5],
  ['Dark Mode: Muted text (surface-700 on surface-50)', dark['700'], dark['50'], 4.5],
  ['Dark Mode: Tertiary meta (surface-600 on surface-50)', dark['600'], dark['50'], 4.5],
  ['Dark Mode: Dimmed meta (surface-500 on surface-50)', dark['500'], dark['50'], 4.5],
  ['Dark Mode: Action link (primary-400 on surface-50)', primaryDark, dark['50'], 4.5],
  ['Dark Mode: Inline prose link AA (--link-prose on bg-canvas)', darkTokens['link-prose'], darkTokens['bg-canvas'], 4.5],
  ['Dark Mode: Inline prose link AA (--link-prose on bg-elevated)', darkTokens['link-prose'], darkTokens['bg-elevated'], 4.5],
  ['Dark Mode: Inline prose link AA (--link-prose on bg-muted)', darkTokens['link-prose'], darkTokens['bg-muted'], 4.5],
  ['Dark Mode: Success text on subtle bg (state-success on state-success-bg over bg-elevated)', darkTokens['state-success'], darkTokens['state-success-bg'], 4.5, darkTokens['bg-elevated']],
  ['Dark Mode: Warning text on subtle bg (state-warning on state-warning-bg over bg-elevated)', darkTokens['state-warning'], darkTokens['state-warning-bg'], 4.5, darkTokens['bg-elevated']],
  ['Dark Mode: Error text on subtle bg (state-error on state-error-bg over bg-elevated)', darkTokens['state-error'], darkTokens['state-error-bg'], 4.5, darkTokens['bg-elevated']],
  ['Dark Mode: Info text on subtle bg (state-info on state-info-bg over bg-elevated)', darkTokens['state-info'], darkTokens['state-info-bg'], 4.5, darkTokens['bg-elevated']],
  ['Dark Mode: Success text on solid bg (state-success-on-solid on state-success-solid)', darkTokens['state-success-on-solid'], darkTokens['state-success-solid'], 4.5],
  ['Dark Mode: Warning text on solid bg (state-warning-on-solid on state-warning-solid)', darkTokens['state-warning-on-solid'], darkTokens['state-warning-solid'], 4.5],
  ['Dark Mode: Error text on solid bg (state-error-on-solid on state-error-solid)', darkTokens['state-error-on-solid'], darkTokens['state-error-solid'], 4.5],
  ['Dark Mode: Info text on solid bg (state-info-on-solid on state-info-solid)', darkTokens['state-info-on-solid'], darkTokens['state-info-solid'], 4.5],
  ['Dark Mode: Chart axis tick (chart-axis on surface-100)', darkTokens['chart-axis'], dark['100'], 4.5],
  ['Dark Mode: Chart tooltip text (chart-tooltip-fg on chart-tooltip-bg)', darkTokens['chart-tooltip-fg'], darkTokens['chart-tooltip-bg'], 4.5],
  ['Dark Mode: Chart series 1 (chart-series-1 on surface-100)', darkTokens['chart-series-1'], dark['100'], 3.0],
  ['Dark Mode: Chart series 2 (chart-series-2 on surface-100)', darkTokens['chart-series-2'], dark['100'], 3.0],
  ['Dark Mode: Chart series 3 (chart-series-3 on surface-100)', darkTokens['chart-series-3'], dark['100'], 3.0],
  ['Dark Mode: Chart series 4 (chart-series-4 on surface-100)', darkTokens['chart-series-4'], dark['100'], 3.0],
  ['Dark Mode: Chart series 5 (chart-series-5 on surface-100)', darkTokens['chart-series-5'], dark['100'], 3.0],
  ['Dark Mode: Chart series 6 (chart-series-6 on surface-100)', darkTokens['chart-series-6'], dark['100'], 3.0],
  ['Dark Mode: Control border on canvas (border-control on bg-canvas)', darkTokens['border-control'], darkTokens['bg-canvas'], 3.0],
  ['Dark Mode: Control border on elevated (border-control on bg-elevated)', darkTokens['border-control'], darkTokens['bg-elevated'], 3.0],
  ['Dark Mode: Control border on muted (border-control on bg-muted)', darkTokens['border-control'], darkTokens['bg-muted'], 3.0],
  ['Dark Mode: Placeholder text on canvas (fg-placeholder on bg-canvas)', darkTokens['fg-placeholder'], darkTokens['bg-canvas'], 4.5],
  ['Dark Mode: Placeholder text on elevated (fg-placeholder on bg-elevated)', darkTokens['fg-placeholder'], darkTokens['bg-elevated'], 4.5],
  ['Dark Mode: Placeholder text on muted (fg-placeholder on bg-muted)', darkTokens['fg-placeholder'], darkTokens['bg-muted'], 4.5],
  ['Dark Mode: Overlay scrim foreground (overlay-fg on overlay-scrim)', darkTokens['overlay-fg'], darkTokens['overlay-scrim'], 4.5],
  ['Public Editorial: Primary text (fg-primary on bg-elevated)', editorialTokens['fg-primary'], editorialTokens['bg-elevated'], 4.5],
  ['Public Editorial: Secondary text (fg-secondary on bg-elevated)', editorialTokens['fg-secondary'], editorialTokens['bg-elevated'], 4.5],
  ['Public Editorial: Inline prose link AA (--link-prose on bg-canvas)', editorialTokens['link-prose'], editorialTokens['bg-canvas'], 4.5],
  ['Public Editorial: Inline prose link AA (--link-prose on bg-elevated)', editorialTokens['link-prose'], editorialTokens['bg-elevated'], 4.5],
  ['Public Editorial: Inline prose link AA (--link-prose on bg-muted)', editorialTokens['link-prose'], editorialTokens['bg-muted'], 4.5],
  ['Public Editorial: Success text on subtle bg (color-state-success on color-state-success-bg over bg-elevated)', editorialTokens['color-state-success'], editorialTokens['color-state-success-bg'], 4.5, editorialTokens['bg-elevated']],
  ['Public Editorial: Warning text on subtle bg (color-state-warning on color-state-warning-bg over bg-elevated)', editorialTokens['color-state-warning'], editorialTokens['color-state-warning-bg'], 4.5, editorialTokens['bg-elevated']],
  ['Public Editorial: Error text on subtle bg (color-state-error on color-state-error-bg over bg-elevated)', editorialTokens['color-state-error'], editorialTokens['color-state-error-bg'], 4.5, editorialTokens['bg-elevated']],
  ['Public Editorial: Info text on subtle bg (color-state-info on color-state-info-bg over bg-elevated)', editorialTokens['color-state-info'], editorialTokens['color-state-info-bg'], 4.5, editorialTokens['bg-elevated']],
  ['Public Editorial: Success text on solid bg (color-state-success-on-solid on color-state-success-solid)', editorialTokens['color-state-success-on-solid'], editorialTokens['color-state-success-solid'], 4.5],
  ['Public Editorial: Warning text on solid bg (color-state-warning-on-solid on color-state-warning-solid)', editorialTokens['color-state-warning-on-solid'], editorialTokens['color-state-warning-solid'], 4.5],
  ['Public Editorial: Error text on solid bg (color-state-error-on-solid on color-state-error-solid)', editorialTokens['color-state-error-on-solid'], editorialTokens['color-state-error-solid'], 4.5],
  ['Public Editorial: Info text on solid bg (color-state-info-on-solid on color-state-info-solid)', editorialTokens['color-state-info-on-solid'], editorialTokens['color-state-info-solid'], 4.5],
  ['Public Editorial: Control border on canvas (border-control on bg-canvas)', editorialTokens['border-control'], editorialTokens['bg-canvas'], 3.0],
  ['Public Editorial: Control border on elevated (border-control on bg-elevated)', editorialTokens['border-control'], editorialTokens['bg-elevated'], 3.0],
  ['Public Editorial: Control border on muted (border-control on bg-muted)', editorialTokens['border-control'], editorialTokens['bg-muted'], 3.0],
  ['Public Editorial: Placeholder text on canvas (fg-placeholder on bg-canvas)', editorialTokens['fg-placeholder'], editorialTokens['bg-canvas'], 4.5],
  ['Public Editorial: Placeholder text on elevated (fg-placeholder on bg-elevated)', editorialTokens['fg-placeholder'], editorialTokens['bg-elevated'], 4.5],
  ['Public Editorial: Placeholder text on muted (fg-placeholder on bg-muted)', editorialTokens['fg-placeholder'], editorialTokens['bg-muted'], 4.5],
  ['Public Editorial: Overlay scrim foreground (overlay-fg on overlay-scrim)', editorialTokens['overlay-fg'], editorialTokens['overlay-scrim'], 4.5],
  ['Public Editorial: Inverse text (fg-inverse on bg-inverse)', editorialTokens['fg-inverse'], editorialTokens['bg-inverse'], 4.5],
  ...semanticRolePairs,
  ...primaryTintPairs,
];

console.log('\n1. Contrast of the documented token pairs (WCAG 2.2 AA):');
let contrastFails = 0;
for (const [label, fg, bg, min, backdrop] of pairs) {
  if (!fg || !bg) {
    console.log(`  ✖ UNRESOLVED ${label}: token missing from src/index.css`);
    contrastFails++;
    continue;
  }
  const ratio = contrast(fg, bg, backdrop);
  const pass = Number.isFinite(ratio) && ratio >= min;
  if (!pass) contrastFails++;
  console.log(`  ${pass ? '✔ PASS' : '✖ FAIL'} ${label}: ${Number.isFinite(ratio) ? ratio.toFixed(2) : 'NaN'}:1 (min ${min}:1)`);
}

const REQUIRED_FONT_WEIGHT_RANGES = [
  { family: 'Inter', min: 100, max: 900 },
  { family: 'Space Grotesk', min: 300, max: 700 },
  { family: 'JetBrains Mono', min: 400, max: 800 },
];

function parseFontFaces(cssText) {
  const faces = new Map();
  for (const m of cssText.matchAll(/@font-face\s*\{([\s\S]*?)\}/g)) {
    const block = m[1];
    const familyMatch = block.match(/font-family\s*:\s*['"]?([^'";]+)['"]?\s*;/i);
    const weightMatch = block.match(/font-weight\s*:\s*(\d+)(?:\s+(\d+))?\s*;/i);
    if (!familyMatch) continue;
    const family = familyMatch[1].trim();
    const min = weightMatch ? Number(weightMatch[1]) : NaN;
    const max = weightMatch ? Number(weightMatch[2] ?? weightMatch[1]) : NaN;
    faces.set(family, { min, max, declared: weightMatch ? `${min} ${max}` : 'missing' });
  }
  return faces;
}

const fontFaces = parseFontFaces(css);
console.log('\n1b. Variable @font-face weight ranges (native OpenType fvar axes):');
let fontWeightFails = 0;
for (const req of REQUIRED_FONT_WEIGHT_RANGES) {
  const face = fontFaces.get(req.family);
  const pass =
    Boolean(face) &&
    Number.isFinite(face.min) &&
    Number.isFinite(face.max) &&
    face.min <= req.min &&
    face.max >= req.max;
  if (!pass) fontWeightFails++;
  console.log(
    `  ${pass ? '✔ PASS' : '✖ FAIL'} @font-face "${req.family}": declared ${face ? face.declared : 'missing'} (expected ${req.min} ${req.max})`
  );
}

const REQUIRED_THEME_SHADOW_TOKENS = [
  'shadow-2xs',
  'shadow-xs',
  'shadow-sm',
  'shadow-md',
  'shadow-lg',
  'shadow-xl',
  'shadow-2xl',
  'shadow-elevation-1',
  'shadow-elevation-2',
  'shadow-elevation-3',
];

console.log('\n1c. Theme shadow tokens & CSS box-shadow contract:');
let shadowContractFails = 0;
for (const tokenName of REQUIRED_THEME_SHADOW_TOKENS) {
  const value = themeAllProps[tokenName];
  if (!value) {
    shadowContractFails++;
    console.log(`  ✖ FAIL @theme --${tokenName}: missing from @theme block`);
    continue;
  }
  const refs = Array.from(value.matchAll(/var\(\s*--([a-z0-9-]+)\s*(?:,|\))/g), (m) => m[1]).filter(
    (ref) => ref !== 'tw-shadow-color'
  );
  const hasRawColor = /(?:rgba?\(|#[0-9a-fA-F]{3,8}\b)/i.test(value);
  const missingRoot = refs.filter((ref) => !(ref in rootAllProps));
  const missingDark = refs.filter((ref) => !(ref in darkAllProps));
  const pass = refs.length > 0 && !hasRawColor && missingRoot.length === 0 && missingDark.length === 0;
  if (!pass) shadowContractFails++;
  if (pass) {
    console.log(`  ✔ PASS @theme --${tokenName}: resolves via ${refs.map((r) => `--${r}`).join(', ')} in :root and .dark`);
  } else {
    const reasons = [];
    if (refs.length === 0) reasons.push('does not reference any :root/.dark custom property');
    if (hasRawColor) reasons.push('contains raw color literal');
    if (missingRoot.length > 0) reasons.push(`missing in :root (${missingRoot.map((r) => `--${r}`).join(', ')})`);
    if (missingDark.length > 0) reasons.push(`missing in .dark (${missingDark.map((r) => `--${r}`).join(', ')})`);
    console.log(`  ✖ FAIL @theme --${tokenName}: ${reasons.join('; ')}`);
  }
}

function isVarOnlyBoxShadow(value) {
  let i = 0;
  const len = value.length;
  let count = 0;

  while (i < len) {
    while (i < len && /\s/.test(value[i])) i++;
    if (count > 0) {
      if (value[i] !== ',') return false;
      i++;
      while (i < len && /\s/.test(value[i])) i++;
    }
    if (!value.slice(i, i + 4).toLowerCase().startsWith('var(')) return false;
    i += 4;
    while (i < len && /\s/.test(value[i])) i++;
    if (value[i] !== '-' || value[i + 1] !== '-') return false;
    i += 2;
    const nameStart = i;
    while (i < len && /[a-z0-9-]/i.test(value[i])) i++;
    if (i === nameStart) return false;
    while (i < len && /\s/.test(value[i])) i++;
    if (value[i] === ',') {
      i++;
      let depth = 1;
      while (i < len && depth > 0) {
        if (value[i] === '(') depth++;
        else if (value[i] === ')') depth--;
        i++;
      }
      if (depth !== 0) return false;
    } else if (value[i] === ')') {
      i++;
    } else {
      return false;
    }
    count++;
    while (i < len && /\s/.test(value[i])) i++;
  }
  return count > 0;
}

const cssWithoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
const rawCssBoxShadows = [];
for (const m of cssWithoutComments.matchAll(/(?<![a-zA-Z0-9_-])box-shadow\s*:\s*([^;]+);/g)) {
  const rawVal = m[1].trim();
  const normalized = rawVal.replace(/\s*!important$/i, '').trim();
  const isKeyword = /^(?:none|initial|inherit|unset)$/i.test(normalized);
  const isVarOnly = isVarOnlyBoxShadow(normalized);
  if (!isKeyword && !isVarOnly) {
    rawCssBoxShadows.push(rawVal.replace(/\s+/g, ' '));
  }
}
if (rawCssBoxShadows.length === 0) {
  console.log('  ✔ PASS Raw hardcoded box-shadow declarations in CSS: 0');
} else {
  shadowContractFails += rawCssBoxShadows.length;
  console.log(`  ✖ FAIL Raw hardcoded box-shadow declarations in CSS: ${rawCssBoxShadows.length}`);
  for (const item of rawCssBoxShadows) {
    console.log(`      - box-shadow: ${item};`);
  }
}

// ------------------------------------------------------------------ scan ---
// Whole-line comments and block comments only. `//` inside a URL string once
// swallowed the rest of the line and hid real violations.
// shortcut: trailing `// note` on a code line is not stripped, revisit if it
// produces a false positive.
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

function walk(dir, list = []) {
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (fs.statSync(full).isDirectory()) {
      if (!['node_modules', 'dist', '.git'].includes(entry)) walk(full, list);
    } else if (/\.(tsx?|jsx)$/.test(entry)) {
      list.push(full);
    }
  }
  return list;
}

const EXEMPT = /token-exempt-file:\s*(.+)/;
const UTILITY =
  '(?:bg|text|border(?:-[tblrxyse])?|ring(?:-offset)?|divide(?:-[xy])?|from|to|via|fill|stroke|outline|decoration|accent|caret|shadow|placeholder)';
const RAW_NEUTRAL_PALETTES = 'slate|gray|zinc|neutral|stone';
const RAW_CHROMATIC_PALETTES =
  'red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|violet|purple|fuchsia|pink|rose';
const DEPRECATED_TAILWIND_V3_RE =
  /(?<![a-zA-Z0-9_-])(?:bg-gradient-to-[a-z0-9-]*|flex-shrink-[a-z0-9[\]._-]*|flex-grow(?:-[a-z0-9[\]._-]+)?(?![a-zA-Z0-9_:-]))/g;
const DARK_DOUBLE_INVERTED_BG_RE =
  /(?<![a-zA-Z0-9_:-])dark:(?:[a-z-]+:)*(?:bg|from|via|to)-surface-(?:700|800|900)(?:\/\d{1,3})?\b/g;
const DARK_DOUBLE_INVERTED_TEXT_RE =
  /(?<![a-zA-Z0-9_:-])dark:(?:[a-z-]+:)*text-surface-(?:50|100|200)(?:\/\d{1,3})?\b/g;
const LEGACY_SURFACE_REF_RE = /\bsurface-\d{2,3}\b/g;
const UNBACKED_ANIMATION_RE =
  /(?<![a-zA-Z0-9_-])(?:animate-in|animate-out|animate-fade-in|fade-in(?:-\d+)?|fade-out(?:-\d+)?|zoom-in(?:-\d+)?|zoom-out(?:-\d+)?|slide-in-from-[a-z0-9[\]%/-]+|slide-out-to-[a-z0-9[\]%/-]+|shake-in-\d+)\b/g;
const RADIX_OVERLAY_PRIMITIVE_RE =
  /(?:^|\/)components\/ui\/(?:Dialog|AlertDialog|Drawer|Sheet|DropdownMenu|Tooltip|select|Toast)\.tsx$/;
const RAW_OVERLAY_SHADOW_RE =
  /(?<![a-zA-Z0-9_-])shadow-(?:2xs|xs|sm|md|lg|xl|2xl)\b/g;
const Z_CUSTOM_PROP_RE = /--z-[a-z0-9-]+/g;
const RAW_NUMERIC_Z_RE =
  /(?<![a-zA-Z0-9_:-])(?:[a-z0-9-]+:)*-?z-(?:\d+|\[(?:-?\d+)\])(?![a-zA-Z0-9_-])/g;
const ARBITRARY_TEXT_PX_RE = /(?<![a-zA-Z0-9_-])text-\[(\d+(?:\.\d+)?)px\]/g;
const findings = {
  forbiddenPalette: [],
  rawChromaticPalette: [],
  invalidShade: [],
  rawHex: [],
  overflowRisk: [],
  iconA11y: [],
  stateOpacityContrast: [],
  stateTextOpacityDimming: [],
  rawControlContrast: [],
  buttonBorderContrast: [],
  deprecatedTailwindV3: [],
  darkDoubleInvertedBg: [],
  darkDoubleInvertedText: [],
  samePolaritySurfacePairing: [],
  conflictingBgUtilities: [],
  invertedDarkSurfaceLightText: [],
  invertedInlineStyle: [],
  textWhiteOnLightSurface: [],
  unDarkPrimaryTint: [],
  lowContrastSurface400Text: [],
  unscopedPrimaryText: [],
  unbackedAnimation: [],
  rawOverlayShadow: [],
  undefinedZToken: [],
  rawNumericZIndex: [],
  sub10pxText: [],
  surface950: [],
  whiteBlack: [],
  whiteBlackOpacity: [],
  arbitraryTextPx: [],
};
const exemptions = [];

function isTestFile(srcRel) {
  const norm = srcRel.replace(/\\/g, '/');
  return /(?:^|\/)__tests__\//.test(norm) || /\.(?:test|spec)\.[jt]sx?$/.test(norm);
}

function isPublicEditorialFile(srcRel, content) {
  const norm = srcRel.replace(/\\/g, '/');
  if (
    norm === 'layouts/PublicLayout.tsx' ||
    norm.startsWith('components/landing/') ||
    /^pages\/[^/]+\.[jt]sx?$/.test(norm)
  ) {
    return true;
  }
  return /\bpublic-editorial\b/.test(content);
}

const files = walk(SRC_DIR);
console.log(`\n2. Scanning ${files.length} source files for contract violations:`);

/**
 * A button carries an accessible name when it renders text. Regexes cannot tell
 * `{busy ? 'Saving…' : 'Save'}` (named) from `{busy && <Loader />}` (icon-only),
 * and they miss multiline tags altogether — hence the AST.
 *
 * Rule: a JSX expression names the button unless it renders JSX. An expression
 * that renders JSX names it only when text is found inside those elements, so an
 * icon never counts. Attribute values are never traversed, so `className="w-4"`
 * cannot masquerade as a name.
 */
function childrenNameTheButton(node) {
  if (ts.isJsxText(node)) return node.getText().trim().length > 0;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text.trim().length > 0;
  if (ts.isTemplateExpression(node)) {
    return node.head.text.trim().length > 0 || node.templateSpans.some((s) => s.literal.text.trim().length > 0);
  }
  if (ts.isJsxExpression(node)) return Boolean(node.expression) && childrenNameTheButton(node.expression);
  if (ts.isJsxSelfClosingElement(node)) return false;
  if (ts.isJsxElement(node) || ts.isJsxFragment(node)) return node.children.some(childrenNameTheButton);
  if (!containsJsx(node)) return true;
  let named = false;
  ts.forEachChild(node, (child) => {
    if (!named && childrenNameTheButton(child)) named = true;
  });
  return named;
}

function containsJsx(node) {
  if (ts.isJsxElement(node) || ts.isJsxFragment(node) || ts.isJsxSelfClosingElement(node)) return true;
  let found = false;
  ts.forEachChild(node, (child) => {
    if (!found && containsJsx(child)) found = true;
  });
  return found;
}

const STATE_SOLID_BG_RE =
  /(?<![a-zA-Z0-9_:-])(?:(?!selection:)[a-z-]+:)*bg-state-(?:success|warning|error|info)-solid(?:\/\d{1,3})?\b/;
const STATE_HIGH_OPACITY_BG_RE =
  /(?<![a-zA-Z0-9_:-])(?:(?!selection:)[a-z-]+:)*bg-state-(?:success|warning|error|info)(?:\/(?:2[5-9]|[3-9]\d|100)\b|(?![-/a-zA-Z0-9]))/;
const STATE_ON_SOLID_TEXT_RE =
  /(?<![a-zA-Z0-9_:-])(?:(?!disabled:|selection:)[a-z-]+:)*text-state-(?:success|warning|error|info)-on-solid\b/;
const STATE_TEXT_RE =
  /(?<![a-zA-Z0-9_:-])(?:(?!disabled:|selection:)[a-z-]+:)*text-(?:state-(?:success|warning|error|info)(?!-on-solid)|surface-\d{2,3}|fg-[a-z-]+|primary-\d{2,3}|accent-[a-z]+-\d{2,3}|white|black|current|inherit|muted)(?:\/\d{1,3})?(?![-a-zA-Z0-9])/;
const STATE_TEXT_ALPHA_RE =
  /(?<![a-zA-Z0-9_:-])(?:(?!disabled:|aria-disabled:|selection:)[a-z0-9[\]-]+:)*text-state-(?:success|warning|error|info)(?:-on-solid)?\/(?:[0-9]|[1-8]\d|9[0-9]|\[[^\]]+\])(?![a-zA-Z0-9_/-])/;
const STATE_CONTAINER_RE =
  /(?<![a-zA-Z0-9_:-])(?:(?:dark|sm|md|lg|xl|2xl):)*(?:bg-state-(?:success|warning|error|info)(?:-bg|\/\d{1,3})|text-state-(?:success|warning|error|info)(?!-on-solid))(?![a-zA-Z0-9_/-])/;
const DIMMED_OPACITY_RE =
  /(?<![a-zA-Z0-9_:-])(?:(?:dark|sm|md|lg|xl|2xl):)*opacity-(?:[0-9]|[1-8]\d|9[0-5])(?![a-zA-Z0-9_/-])/;
const OPACITY_REVEAL_OR_ANIM_RE =
  /(?<![a-zA-Z0-9_:-])(?:(?:group-)?hover:opacity-100|(?:group-)?focus(?:-within|-visible)?:opacity-100|animate-(?:ping|pulse)|cursor-not-allowed)\b/;
const NON_STATE_TEXT_RE =
  /(?<![a-zA-Z0-9_:-])(?:(?:dark|sm|md|lg|xl|2xl):)*text-(?:fg-[a-z-]+|surface-\d{2,3}|primary-\d{2,3}|white|black)(?:\/\d{1,3})?(?![a-zA-Z0-9_/-])/;
const DECORATIVE_CONTROL_BORDER_RE =
  /(?<![a-zA-Z0-9_:-])border-(?:surface-(?:100|200|300)(?:\/\d{1,3})?|border-default)\b/;
const ACTIVE_DECORATIVE_BUTTON_BORDER_RE =
  /(?<![a-zA-Z0-9_:-])(?:dark:)?border-border-default(?:\/\d{1,3})?\b/;
const FULL_PERIMETER_BORDER_RE =
  /(?<![a-zA-Z0-9_:-])border(?:-(?:2|4|8|\[\d+[^\]]*\]))?(?![a-zA-Z0-9_-])/;
const DIRECTIONAL_BORDER_RE =
  /(?<![a-zA-Z0-9_:-])border-[tblrxyse](?:-(?:\d+|\[[^\]]+\]))?(?![a-zA-Z0-9_-])/;
const HIGH_CONTRAST_FILLED_BUTTON_BG_RE =
  /(?<![a-zA-Z0-9_:-])bg-(?:primary-(?:fill|500|600|700)|state-(?:success|warning|error|info)-solid|inverse)(?![a-zA-Z0-9_/-])/;
const CHROMATIC_SOLID_CONTAINER_RE =
  /(?<![a-zA-Z0-9_:-])(?:bg-state-(?:success|warning|error|info)-solid|bg-primary-(?:fill|500|600|700)|(?:from|via|to)-state-(?:success|warning|error|info)(?![-a-zA-Z0-9/])|(?:from|via|to)-primary-(?:500|600|700)(?![-a-zA-Z0-9/]))/;
const OPAQUE_CONTRASTING_FILL_ON_BANNER_RE =
  /(?<![a-zA-Z0-9_:-])bg-(?:surface-50|canvas|elevated)(?![a-zA-Z0-9_/-])/;
const BUTTON_PRIMITIVE_FILE_RE = /(?:^|\/)components\/ui\/(?:Button|IconButton)\.tsx$/;
const LOW_CONTRAST_PLACEHOLDER_RE =
  /(?<![a-zA-Z0-9_:-])(?:placeholder:text-surface-(?:300|400|500|900\/40)|placeholder-surface-300)\b/;
const OPAQUE_LIGHT_SURFACE_BG_RE =
  /(?<![a-zA-Z0-9_:-])bg-surface-(?:50|100|200)(?:\/(?:[5-9]\d|100))?(?![a-zA-Z0-9_/-])/;
const OPAQUE_DARK_SURFACE_BG_RE =
  /(?<![a-zA-Z0-9_:-])bg-surface-(?:700|800|900)(?:\/(?:[5-9]\d|100))?(?![a-zA-Z0-9_/-])/;
const UNPREFIXED_DARK_SURFACE_BG_RE =
  /(?<![a-zA-Z0-9_:-])(?:bg|from|via|to)-surface-(?:800|900)(?:\/\d{1,3})?(?![a-zA-Z0-9_/-])/;
const INTERACTIVE_DARK_SURFACE_BG_RE =
  /(?<![a-zA-Z0-9_:-])(?:hover|focus|focus-visible|active|group-hover):(?:bg|from|via|to)-surface-(?:800|900)(?:\/\d{1,3})?(?![a-zA-Z0-9_/-])/;
const NON_INVERTING_LIGHT_TEXT_RE =
  /(?<![a-zA-Z0-9_:-])text-(?:white|fg-primary|fg-inverse|primary-(?:50|100|200|300|400))(?:\/\d{1,3})?(?![a-zA-Z0-9_/-])/;
const INTERACTIVE_NON_INVERTING_LIGHT_TEXT_RE =
  /(?<![a-zA-Z0-9_:-])(?:hover|focus|focus-visible|active|group-hover):text-(?:white|fg-primary|fg-inverse|primary-(?:50|100|200|300|400))(?:\/\d{1,3})?(?![a-zA-Z0-9_/-])/;
const TEXT_WHITE_RE =
  /(?<![a-zA-Z0-9_:-])text-white(?:\/\d{1,3})?(?![a-zA-Z0-9_/-])/;
const INTERACTIVE_TEXT_WHITE_RE =
  /(?<![a-zA-Z0-9_:-])(?:hover|focus|focus-visible|active|group-hover):text-white(?:\/\d{1,3})?(?![a-zA-Z0-9_/-])/;
const LIGHT_SURFACE_TEXT_RE =
  /(?<![a-zA-Z0-9_:-])text-surface-(?:50|100|200)(?:\/\d{1,3})?(?![a-zA-Z0-9_/-])/;
const DARK_SURFACE_TEXT_RE =
  /(?<![a-zA-Z0-9_:-])text-surface-(?:700|800|900)(?:\/\d{1,3})?(?![a-zA-Z0-9_/-])/;
const LOW_CONTRAST_SURFACE_400_TEXT_RE =
  /(?<![a-zA-Z0-9_:-])(?:dark:)?text-surface-400(?:\/\d{1,3})?(?![a-zA-Z0-9_-])/;
const DARK_TEXT_SURFACE_400_RE =
  /(?<![a-zA-Z0-9_:-])dark:text-surface-400(?:\/\d{1,3})?(?![a-zA-Z0-9_-])/;
const UNSCOPED_PRIMARY_600_TEXT_RE =
  /(?<![a-zA-Z0-9_:-])text-primary-600(?:\/\d{1,3})?(?![a-zA-Z0-9_-])/;
const UNSCOPED_PRIMARY_600_STATE_TEXT_RE =
  /(?<![a-zA-Z0-9_:-])((?:group-)?hover|focus(?:-visible)?|active):text-primary-600(?:\/\d{1,3})?(?![a-zA-Z0-9_-])/;
const UNSCOPED_PRIMARY_400_TEXT_RE =
  /(?<![a-zA-Z0-9_:-])(?:(?:(?:group-)?hover|focus(?:-visible)?|active):)?text-primary-400(?:\/\d{1,3})?(?![a-zA-Z0-9_-])/;
const DARK_ONLY_CONTAINER_BG_RE =
  /(?<![a-zA-Z0-9_:-])bg-(?:overlay-scrim|inverse|primary-(?:900|950)|surface-950|black)(?:\/\d{1,3})?(?![a-zA-Z0-9_/-])/;
const ANY_BG_CLASS_RE =
  /(?<![a-zA-Z0-9_:-])(?:bg-(?:canvas|elevated|muted|inverse|primary|surface|state|overlay|white|black|transparent|linear|radial|conic|\[)|(?:from|via|to)-)/;
const INTERACTIVE_ANY_BG_CLASS_RE =
  /(?<![a-zA-Z0-9_:-])(?:hover|focus|focus-visible|active|group-hover):(?:bg-(?:canvas|elevated|muted|inverse|primary|surface|state|overlay|white|black|transparent|linear|radial|conic|\[)|(?:from|via|to)-)/;
const INLINE_STYLE_PROP_NAMES = new Set(['style', 'contentStyle', 'itemStyle', 'labelStyle']);
const INLINE_DARK_SURFACE_BG_RE =
  /var\(\s*--(?:color-)?surface-(?:800|900)\s*(?:,[^)]*)?\)/;
const INLINE_BAD_ON_DARK_SURFACE_FG_RE =
  /(?:var\(\s*--(?:(?:color-)?(?:fg-(?:primary|secondary|inverse|placeholder)|primary-\d{2,3}|surface-(?:300|400|500|600|700|800|900)|state-(?:success|warning|error|info)(?!-on-solid)))\s*(?:,[^)]*)?\)|(?:^|\s)(?:white|#fff(?:fff)?)(?=\s|$))/i;
const NON_COLOR_BG_UTILITY_RE =
  /^bg-(?:linear|radial|conic|gradient|none|auto|cover|contain|fixed|local|scroll|clip|origin|blend|repeat|no-repeat|top|bottom|left|right|center)(?:$|-)/;
const NON_COLOR_ARBITRARY_BG_RE =
  /^bg-\[(?:url\(|linear-gradient\(|radial-gradient\(|conic-gradient\(|repeating-|length:|position:|size:|image:)/;

function findUnprefixedBgColorUtilities(classString) {
  return classString
    .trim()
    .split(/\s+/)
    .filter((token) => {
      if (!token.startsWith('bg-')) return false;
      if (token.includes(':')) return false;
      if (NON_COLOR_BG_UTILITY_RE.test(token) || NON_COLOR_ARBITRARY_BG_RE.test(token)) return false;
      return true;
    });
}

const PRIMARY_LIGHT_TINT_BG_RE =
  /(?<![a-zA-Z0-9_:-])((?:(?:[a-z0-9-]+|data-\[[^\]]+\]):)*)bg-primary-(?:50|100)(?:\/\d{1,3})?(?![a-zA-Z0-9_-])/g;

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findUnDarkPrimaryTintTokens(classText) {
  const missing = [];
  for (const m of classText.matchAll(PRIMARY_LIGHT_TINT_BG_RE)) {
    const prefix = m[1];
    if (/(?:^|:)(?:dark|selection):/.test(prefix)) continue;
    const escapedPrefix = escapeRegExp(prefix);
    const hasDarkOverride = prefix
      ? new RegExp(`(?<![a-zA-Z0-9_:-])(?:dark:${escapedPrefix}|${escapedPrefix}dark:)bg-`).test(classText)
      : /(?<![a-zA-Z0-9_:-])dark:bg-/.test(classText);
    if (!hasDarkOverride) {
      missing.push(m[0]);
    }
  }
  return missing;
}

function findUnscopedPrimaryTextTokens(classText, { allowLight400 = false } = {}) {
  const bad = [];
  const rest600 = classText.match(UNSCOPED_PRIMARY_600_TEXT_RE)?.[0];
  if (rest600 && !/(?<![a-zA-Z0-9_:-])dark:text-/.test(classText)) {
    bad.push(rest600);
  }
  const state600 = classText.match(UNSCOPED_PRIMARY_600_STATE_TEXT_RE);
  if (state600) {
    const pfx = escapeRegExp(state600[1]);
    const hasDarkStateOverride = new RegExp(`(?<![a-zA-Z0-9_:-])(?:dark:${pfx}:text-|${pfx}:dark:text-)`).test(classText);
    if (!hasDarkStateOverride) {
      bad.push(state600[0]);
    }
  }
  if (!allowLight400) {
    const light400 = classText.match(UNSCOPED_PRIMARY_400_TEXT_RE)?.[0];
    if (light400) {
      bad.push(light400);
    }
  }
  return bad;
}

function isNativeCheckboxOrRadio(openingNode, sourceFile) {
  if (openingNode.tagName.getText(sourceFile) !== 'input') return false;
  return openingNode.attributes.properties.some((attr) => {
    if (!ts.isJsxAttribute(attr) || attr.name.getText(sourceFile) !== 'type' || !attr.initializer) return false;
    if (ts.isStringLiteral(attr.initializer)) {
      return attr.initializer.text === 'checkbox' || attr.initializer.text === 'radio';
    }
    if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression && ts.isStringLiteral(attr.initializer.expression)) {
      return attr.initializer.expression.text === 'checkbox' || attr.initializer.expression.text === 'radio';
    }
    return false;
  });
}

function unwrapParens(node) {
  let cur = node;
  while (cur && ts.isParenthesizedExpression(cur)) cur = cur.expression;
  return cur;
}

function getDisabledSpec(openingNode, sourceFile) {
  const attr = openingNode.attributes.properties.find(
    (p) => ts.isJsxAttribute(p) && p.name.getText(sourceFile) === 'disabled'
  );
  if (!attr || !ts.isJsxAttribute(attr)) return null;
  if (!attr.initializer) return { alwaysDisabled: true };
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    const expr = unwrapParens(attr.initializer.expression);
    if (expr.kind === ts.SyntaxKind.TrueKeyword) return { alwaysDisabled: true };
    if (expr.kind === ts.SyntaxKind.FalseKeyword) return null;
    if (ts.isPrefixUnaryExpression(expr) && expr.operator === ts.SyntaxKind.ExclamationToken) {
      const inner = unwrapParens(expr.operand);
      return {
        alwaysDisabled: false,
        disabledWhenExprText: expr.getText(sourceFile).replace(/\s+/g, ''),
        enabledWhenExprText: inner.getText(sourceFile).replace(/\s+/g, ''),
      };
    }
    return {
      alwaysDisabled: false,
      disabledWhenExprText: expr.getText(sourceFile).replace(/\s+/g, ''),
      enabledWhenExprText: null,
    };
  }
  return null;
}

function extractClassVariants(node, sourceFile, disabledSpec = null) {
  if (!node) return [''];
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return [node.text];
  }
  if (ts.isJsxExpression(node)) {
    return node.expression ? extractClassVariants(node.expression, sourceFile, disabledSpec) : [''];
  }
  if (ts.isParenthesizedExpression(node)) {
    return extractClassVariants(node.expression, sourceFile, disabledSpec);
  }
  if (ts.isTemplateExpression(node)) {
    let variants = [node.head.text];
    for (const span of node.templateSpans) {
      const exprVariants = extractClassVariants(span.expression, sourceFile, disabledSpec);
      const next = [];
      for (const prefix of variants) {
        for (const ev of exprVariants) {
          next.push(`${prefix} ${ev} ${span.literal.text}`);
        }
      }
      variants = next.slice(0, 64);
    }
    return variants;
  }
  if (ts.isConditionalExpression(node)) {
    if (disabledSpec && !disabledSpec.alwaysDisabled) {
      const condText = unwrapParens(node.condition).getText(sourceFile).replace(/\s+/g, '');
      if (disabledSpec.enabledWhenExprText && condText === disabledSpec.enabledWhenExprText) {
        return extractClassVariants(node.whenTrue, sourceFile, disabledSpec);
      }
      if (disabledSpec.disabledWhenExprText && condText === disabledSpec.disabledWhenExprText) {
        return extractClassVariants(node.whenFalse, sourceFile, disabledSpec);
      }
    }
    return [
      ...extractClassVariants(node.whenTrue, sourceFile, disabledSpec),
      ...extractClassVariants(node.whenFalse, sourceFile, disabledSpec),
    ];
  }
  if (ts.isBinaryExpression(node)) {
    if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      if (disabledSpec && !disabledSpec.alwaysDisabled) {
        const leftText = unwrapParens(node.left).getText(sourceFile).replace(/\s+/g, '');
        if (disabledSpec.disabledWhenExprText && leftText === disabledSpec.disabledWhenExprText) {
          return [''];
        }
      }
      return ['', ...extractClassVariants(node.right, sourceFile, disabledSpec)];
    }
    if (node.operatorToken.kind === ts.SyntaxKind.BarBarToken || node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
      return [
        ...extractClassVariants(node.left, sourceFile, disabledSpec),
        ...extractClassVariants(node.right, sourceFile, disabledSpec),
      ];
    }
  }
  if (ts.isObjectLiteralExpression(node)) {
    const out = [''];
    for (const prop of node.properties) {
      if (ts.isPropertyAssignment(prop) && (ts.isStringLiteral(prop.name) || ts.isNoSubstitutionTemplateLiteral(prop.name))) {
        out.push(prop.name.text);
      }
    }
    return out;
  }
  if (ts.isCallExpression(node)) {
    let variants = [''];
    for (const arg of node.arguments) {
      const argVariants = extractClassVariants(arg, sourceFile, disabledSpec);
      const next = [];
      for (const prefix of variants) {
        for (const av of argVariants) {
          next.push(prefix && av ? `${prefix} ${av}` : prefix || av);
        }
      }
      variants = next.slice(0, 64);
    }
    return variants;
  }
  return [stripComments(node.getText(sourceFile))];
}

function collectClassSegments(node) {
  const segments = [];
  const walkExpr = (n) => {
    if (!n) return;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      segments.push(n.text);
      return;
    }
    if (ts.isTemplateExpression(n)) {
      segments.push(n.head.text);
      for (const span of n.templateSpans) {
        walkExpr(span.expression);
        segments.push(span.literal.text);
      }
      return;
    }
    if (ts.isJsxExpression(n)) {
      walkExpr(n.expression);
      return;
    }
    ts.forEachChild(n, walkExpr);
  };
  walkExpr(node);
  return segments;
}

function getUnconditionalBgSurfacePolarity(initializer) {
  let staticText = '';
  if (ts.isStringLiteral(initializer)) {
    staticText = initializer.text;
  } else if (ts.isJsxExpression(initializer) && initializer.expression) {
    const expr = initializer.expression;
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
      staticText = expr.text;
    } else if (ts.isCallExpression(expr)) {
      staticText = expr.arguments
        .filter((a) => ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a))
        .map((a) => a.text)
        .join(' ');
    }
  }
  if (!staticText) return null;
  const lightBg = staticText.match(OPAQUE_LIGHT_SURFACE_BG_RE)?.[0];
  if (lightBg) return { polarity: 'light', token: lightBg };
  const darkBg = staticText.match(OPAQUE_DARK_SURFACE_BG_RE)?.[0];
  if (darkBg) return { polarity: 'dark', token: darkBg };
  if (ANY_BG_CLASS_RE.test(staticText)) return { polarity: 'other', token: null };
  return null;
}

function isAriaHiddenTrue(openingNode, sourceFile) {
  return openingNode.attributes.properties.some((attr) => {
    if (!ts.isJsxAttribute(attr) || attr.name.getText(sourceFile) !== 'aria-hidden') return false;
    if (!attr.initializer) return true;
    if (ts.isStringLiteral(attr.initializer)) return attr.initializer.text === 'true';
    if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
      return attr.initializer.expression.kind === ts.SyntaxKind.TrueKeyword;
    }
    return false;
  });
}

function scanAst(rel, raw, filePath, isAuthenticatedAppFile) {
  const sourceFile = ts.createSourceFile(
    rel,
    raw,
    ts.ScriptTarget.Latest,
    true,
    /\.(tsx|jsx)$/.test(filePath) ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const checkButtonBorderContrast = (openingNode, inheritedState) => {
    const tag = openingNode.tagName.getText(sourceFile);
    const hasRoleButton = openingNode.attributes.properties.some((attr) => {
      if (!ts.isJsxAttribute(attr) || attr.name.getText(sourceFile) !== 'role' || !attr.initializer) return false;
      if (ts.isStringLiteral(attr.initializer)) return attr.initializer.text === 'button';
      if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression && ts.isStringLiteral(attr.initializer.expression)) {
        return attr.initializer.expression.text === 'button';
      }
      return false;
    });
    const isButtonPrimitive = tag === 'Button' || tag === 'IconButton';
    if (tag !== 'button' && !isButtonPrimitive && !hasRoleButton) return;

    const disabledSpec = getDisabledSpec(openingNode, sourceFile);
    if (disabledSpec?.alwaysDisabled) return;

    const classAttr = openingNode.attributes.properties.find(
      (attr) => ts.isJsxAttribute(attr) && attr.name.getText(sourceFile) === 'className'
    );
    if (!classAttr || !ts.isJsxAttribute(classAttr) || !classAttr.initializer) return;

    const activeVariants = extractClassVariants(classAttr.initializer, sourceFile, disabledSpec);
    const line = sourceFile.getLineAndCharacterOfPosition(classAttr.getStart(sourceFile)).line + 1;
    const inheritedChromaticContainer = Boolean(inheritedState?.chromaticSolidContainer);

    for (const variantText of activeVariants) {
      const borderMatch = variantText.match(ACTIVE_DECORATIVE_BUTTON_BORDER_RE)?.[0];
      if (!borderMatch) continue;
      // Exempt directional-only dividers (e.g. border-b / border-l) on raw buttons without a full-perimeter border.
      if (!isButtonPrimitive && DIRECTIONAL_BORDER_RE.test(variantText) && !FULL_PERIMETER_BORDER_RE.test(variantText)) {
        continue;
      }
      // Exempt high-contrast filled buttons (WCAG 2.2 SC 1.4.11: contrasting fill identifies boundary).
      if (HIGH_CONTRAST_FILLED_BUTTON_BG_RE.test(variantText)) {
        continue;
      }
      if (inheritedChromaticContainer && OPAQUE_CONTRASTING_FILL_ON_BANNER_RE.test(variantText)) {
        continue;
      }
      const elementLabel = hasRoleButton && tag !== 'button' && !isButtonPrimitive ? `<${tag} role="button">` : `<${tag}>`;
      findings.buttonBorderContrast.push(
        `${rel}:${line} (${elementLabel} uses ${borderMatch}; use border-border-control or inherit from Button/IconButton)`
      );
      break;
    }
  };
  const checkRawFormControlContrast = (openingNode) => {
    const tag = openingNode.tagName.getText(sourceFile);
    if (tag !== 'input' && tag !== 'select' && tag !== 'textarea') return;
    const classAttr = openingNode.attributes.properties.find(
      (attr) => ts.isJsxAttribute(attr) && attr.name.getText(sourceFile) === 'className'
    );
    if (!classAttr || !ts.isJsxAttribute(classAttr) || !classAttr.initializer) return;
    const text = stripComments(classAttr.initializer.getText(sourceFile));
    const line = sourceFile.getLineAndCharacterOfPosition(classAttr.getStart(sourceFile)).line + 1;
    const borderMatch = text.match(DECORATIVE_CONTROL_BORDER_RE);
    if (borderMatch) {
      findings.rawControlContrast.push(
        `${rel}:${line} (<${tag}> uses ${borderMatch[0]}; use border-border-control)`
      );
    }
    const placeholderMatch = text.match(LOW_CONTRAST_PLACEHOLDER_RE);
    if (placeholderMatch) {
      findings.rawControlContrast.push(
        `${rel}:${line} (<${tag}> uses ${placeholderMatch[0]}; use placeholder:text-fg-placeholder)`
      );
    }
  };
  const extractInlineStyleEntries = (expr) => {
    const entries = [];
    const walkStyleExpr = (n) => {
      if (!n) return;
      if (ts.isJsxExpression(n)) {
        walkStyleExpr(n.expression);
        return;
      }
      if (ts.isParenthesizedExpression(n)) {
        walkStyleExpr(n.expression);
        return;
      }
      if (ts.isConditionalExpression(n)) {
        walkStyleExpr(n.whenTrue);
        walkStyleExpr(n.whenFalse);
        return;
      }
      if (ts.isBinaryExpression(n)) {
        walkStyleExpr(n.left);
        walkStyleExpr(n.right);
        return;
      }
      if (ts.isObjectLiteralExpression(n)) {
        for (const prop of n.properties) {
          if (!ts.isPropertyAssignment(prop)) continue;
          const propName = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) || ts.isNoSubstitutionTemplateLiteral(prop.name)
            ? prop.name.text
            : null;
          if (!propName) continue;
          const values = collectClassSegments(prop.initializer);
          const propLine = sourceFile.getLineAndCharacterOfPosition(prop.getStart(sourceFile)).line + 1;
          for (const val of values) {
            entries.push({ propName, value: val, line: propLine });
          }
        }
      }
    };
    walkStyleExpr(expr);
    return entries;
  };

  const checkInlineStyleContracts = (openingNode) => {
    if (!isAuthenticatedAppFile) return;
    let darkBgMatch = null;
    const badFgMatches = [];
    for (const attr of openingNode.attributes.properties) {
      if (!ts.isJsxAttribute(attr) || !attr.initializer) continue;
      const attrName = attr.name.getText(sourceFile);
      if (!INLINE_STYLE_PROP_NAMES.has(attrName)) continue;
      const entries = extractInlineStyleEntries(attr.initializer);
      for (const entry of entries) {
        if (entry.propName === 'backgroundColor' || entry.propName === 'background') {
          const m = entry.value.match(INLINE_DARK_SURFACE_BG_RE)?.[0];
          if (m && !darkBgMatch) {
            darkBgMatch = { token: m, attrName, line: entry.line };
          }
        } else if (entry.propName === 'color') {
          const m = entry.value.match(INLINE_BAD_ON_DARK_SURFACE_FG_RE)?.[0]?.trim();
          if (m) {
            badFgMatches.push({ token: m, attrName, line: entry.line });
          }
        }
      }
    }
    if (darkBgMatch && badFgMatches.length > 0) {
      const fgSummary = badFgMatches.map((f) => `${f.attrName}:${f.token}`).join(', ');
      findings.invertedInlineStyle.push(
        `${rel}:${darkBgMatch.line} (${darkBgMatch.attrName}:${darkBgMatch.token} + ${fgSummary})`
      );
    }
  };

  const checkClassAttrContracts = (openingNode, classAttr, attrName, jsxChildren, inheritedState, isPrimaryClassName) => {
    const inheritedBg = inheritedState?.polarityBg ?? null;
    const inheritedDarkSurf = inheritedState?.darkSurf ?? null;
    const inheritedLightSurf = inheritedState?.lightSurf ?? null;
    const inheritedStateContainer = inheritedState?.stateContainer ?? null;
    const inheritedChromaticContainer = Boolean(inheritedState?.chromaticSolidContainer);
    const inheritedDarkOnlyContainer = Boolean(inheritedState?.darkOnlyContainer);
    const line = sourceFile.getLineAndCharacterOfPosition(classAttr.getStart(sourceFile)).line + 1;
    const attrLabel = isPrimaryClassName ? '' : `${attrName} `;

    const isAriaHidden = isAriaHiddenTrue(openingNode, sourceFile);
    const isCheckboxOrRadio = isNativeCheckboxOrRadio(openingNode, sourceFile);
    const isDisabledEl = openingNode.attributes.properties.some(
      (attr) => ts.isJsxAttribute(attr) && attr.name.getText(sourceFile) === 'disabled' && !attr.initializer
    );
    const hasTextChildren = isPrimaryClassName && jsxChildren.some(childrenNameTheButton);
    const variants = extractClassVariants(classAttr.initializer, sourceFile);
    let directDarkSurfFlagged = false;
    let directWhiteOnLightFlagged = false;
    let stateDimmingFlagged = false;
    let ownDarkSurf = null;
    let ownLightSurf = null;
    let ownStateContainer = null;
    let ownChromaticContainer = false;
    let ownDarkOnlyContainer = false;
    let allVariantsLeaveStateContainer = true;
    let allVariantsHaveOwnBg = true;
    if (isPrimaryClassName) {
      for (const variantText of variants) {
        const highOpacityMatch = variantText.match(STATE_HIGH_OPACITY_BG_RE)?.[0];
        if (highOpacityMatch) {
          const fgMatch =
            variantText.match(STATE_TEXT_RE)?.[0] ??
            variantText.match(STATE_ON_SOLID_TEXT_RE)?.[0] ??
            (hasTextChildren ? 'text children' : null);
          if (fgMatch) {
            findings.stateOpacityContrast.push(`${rel}:${line} (${highOpacityMatch} + ${fgMatch})`);
            break;
          }
        }
        const solidMatch = variantText.match(STATE_SOLID_BG_RE)?.[0];
        if (solidMatch) {
          const badFgMatch = variantText.match(STATE_TEXT_RE)?.[0];
          const hasOnSolidText = STATE_ON_SOLID_TEXT_RE.test(variantText);
          if (badFgMatch || (hasTextChildren && !hasOnSolidText)) {
            findings.stateOpacityContrast.push(`${rel}:${line} (${solidMatch} + ${badFgMatch ?? 'text children'})`);
            break;
          }
        }
      }
    }

    for (const variantText of variants) {
      const variantStateContainer = variantText.match(STATE_CONTAINER_RE)?.[0] ?? null;
      if (variantStateContainer && !ownStateContainer) {
        ownStateContainer = variantStateContainer;
      }
      if (CHROMATIC_SOLID_CONTAINER_RE.test(variantText)) {
        ownChromaticContainer = true;
      }
      if (DARK_ONLY_CONTAINER_BG_RE.test(variantText)) {
        ownDarkOnlyContainer = true;
      }
      const leavesState =
        !variantStateContainer &&
        ANY_BG_CLASS_RE.test(variantText) &&
        NON_STATE_TEXT_RE.test(variantText);
      if (!leavesState) {
        allVariantsLeaveStateContainer = false;
      }

      if (!stateDimmingFlagged && !isAriaHidden && !isDisabledEl && hasTextChildren) {
        const alphaTextMatch = variantText.match(STATE_TEXT_ALPHA_RE)?.[0];
        if (alphaTextMatch) {
          findings.stateTextOpacityDimming.push(
            `${rel}:${line} (${alphaTextMatch}; use full-opacity text-state-* or text-fg-secondary)`
          );
          stateDimmingFlagged = true;
          continue;
        }
        const effectiveStateContainer = variantStateContainer ?? (leavesState ? null : inheritedStateContainer);
        if (effectiveStateContainer && !OPACITY_REVEAL_OR_ANIM_RE.test(variantText)) {
          const dimmedOpacityMatch = variantText.match(DIMMED_OPACITY_RE)?.[0];
          if (dimmedOpacityMatch) {
            findings.stateTextOpacityDimming.push(
              `${rel}:${line} (${effectiveStateContainer} + ${dimmedOpacityMatch}; remove opacity dimming on state text)`
            );
            stateDimmingFlagged = true;
          }
        }
      }
    }

    if (isAuthenticatedAppFile) {
      const flaggedPrimaryTints = new Set();
      for (const variantText of variants) {
        for (const badTint of findUnDarkPrimaryTintTokens(variantText)) {
          if (!flaggedPrimaryTints.has(badTint)) {
            flaggedPrimaryTints.add(badTint);
            findings.unDarkPrimaryTint.push(`${rel}:${line} (${badTint})`);
          }
        }
        const darkSurfMatch = variantText.match(UNPREFIXED_DARK_SURFACE_BG_RE)?.[0];
        const interactiveDarkSurfMatch = variantText.match(INTERACTIVE_DARK_SURFACE_BG_RE)?.[0];
        const nonInvLightText = variantText.match(NON_INVERTING_LIGHT_TEXT_RE)?.[0];
        const interactiveNonInvLightText = variantText.match(INTERACTIVE_NON_INVERTING_LIGHT_TEXT_RE)?.[0];
        const hasInteractiveBgOverride = INTERACTIVE_ANY_BG_CLASS_RE.test(variantText);
        if (!directDarkSurfFlagged) {
          if (darkSurfMatch && nonInvLightText) {
            findings.invertedDarkSurfaceLightText.push(
              `${rel}:${line} (${attrLabel}${darkSurfMatch} + ${nonInvLightText})`
            );
            directDarkSurfFlagged = true;
          } else if (interactiveDarkSurfMatch && (interactiveNonInvLightText || nonInvLightText)) {
            findings.invertedDarkSurfaceLightText.push(
              `${rel}:${line} (${attrLabel}${interactiveDarkSurfMatch} + ${interactiveNonInvLightText ?? nonInvLightText})`
            );
            directDarkSurfFlagged = true;
          } else if (darkSurfMatch && interactiveNonInvLightText && !hasInteractiveBgOverride) {
            findings.invertedDarkSurfaceLightText.push(
              `${rel}:${line} (${attrLabel}${darkSurfMatch} + ${interactiveNonInvLightText})`
            );
            directDarkSurfFlagged = true;
          }
        }
        const lightBgMatch = variantText.match(OPAQUE_LIGHT_SURFACE_BG_RE)?.[0];
        const whiteTextMatch = variantText.match(TEXT_WHITE_RE)?.[0];
        const interactiveWhiteTextMatch = variantText.match(INTERACTIVE_TEXT_WHITE_RE)?.[0];
        if (!directWhiteOnLightFlagged) {
          if (lightBgMatch && whiteTextMatch) {
            findings.textWhiteOnLightSurface.push(
              `${rel}:${line} (${attrLabel}${lightBgMatch} + ${whiteTextMatch})`
            );
            directWhiteOnLightFlagged = true;
          } else if (lightBgMatch && interactiveWhiteTextMatch && !hasInteractiveBgOverride) {
            findings.textWhiteOnLightSurface.push(
              `${rel}:${line} (${attrLabel}${lightBgMatch} + ${interactiveWhiteTextMatch})`
            );
            directWhiteOnLightFlagged = true;
          }
        }
        if ((darkSurfMatch || interactiveDarkSurfMatch) && !ownDarkSurf) {
          ownDarkSurf = darkSurfMatch ?? interactiveDarkSurfMatch;
        }
        if (lightBgMatch && !ownLightSurf) ownLightSurf = lightBgMatch;
        if (!ANY_BG_CLASS_RE.test(variantText)) allVariantsHaveOwnBg = false;
      }
      if (!directDarkSurfFlagged && !allVariantsHaveOwnBg && inheritedDarkSurf) {
        for (const variantText of variants) {
          if (!ANY_BG_CLASS_RE.test(variantText)) {
            const nonInvLightText = variantText.match(NON_INVERTING_LIGHT_TEXT_RE)?.[0];
            const interactiveNonInvLightText = variantText.match(INTERACTIVE_NON_INVERTING_LIGHT_TEXT_RE)?.[0];
            const hasInteractiveBgOverride = INTERACTIVE_ANY_BG_CLASS_RE.test(variantText);
            const matchedText = nonInvLightText ?? (!hasInteractiveBgOverride ? interactiveNonInvLightText : null);
            if (matchedText) {
              findings.invertedDarkSurfaceLightText.push(
                `${rel}:${line} (${attrLabel}inherited ${inheritedDarkSurf} + ${matchedText})`
              );
              break;
            }
          }
        }
      }
      if (!directWhiteOnLightFlagged && !allVariantsHaveOwnBg && inheritedLightSurf) {
        for (const variantText of variants) {
          if (!ANY_BG_CLASS_RE.test(variantText)) {
            const whiteTextMatch = variantText.match(TEXT_WHITE_RE)?.[0];
            const interactiveWhiteTextMatch = variantText.match(INTERACTIVE_TEXT_WHITE_RE)?.[0];
            const hasInteractiveBgOverride = INTERACTIVE_ANY_BG_CLASS_RE.test(variantText);
            const matchedWhite = whiteTextMatch ?? (!hasInteractiveBgOverride ? interactiveWhiteTextMatch : null);
            if (matchedWhite) {
              findings.textWhiteOnLightSurface.push(
                `${rel}:${line} (${attrLabel}inherited ${inheritedLightSurf} + ${matchedWhite})`
              );
              break;
            }
          }
        }
      }
    }

    const segments = collectClassSegments(classAttr.initializer);
    let flaggedOnElement = false;
    for (const seg of segments) {
      const unprefixedBgColors = findUnprefixedBgColorUtilities(seg);
      if (unprefixedBgColors.length >= 2) {
        findings.conflictingBgUtilities.push(`${rel}:${line} (${unprefixedBgColors.join(' + ')})`);
      }
      const lightBg = seg.match(OPAQUE_LIGHT_SURFACE_BG_RE)?.[0];
      const lightText = seg.match(LIGHT_SURFACE_TEXT_RE)?.[0];
      if (lightBg && lightText) {
        findings.samePolaritySurfacePairing.push(`${rel}:${line} (${attrLabel}${lightBg} + ${lightText})`);
        flaggedOnElement = true;
      }
      const darkBg = seg.match(OPAQUE_DARK_SURFACE_BG_RE)?.[0];
      const darkText = seg.match(DARK_SURFACE_TEXT_RE)?.[0];
      if (darkBg && darkText) {
        findings.samePolaritySurfacePairing.push(`${rel}:${line} (${attrLabel}${darkBg} + ${darkText})`);
        flaggedOnElement = true;
      }
    }

    const ownBg = getUnconditionalBgSurfacePolarity(classAttr.initializer);
    const hasAnyOwnBg = segments.some((seg) => ANY_BG_CLASS_RE.test(seg));
    const tagName = openingNode.tagName.getText(sourceFile);
    if (isPrimaryClassName && isAuthenticatedAppFile && !isAriaHidden) {
      const isTextOrInteractiveControl = ts.isJsxSelfClosingElement(openingNode)
        ? ['input', 'textarea', 'select', 'Input', 'Textarea', 'Select', 'IconButton'].includes(tagName)
        : hasTextChildren || ['button', 'Button'].includes(tagName);
      if (isTextOrInteractiveControl) {
        for (const seg of segments) {
          const match = seg.match(LOW_CONTRAST_SURFACE_400_TEXT_RE)?.[0];
          if (match) {
            findings.lowContrastSurface400Text.push(
              `${rel}:${line} (<${tagName}> uses ${match}; use text-fg-secondary)`
            );
            break;
          }
        }
      }
    }
    if (isAuthenticatedAppFile && !isAriaHidden && !isCheckboxOrRadio) {
      const isPrimaryTextOrInteractive = !isPrimaryClassName
        ? true
        : ts.isJsxSelfClosingElement(openingNode)
          ? ['input', 'textarea', 'select', 'Input', 'Textarea', 'Select', 'IconButton'].includes(tagName)
          : hasTextChildren || ['a', 'Link', 'InlineLink', 'button', 'Button', 'IconButton'].includes(tagName);
      if (isPrimaryTextOrInteractive) {
        const flaggedPrimaryText = new Set();
        for (const variantText of variants) {
          const allowLight400 =
            DARK_ONLY_CONTAINER_BG_RE.test(variantText) ||
            (!ANY_BG_CLASS_RE.test(variantText) && inheritedDarkOnlyContainer);
          for (const badTok of findUnscopedPrimaryTextTokens(variantText, { allowLight400 })) {
            if (!flaggedPrimaryText.has(badTok)) {
              flaggedPrimaryText.add(badTok);
              findings.unscopedPrimaryText.push(
                `${rel}:${line} (${attrLabel}<${tagName}> uses ${badTok}; use text-fg-brand / hover:text-fg-brand-hover)`
              );
            }
          }
        }
      }
    }
    const isDecorativeSelfClosing =
      isPrimaryClassName &&
      ts.isJsxSelfClosingElement(openingNode) &&
      !['input', 'textarea', 'Input', 'Textarea'].includes(tagName);
    if (!flaggedOnElement && !hasAnyOwnBg && !isDecorativeSelfClosing && inheritedBg && inheritedBg.polarity !== 'other') {
      for (const seg of segments) {
        if (inheritedBg.polarity === 'light') {
          const lightText = seg.match(LIGHT_SURFACE_TEXT_RE)?.[0];
          if (lightText) {
            findings.samePolaritySurfacePairing.push(
              `${rel}:${line} (${attrLabel}inherited ${inheritedBg.token} + ${lightText})`
            );
            break;
          }
        } else if (inheritedBg.polarity === 'dark') {
          const darkText = seg.match(DARK_SURFACE_TEXT_RE)?.[0];
          if (darkText) {
            findings.samePolaritySurfacePairing.push(
              `${rel}:${line} (${attrLabel}inherited ${inheritedBg.token} + ${darkText})`
            );
            break;
          }
        }
      }
    }

    const nextPolarityBg = ownBg ? ownBg : hasAnyOwnBg ? { polarity: 'other', token: null } : inheritedBg;
    const nextDarkSurf = ownDarkSurf ? ownDarkSurf : allVariantsHaveOwnBg ? null : inheritedDarkSurf;
    const nextLightSurf = ownLightSurf ? ownLightSurf : allVariantsHaveOwnBg ? null : inheritedLightSurf;
    const nextStateContainer = ownStateContainer
      ? ownStateContainer
      : allVariantsLeaveStateContainer
        ? null
        : inheritedStateContainer;
    const nextChromaticContainer = ownChromaticContainer
      ? true
      : allVariantsHaveOwnBg
        ? false
        : inheritedChromaticContainer;
    const nextDarkOnlyContainer = ownDarkOnlyContainer
      ? true
      : allVariantsHaveOwnBg
        ? false
        : inheritedDarkOnlyContainer;
    return {
      polarityBg: nextPolarityBg,
      darkSurf: nextDarkSurf,
      lightSurf: nextLightSurf,
      stateContainer: nextStateContainer,
      chromaticSolidContainer: nextChromaticContainer,
      darkOnlyContainer: nextDarkOnlyContainer,
    };
  };

  const checkClassNameContracts = (openingNode, jsxChildren = [], inheritedState = null) => {
    const classAttr = openingNode.attributes.properties.find(
      (attr) => ts.isJsxAttribute(attr) && attr.name.getText(sourceFile) === 'className'
    );
    const nextState =
      classAttr && ts.isJsxAttribute(classAttr) && classAttr.initializer
        ? checkClassAttrContracts(openingNode, classAttr, 'className', jsxChildren, inheritedState, true)
        : inheritedState;

    for (const attr of openingNode.attributes.properties) {
      if (!ts.isJsxAttribute(attr) || !attr.initializer) continue;
      const attrName = attr.name.getText(sourceFile);
      if (attrName !== 'className' && attrName.endsWith('ClassName')) {
        checkClassAttrContracts(openingNode, attr, attrName, [], nextState, false);
      }
    }

    return nextState;
  };

  const visitAttributes = (openingNode, elementBg) => {
    for (const attr of openingNode.attributes.properties) {
      const attrName = ts.isJsxAttribute(attr) ? attr.name.getText(sourceFile) : '';
      const isClassAttr = attrName === 'className' || attrName.endsWith('ClassName');
      visit(attr, elementBg, isClassAttr);
    }
  };

  const visit = (node, inheritedBg = null, inClassNameAttr = false) => {
    if (
      ts.isArrowFunction(node) ||
      ts.isFunctionExpression(node) ||
      ts.isFunctionDeclaration(node) ||
      ts.isMethodDeclaration(node)
    ) {
      ts.forEachChild(node, (child) => visit(child, null, false));
      return;
    }
    if (ts.isJsxElement(node)) {
      const nextBg = checkClassNameContracts(node.openingElement, node.children, inheritedBg);
      checkRawFormControlContrast(node.openingElement);
      checkButtonBorderContrast(node.openingElement, inheritedBg);
      checkInlineStyleContracts(node.openingElement);
      if (node.openingElement.tagName.getText(sourceFile) === 'button') {
        const labelled = node.openingElement.attributes.properties.some(
          (attr) =>
            ts.isJsxAttribute(attr) && ['aria-label', 'aria-labelledby', 'title'].includes(attr.name.getText(sourceFile))
        );
        if (!labelled && !node.children.some(childrenNameTheButton)) {
          const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
          findings.iconA11y.push(`${rel}:${line}`);
        }
      }
      visitAttributes(node.openingElement, nextBg);
      for (const child of node.children) {
        visit(child, nextBg, false);
      }
      return;
    } else if (ts.isJsxSelfClosingElement(node)) {
      const nextBg = checkClassNameContracts(node, [], inheritedBg);
      checkRawFormControlContrast(node);
      checkButtonBorderContrast(node, inheritedBg);
      checkInlineStyleContracts(node);
      visitAttributes(node, nextBg);
      return;
    } else if (
      BUTTON_PRIMITIVE_FILE_RE.test(rel.replace(/\\/g, '/')) &&
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'variants' &&
      node.initializer
    ) {
      for (const seg of collectClassSegments(node.initializer)) {
        const borderMatch = seg.match(ACTIVE_DECORATIVE_BUTTON_BORDER_RE)?.[0];
        if (borderMatch) {
          const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
          findings.buttonBorderContrast.push(
            `${rel}:${line} (button primitive variants uses ${borderMatch}; use border-border-control)`
          );
          break;
        }
      }
    } else if (
      isAuthenticatedAppFile &&
      !inClassNameAttr &&
      (ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node))
    ) {
      const darkMatch = node.text.match(DARK_TEXT_SURFACE_400_RE)?.[0];
      if (darkMatch) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        findings.lowContrastSurface400Text.push(`${rel}:${line} (uses ${darkMatch}; use text-fg-secondary)`);
      }
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        const badTints = findUnDarkPrimaryTintTokens(node.text);
        if (badTints.length > 0) {
          const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
          for (const badTint of new Set(badTints)) {
            findings.unDarkPrimaryTint.push(`${rel}:${line} (${badTint})`);
          }
        }
        const isEditorialToneProp =
          ts.isPropertyAssignment(node.parent) &&
          ts.isIdentifier(node.parent.name) &&
          node.parent.name.text === 'editorial';
        if (!isEditorialToneProp) {
          const badPrimaryTexts = findUnscopedPrimaryTextTokens(node.text, {
            allowLight400: DARK_ONLY_CONTAINER_BG_RE.test(node.text),
          });
          if (badPrimaryTexts.length > 0) {
            const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
            for (const badTok of new Set(badPrimaryTexts)) {
              findings.unscopedPrimaryText.push(
                `${rel}:${line} (uses ${badTok}; use text-fg-brand / hover:text-fg-brand-hover)`
              );
            }
          }
        }
      }
    }
    ts.forEachChild(node, (child) => visit(child, inheritedBg, inClassNameAttr));
  };
  visit(sourceFile, null, false);
}

let legacySurfaceRefCount = 0;

for (const filePath of files) {
  const rel = path.relative(process.cwd(), filePath);
  const raw = fs.readFileSync(filePath, 'utf8');
  const header = raw.split('\n').slice(0, 60).join('\n');
  const exemption = header.match(EXEMPT);
  if (exemption) {
    exemptions.push(`${rel} — ${exemption[1].trim()}`);
    continue;
  }

  const content = stripComments(raw);

  for (const m of content.matchAll(
    new RegExp(`(?<![a-zA-Z0-9_-])${UTILITY}-(${RAW_NEUTRAL_PALETTES})-\\d{2,3}\\b`, 'g')
  )) {
    findings.forbiddenPalette.push(`${rel}: ${m[0]}`);
  }
  for (const m of content.matchAll(
    new RegExp(`(?<![a-zA-Z0-9_-])${UTILITY}-(${RAW_CHROMATIC_PALETTES})-\\d{2,3}\\b`, 'g')
  )) {
    findings.rawChromaticPalette.push(`${rel}: ${m[0]}`);
  }
  for (const m of content.matchAll(/\b(?:bg|text|border)-surface-(150|250|350|450|550|650|750|850)\b/g)) {
    findings.invalidShade.push(`${rel}: ${m[0]}`);
  }
  for (const m of content.matchAll(new RegExp(`\\b${UTILITY}-\\[#[0-9a-fA-F]{3,8}\\]`, 'g'))) {
    findings.rawHex.push(`${rel}: ${m[0]}`);
  }
  const srcRel = path.relative(SRC_DIR, filePath);
  const isAuthenticatedAppFile = !isTestFile(srcRel) && !isPublicEditorialFile(srcRel, content);

  if (!isTestFile(srcRel)) {
    const surfaceMatches = content.match(LEGACY_SURFACE_REF_RE);
    if (surfaceMatches) legacySurfaceRefCount += surfaceMatches.length;
  }

  if (isAuthenticatedAppFile) {
    for (const m of content.matchAll(/\b(bg|border)-(white|black)\b(?!\/)/g)) {
      findings.whiteBlack.push(`${rel}: ${m[0]}`);
    }
    for (const m of content.matchAll(/\b(bg|border)-(white|black)\/(?:\d{1,3}|\[[^\]]+\])/g)) {
      findings.whiteBlackOpacity.push(`${rel}: ${m[0]}`);
    }
    if (/\bsurface-950\b/.test(content)) findings.surface950.push(rel);
  }

  if (/\bw-screen\b/.test(content) && !content.includes('overflow-hidden') && !content.includes('overflow-x-hidden')) {
    findings.overflowRisk.push(rel);
  }

  for (const m of content.matchAll(DEPRECATED_TAILWIND_V3_RE)) {
    findings.deprecatedTailwindV3.push(`${rel}: ${m[0]}`);
  }
  for (const m of content.matchAll(DARK_DOUBLE_INVERTED_BG_RE)) {
    findings.darkDoubleInvertedBg.push(`${rel}: ${m[0]}`);
  }
  for (const m of content.matchAll(DARK_DOUBLE_INVERTED_TEXT_RE)) {
    findings.darkDoubleInvertedText.push(`${rel}: ${m[0]}`);
  }
  for (const m of content.matchAll(UNBACKED_ANIMATION_RE)) {
    findings.unbackedAnimation.push(`${rel}: ${m[0]}`);
  }
  const normalizedRel = rel.replace(/\\/g, '/');
  if (RADIX_OVERLAY_PRIMITIVE_RE.test(normalizedRel)) {
    for (const m of content.matchAll(RAW_OVERLAY_SHADOW_RE)) {
      findings.rawOverlayShadow.push(`${rel}: ${m[0]}`);
    }
  }
  for (const m of content.matchAll(Z_CUSTOM_PROP_RE)) {
    if (!definedZTokens.has(m[0])) {
      findings.undefinedZToken.push(`${rel}: ${m[0]}`);
    }
  }
  const relFromSrc = path.relative(SRC_DIR, filePath).replace(/\\/g, '/');
  if (relFromSrc.startsWith('components/map/') || relFromSrc.startsWith('pages/app/')) {
    for (const m of content.matchAll(RAW_NUMERIC_Z_RE)) {
      findings.rawNumericZIndex.push(`${rel}: ${m[0]}`);
    }
  }
  for (const m of content.matchAll(ARBITRARY_TEXT_PX_RE)) {
    const px = parseFloat(m[1]);
    if (px < 10) {
      findings.sub10pxText.push(`${rel}: ${m[0]}`);
    } else {
      findings.arbitraryTextPx.push(`${rel}: ${m[0]}`);
    }
  }

  scanAst(rel, raw, filePath, isAuthenticatedAppFile);
}

let failClassCount = 0;
function report(title, list, { fail, show = 5 } = {}) {
  const isFail = fail ?? true;
  if (list.length === 0) {
    console.log(`  ✔ ${title}: 0`);
    return 0;
  }
  if (isFail) failClassCount++;
  else if (STRICT) failClassCount++;
  const status = isFail ? '✖ FAIL' : STRICT ? '✖ FAIL (--strict)' : '⚠ LEDGER';
  console.log(`  ${status} ${title}: ${list.length}`);
  for (const item of list.slice(0, show)) console.log(`      - ${item}`);
  if (list.length > show) console.log(`      … ${list.length - show} more`);
  return isFail || STRICT ? 1 : 0;
}

let gatesFailed = 0;
gatesFailed += report('Forbidden neutral palette (slate/gray/zinc/neutral/stone)', findings.forbiddenPalette);
gatesFailed += report('Off-contract raw chromatic palette (emerald/amber/rose/red/cyan/blue/sky/purple/orange/teal/violet/yellow/lime/pink/green/fuchsia)', findings.rawChromaticPalette);
gatesFailed += report('Nonexistent surface shade', findings.invalidShade);
gatesFailed += report('Raw hex arbitrary value', findings.rawHex);
gatesFailed += report('Unguarded w-screen', findings.overflowRisk);
gatesFailed += report('Icon-only button without accessible name', findings.iconA11y, { show: 50 });
gatesFailed += report('Solid or high-opacity bg-state-* on text-bearing element (use bg-state-*-bg + text-state-* or bg-state-*-solid + text-state-*-on-solid)', findings.stateOpacityContrast, { show: 50 });
gatesFailed += report('Dimmed semantic state text (remove text-state-*/* slash-alpha and opacity-{0..95} on text in semantic state containers; use full-opacity text-state-* or text-fg-secondary)', findings.stateTextOpacityDimming, { show: 50 });
gatesFailed += report('Raw form control with decorative border or low-contrast placeholder (use border-border-control / placeholder:text-fg-placeholder)', findings.rawControlContrast, { show: 50 });
gatesFailed += report('Active button with decorative border-border-default (use border-border-control or inherit from Button/IconButton)', findings.buttonBorderContrast, { show: 50 });
gatesFailed += report('Deprecated Tailwind v3 utility (use bg-linear-to-*, shrink-*, grow*)', findings.deprecatedTailwindV3, { show: 50 });
gatesFailed += report('Dark-mode double-inverted surface background or gradient stop (use bg-canvas / bg-elevated / bg-muted instead of dark:(bg|from|via|to)-surface-700/800/900)', findings.darkDoubleInvertedBg, { show: 50 });
gatesFailed += report('Dark-mode double-inverted surface text (use text-fg-primary / text-fg-secondary instead of dark:text-surface-50/100/200)', findings.darkDoubleInvertedText, { show: 50 });
gatesFailed += report('Same-polarity surface bg/text pairing (pair semantic bg-canvas/elevated/muted with text-fg-primary/secondary)', findings.samePolaritySurfacePairing, { show: 50 });
gatesFailed += report('Conflicting unprefixed bg-* color utilities in a single class string or cn() object key', findings.conflictingBgUtilities, { show: 50 });
gatesFailed += report('Unprefixed dark surface-(800|900) paired with non-inverting light text (authenticated app; use semantic bg-elevated/bg-primary-fill or bg-overlay-scrim + text-overlay-fg)', findings.invertedDarkSurfaceLightText, { show: 50 });
gatesFailed += report('Inline style var(--color-surface-800/900) paired with non-inverting or low-contrast foreground (authenticated app; use CHART_TOOLTIP_* or semantic --bg-elevated / --fg-primary tokens)', findings.invertedInlineStyle, { show: 50 });
gatesFailed += report('text-white over light bg-surface-(50|100|200) (authenticated app; use text-fg-primary or bg-primary-fill + text-fg-on-primary)', findings.textWhiteOnLightSurface, { show: 50 });
gatesFailed += report('Un-dark-overridden bg-primary-50/100 utility (authenticated app; use semantic bg-primary-tint / bg-primary-tint-strong / border-primary-tint / text-fg-primary-tint or pair with dark:bg-*)', findings.unDarkPrimaryTint, { show: 50 });
gatesFailed += report('Low-contrast text-surface-400 on authenticated workspace text or control (use text-fg-secondary)', findings.lowContrastSurface400Text, { fail: true, show: 50 });
gatesFailed += report('Unscoped text-primary-600/400 on authenticated workspace text or control (use text-fg-brand / hover:text-fg-brand-hover)', findings.unscopedPrimaryText, { fail: true, show: 50 });
gatesFailed += report('Unbacked animation utility class (use internal overlay-*-motion or motion-enter-* utilities from src/index.css)', findings.unbackedAnimation, { show: 50 });
gatesFailed += report('Raw shadow-* utility on Radix overlay primitive (use shadow-elevation-1, shadow-elevation-2, or shadow-elevation-3)', findings.rawOverlayShadow, { show: 50 });
gatesFailed += report('Undefined --z-* custom property (declare token in src/index.css @theme)', findings.undefinedZToken, { show: 50 });
gatesFailed += report('Raw numeric z-* utility in map/app surfaces (use semantic z-canvas..z-toast tokens)', findings.rawNumericZIndex, { show: 50 });
gatesFailed += report('Sub-10px arbitrary text utility (use text-caption [10px] or semantic @theme scale)', findings.sub10pxText, { show: 50 });
gatesFailed += report('surface-950 outside .public-editorial (LPD-005)', findings.surface950, { fail: true, show: 50 });
gatesFailed += report('white/black surface or border utility', findings.whiteBlack, { fail: true, show: 50 });
gatesFailed += report('white/black opacity overlay utility (authenticated app)', findings.whiteBlackOpacity, { fail: false, show: 50 });
gatesFailed += report('Arbitrary pixel text utility >=10px (migrate incrementally to @theme --text-* tokens)', findings.arbitraryTextPx, { fail: false, show: 5 });

if (legacySurfaceRefCount > MAX_LEGACY_SURFACE_REFS) {
  failClassCount++;
  gatesFailed++;
  console.log(
    `  ✖ FAIL Legacy surface-* reference ceiling exceeded: ${legacySurfaceRefCount} > ${MAX_LEGACY_SURFACE_REFS} (migrate to semantic bg-canvas/bg-elevated/bg-muted/text-fg-* tokens)`
  );
} else {
  console.log(
    `  ✔ Legacy surface-* reference ceiling: ${legacySurfaceRefCount} / ${MAX_LEGACY_SURFACE_REFS}`
  );
}

if (exemptions.length > 0) {
  console.log(`  ℹ Exempted files: ${exemptions.length}`);
  for (const e of exemptions) console.log(`      - ${e}`);
}

console.log('\n--- Summary ---');
console.log(`Contrast pairs: ${pairs.length} (${pairs.length - contrastFails} passing, ${contrastFails} failing)`);
console.log(`Font weight ranges: ${REQUIRED_FONT_WEIGHT_RANGES.length} (${REQUIRED_FONT_WEIGHT_RANGES.length - fontWeightFails} passing, ${fontWeightFails} failing)`);
console.log(`Shadow contract checks: ${REQUIRED_THEME_SHADOW_TOKENS.length + 1} (${Math.max(0, REQUIRED_THEME_SHADOW_TOKENS.length + 1 - shadowContractFails)} passing, ${shadowContractFails} failing)`);
console.log(`Files scanned: ${files.length} (${exemptions.length} exempted)`);
console.log(
  `Fail classes with findings: ${failClassCount}` +
    ` | Ledger: white/black opacity ${findings.whiteBlackOpacity.length}, arbitrary text-[>=10px] ${findings.arbitraryTextPx.length}`
);

if (contrastFails === 0 && fontWeightFails === 0 && shadowContractFails === 0 && gatesFailed === 0) {
  console.log('\n✔ All token, contrast and UI-hygiene checks passed.');
  process.exitCode = 0;
} else {
  console.log(`\n✖ Gate failed: ${contrastFails} contrast pair(s), ${fontWeightFails} font weight range(s), ${shadowContractFails} shadow contract check(s), ${gatesFailed} contract class(es).`);
  process.exitCode = 1;
}
