/**
 * ============================================================
 * FILE: src/components/map/maplibreTokens.ts
 * PURPOSE:
 *   Resolves CapeWise design tokens from src/index.css into plain color
 *   strings that the MapLibre style spec accepts. MapLibre does not resolve
 *   CSS custom properties inside paint properties, so map layers cannot use
 *   Tailwind classes or var() references directly; this module is the only
 *   sanctioned bridge, keeping src/index.css the single source of truth.
 *
 * RESPONSIBILITIES:
 *   - Read CSS custom properties off the document root at runtime
 *   - Expose typed paint token bundles for map fill, line and label paint
 *   - Return undefined for a token that is absent rather than inventing a color
 *
 * ARCHITECTURE ROLE:
 *   Consumed by map layer components that declare MapLibre paint
 *   (fill-color, line-color, text-color, halo). No component may hardcode a
 *   hex value for a surface, border or brand color in map paint.
 *
 * KEY ELEMENTS:
 *   - readCssVar(name): string | undefined
 *   - readMapPaintTokens(themeKey?): MapPaintTokens
 *   - MapPaintTokens (fill, line, label, halo, accent, accentStrong)
 *
 * DEPENDENCIES:
 *   - none (browser DOM only)
 *
 * DATA FLOW:
 *   Input:
 *     CSS custom property names defined in src/index.css (@theme / :root / .dark)
 *   Output:
 *     Resolved color strings for MapLibre paint properties
 *
 * CHANGE NOTES:
 *   - 2026-11-12: Created so the new suburb boundary layer ships token-based
 *     paint; existing map paint sites still use raw hex and are tracked debt.
 *   - Reading at runtime (not build time) is deliberate: surface tokens flip
 *     in .dark, and a build-time copy would not follow the theme switch.
 *
 * AI AGENT NOTES:
 *   - Never add a hex literal here. A missing token is a signal to fix the
 *     token, not a reason to fall back to a color constant.
 *   - Only valid shades 50-950 exist; an invalid shade resolves to nothing.
 * ============================================================
 */

export interface MapPaintTokens {
  /** Vector fill for area overlays. */
  fill: string | undefined;
  /** Vector stroke colour. */
  line: string | undefined;
  /** Foreground for symbol layers (place names, counts). */
  label: string | undefined;
  /** Text halo for symbol layers. */
  halo: string | undefined;
  /** Primary brand accent for selection highlight. */
  accent: string | undefined;
  /** Stronger brand shade for hover/selected strokes. */
  accentStrong: string | undefined;
}

export function readCssVar(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name);
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Resolves the paint token bundle. Call after mount (and again when the theme
 * changes) so the dark-mode flip is picked up; pass the caller's theme key as
 * the memo dependency.
 */
export function readMapPaintTokens(): MapPaintTokens {
  return {
    fill: readCssVar('--color-primary-500'),
    line: readCssVar('--color-primary-700'),
    label: readCssVar('--color-surface-900'),
    halo: readCssVar('--color-surface-50'),
    accent: readCssVar('--color-state-info'),
    accentStrong: readCssVar('--color-primary-900'),
  };
}
