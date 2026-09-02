/**
 * ============================================================
 * FILE: src/types/agent.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's types layer, contributing to overall system architecture.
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
 * FILE: src/types/agent.ts
 * PURPOSE:
 *   Defines the contract for the CapeWise GIS analysis agent's phase-based
 *   processing state, persisted per user so long-running agent jobs can
 *   resume and report progress.
 *
 * RESPONSIBILITIES:
 *   - Shape the AgentState record (owner, phase, status, bbox, freshness).
 *
 * ARCHITECTURE ROLE:
 *   Imported by the serverless agent pipeline (src/functions/gisAgent.ts,
 *   src/functions/phases.ts) which writes AgentState to Firestore, and by
 *   src/pages/app/MapPage.tsx which launches the agent and renders status.
 *
 * KEY ELEMENTS:
 *   - AgentState type (userId, currentPhase 1-5, status, bbox, lastUpdated)
 *
 * DEPENDENCIES:
 *   - none (self-contained)
 *
 * DATA FLOW:
 *   Input:
 *     gisAgent function creates/updates AgentState docs in Firestore per user.
 *   Output:
 *     MapPage reads status/phase to drive the agent progress UI.
 *
 * CHANGE NOTES:
 *   - currentPhase is a fixed 1..5 union — changing the phase count breaks
 *     phases.ts and the MapPage UI.
 *   - status values are 'running' | 'waiting_validation' | 'failed' | 'complete'.
 *   - bbox is [minLng, minLat, maxLng, maxLat].
 *
 * AI AGENT NOTES:
 *   - bbox must stay EPSG:4326 [lng, lat] per the spatial invariant.
 *   - Add tenant/org scoping only through the tenancy layer, not raw fields.
 * ============================================================
 */
export type AgentState = {
  userId: string;
  currentPhase: 1 | 2 | 3 | 4 | 5;
  status: "running" | "waiting_validation" | "failed" | "complete";
  bbox: [number, number, number, number];
  lastUpdated: number;
};
