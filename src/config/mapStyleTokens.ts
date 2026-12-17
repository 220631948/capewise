/**
 * ============================================================
 * FILE: src/config/mapStyleTokens.ts
 * PURPOSE:
 *   Canonical semantic map-palette contract: which design token backs each
 *   map role, expressed as a token NAME and its CSS variable, never as a hex.
 *
 * RESPONSIBILITIES:
 *   - MAP_ROLE_TOKENS: role -> token name (single place this mapping lives)
 *   - MAP_ROLE_ORDER: stable role ordering for consumers that render swatches
 *   - isMapRole(): guard so an unknown role cannot silently reach a renderer
 *
 * ARCHITECTURE ROLE:
 *   Consumed by the GET /api/map/style-config route (server.ts) and by any
 *   client surface that needs to resolve a map colour. The resolved hex value
 *   is deliberately NOT stored here: src/index.css is the single source of
 *   truth for colour, and duplicating its values in TypeScript is what let
 *   GET /api/map/style-config drift (it returned raw Tailwind hexes
 *   #3b82f6/#6b7280/#f59e0b/#10b981 that no token in index.css defines).
 *
 * DEPENDENCIES:
 *   - None
 *
 * DATA FLOW:
 *   Input: a role name from a renderer or a client request
 *   Output: the token name and its CSS custom-property name; the browser or a
 *            CSS-aware layer resolves the variable to the actual value
 *
 * CHANGE NOTES:
 *   - 2026-12-17: Created. GET /api/map/style-config previously returned
 *     hardcoded raw hex and read `tenantId` from the query without ever using
 *     it, so it looked tenant-aware and was not. The route now returns token
 *     bindings from this module and ignores per-tenant theming entirely (no
 *     per-tenant theme is wired; the previous read was dead code).
 *
 * AI AGENT NOTES:
 *   - Do NOT add hex values to this file. If a new role needs a colour, name
 *     the token; if the token does not exist, add it to src/index.css first.
 *   - Token names must exist in src/index.css; scripts/qa/verify-ui-ux-static-tokens.mjs
 *     guards the raw-hex contract on the UI side.
 * ============================================================
 */

export const MAP_ROLE_TOKENS = {
  /** Parcel / cadastre fill. */
  parcels: 'primary-500',
  /** Parcel and municipality outlines. */
  boundaries: 'surface-500',
  /** Selected-feature highlight. */
  selection: 'primary-700',
  /** Points of interest and amenity markers. */
  poi: 'state-success',
} as const;

export type MapRole = keyof typeof MAP_ROLE_TOKENS;

/** Stable order for swatch lists so the UI does not shuffle between renders. */
export const MAP_ROLE_ORDER: readonly MapRole[] = ['parcels', 'boundaries', 'selection', 'poi'];

export function isMapRole(value: string): value is MapRole {
  return Object.prototype.hasOwnProperty.call(MAP_ROLE_TOKENS, value);
}

/**
 * CSS custom-property name for a role's token, so a client can resolve it
 * against the live theme without a second copy of the palette.
 */
export function mapRoleCssVar(role: MapRole): string {
  return `--color-${MAP_ROLE_TOKENS[role]}`;
}