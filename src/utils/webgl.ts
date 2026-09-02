/**
 * ============================================================
 * FILE: src/utils/webgl.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's utils layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/utils/webgl.ts
 * PURPOSE:
 *   Feature-detects WebGL and WebGL2 availability in the current browser,
 *   sandbox, or iframe context so the map renderer can choose a supported backend.
 *
 * RESPONSIBILITIES:
 *   - isWebGL2Available() probes a canvas 'webgl2' context
 *   - isWebGLAvailable() checks webgl / experimental-webgl / webgl2 fallbacks
 *
 * ARCHITECTURE ROLE:
 *   Capability probe used before initializing MapLibre 2D render views.
 *
 * KEY ELEMENTS:
 *   - isWebGL2Available()
 *   - isWebGLAvailable()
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
 *   - Both functions return false on any thrown error.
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

/**
 * Utility to check if WebGL1 or WebGL2 is supported.
 * Required for MapLibre 2D render views.
 */
export function isWebGLAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return !!(
      window.WebGLRenderingContext && 
      (canvas.getContext('webgl') || canvas.getContext('experimental-webgl') || canvas.getContext('webgl2'))
    );
  } catch (e) {
    return false;
  }
}
