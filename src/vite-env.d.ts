/// <reference types="vite/client" />
/**
 * ============================================================
 * FILE: src/vite-env.d.ts
 * PURPOSE:
 *   Vite client ambient type declarations. Provides TypeScript type
 *   definitions for Vite special asset import queries (?url, ?raw, ?worker)
 *   and import.meta.env variables.
 *
 * RESPONSIBILITIES:
 *   - Reference vite/client ambient types for Vite-specific imports
 *
 * ARCHITECTURE ROLE:
 *   Root type ambient declaration ensuring type-safe Vite asset imports
 *   across the entire React application.
 *
 * KEY ELEMENTS:
 *   - Reference to vite/client
 *
 * DEPENDENCIES:
 *   - vite/client
 *
 * DATA FLOW:
 *   Input:
 *     TypeScript compiler (tsc) scanning project source tree.
 *   Output:
 *     Global ambient types for Vite asset imports and import.meta.
 *
 * CHANGE NOTES:
 *   - Created to provide type safety for MapLibre worker asset URLs (?url).
 *
 * AI AGENT NOTES:
 *   - Reference pragma must stay on line 1 per TypeScript specification.
 * ============================================================
 */
