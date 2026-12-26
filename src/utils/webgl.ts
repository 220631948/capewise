/**
 * ============================================================
 * FILE: src/utils/webgl.ts
 * PURPOSE:
 *   Feature-detects WebGL and WebGL2 availability in the current browser,
 *   sandbox, or iframe context so the map renderer can choose a supported backend.
 *
 * RESPONSIBILITIES:
 *   - isWebGL2Available() probes a canvas 'webgl2' context
 *
 * ARCHITECTURE ROLE:
 *   Capability probe used before initializing MapLibre 2D render views.
 *
 * KEY ELEMENTS:
 *   - isWebGL2Available()
 *
 * DEPENDENCIES:
 *   - window, document canvas / WebGL context APIs
 *
 * DATA FLOW:
 *   Input:
 *     None
 *   Output:
 *     boolean indicating WebGL/WebGL2 support
 *
 * CHANGE NOTES:
 *   - Returns false on any thrown error.
 *
 * AI AGENT NOTES:
 *   - No side effects; safe to call repeatedly.
 * ============================================================
 */
export function isWebGL2Available(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return !!(window.WebGL2RenderingContext && canvas.getContext('webgl2'));
  } catch (e) {
    return false;
  }
}
