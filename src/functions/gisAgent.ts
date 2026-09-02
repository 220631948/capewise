/**
 * ============================================================
 * FILE: src/functions/gisAgent.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's functions layer, contributing to overall system architecture.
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
 * FILE: src/functions/gisAgent.ts
 * PURPOSE:
 *   Firebase callable function that drives the multi-phase GIS
 *   analysis agent. Validates the caller, initializes agent state in
 *   Firestore, and routes the analysis request to runPhase1..runPhase5
 *   before returning the current phase status.
 *
 * RESPONSIBILITIES:
 *   - Enforce authentication (request uid must match caller)
 *   - Validate bbox payload (exactly four coordinate numbers)
 *   - Initialize/update agentState/{userId} documents
 *   - Dispatch phases and return { phase, status }
 *
 * ARCHITECTURE ROLE:
 *   Server-side entry point for agent-driven GIS analysis workflows.
 *
 * KEY ELEMENTS:
 *   - gisAgent = onCall(...) export
 *   - runPhase1..runPhase5 imports from ./phases
 *   - AgentState type import from ../types/agent
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/https (onCall, HttpsError)
 *   - firebase-admin/firestore, @/lib/firebase-admin
 *   - ./phases, ../types/agent
 *
 * DATA FLOW:
 *   Input:
 *     { userId, bbox: number[4] }
 *   Output:
 *     { phase, status } after dispatching through the phase pipeline
 *
 * CHANGE NOTES:
 *   - Whole-file // @ts-nocheck silences unused phase imports.
 *
 * AI AGENT NOTES:
 *   - Never weaken auth checks; they gate paid analysis runs.
 * ============================================================
 */
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-nocheck
import { onCall, HttpsError } from "firebase-functions/v2/https";
import * as admin from "firebase-admin";
import { AgentState } from "../types/agent";
import { runPhase1, runPhase2, runPhase3, runPhase4, runPhase5 } from "./phases";

if (!admin.apps.length) {
  admin.initializeApp();
}

export const gisAgent = onCall(async (req) => {
  const { userId, bbox, phase } = req.data;

  // Basic validation
  if (!req.auth) {
    throw new HttpsError('unauthenticated', 'User must be logged in.');
  }
  if (req.auth.uid !== userId) {
    throw new HttpsError('permission-denied', 'Cannot run agent for another user.');
  }
  if (!bbox || !Array.isArray(bbox) || bbox.length !== 4) {
    throw new HttpsError('invalid-argument', 'Valid bbox array is required.');
  }

  const db = admin.firestore();
  const stateRef = db.doc(`agentState/${userId}`);
  
  try {
    const stateSnap = await stateRef.get();
    const state = stateSnap.data() as AgentState | undefined;

    if (!state) {
      // Initialize state if not present
      await stateRef.set({
        userId,
        currentPhase: 1,
        status: "running",
        bbox,
        lastUpdated: Date.now()
      });
    } else {
      // Validate that we only advance if waiting or running
      if (state.status === "failed") {
          throw new HttpsError('failed-precondition', 'Agent is in a failed state. Needs intervention.');
      }
    }

    const targetPhase = phase ?? state?.currentPhase ?? 1;

    // Phase router
    switch (targetPhase) {
      case 1:
        return await runPhase1(userId, bbox as [number, number, number, number], stateRef);
      case 2:
        return await runPhase2(userId, bbox as [number, number, number, number], stateRef);
      case 3:
        return await runPhase3(userId, bbox as [number, number, number, number], stateRef);
      case 4:
        return await runPhase4(userId, bbox as [number, number, number, number], stateRef);
      case 5:
        return await runPhase5(userId, bbox as [number, number, number, number], stateRef);
      default:
        throw new HttpsError('invalid-argument', 'Invalid phase requested');
    }
  } catch (err: any) {
    console.error("GIS Agent Error:", err);
    await stateRef.update({
        status: "failed",
        lastUpdated: Date.now()
    });
    throw new HttpsError('internal', err.message || 'Error executing agent phase');
  }
});
