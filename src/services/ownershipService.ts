/**
 * ============================================================
 * FILE: src/services/ownershipService.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's services layer, contributing to overall system architecture.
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
 * FILE: src/services/ownershipService.ts
 * PURPOSE:
 *   Detects ownership-change events for a parcel by inspecting its
 *   transaction history. It determines whether the most recent transaction
 *   implies a transfer/sale and reconstructs the new vs previous owner
 *   profile for the CapeWise ownership timeline UI.
 *
 * RESPONSIBILITIES:
 *   - Sort transaction records newest-first.
 *   - Identify transfer/sale triggers (ownershipChange flag or type text).
 *   - Reconstruct OwnershipChangeEvent with new/previous owner attributes.
 *   - Return null when no ownership change is indicated.
 *
 * ARCHITECTURE ROLE:
 *   Pure helper consumed by parcel-inspector components and history panels
 *   alongside historyService (which supplies the raw transaction rows).
 *   Stateless; no I/O.
 *
 * KEY ELEMENTS:
 *   - detectOwnershipChange(transactions, currentOwnerType?,
 *     currentOwnerCategory?): OwnershipChangeEvent | null.
 *
 * DEPENDENCIES:
 *   - ../types/history (OwnershipChangeEvent)
 *
 * DATA FLOW:
 *   Input:
 *     any[] transaction rows (date, type, ownershipChange, ownerType,
 *     ownerCategory) plus optional current owner attributes.
 *   Output:
 *     OwnershipChangeEvent describing detected/previous ownership, or null.
 *
 * CHANGE NOTES:
 *   - Trigger detection matches 'Transfer'/'Sale' by substring in
 *     transaction type; other event types with ownershipChange:true also
 *     trigger.
 *   - previousOwner details come from the second-newest record and default
 *     to 'Unknown' when absent.
 *   - currentOwnerType/Category default to 'Unknown' when not passed.
 *
 * AI AGENT NOTES:
 *   - Keep this service independent of historyService; it accepts raw rows
 *     directly rather than typed events.
 *   - Do not mutate the input array (uses slice() before sorting).
 * ============================================================
 */

import { OwnershipChangeEvent } from '../types/history';

export function detectOwnershipChange(transactions: any[], currentOwnerType?: string, currentOwnerCategory?: string): OwnershipChangeEvent | null {
  if (!transactions || transactions.length === 0) return null;
  
  // Sort oldest to newest to find changes, or newest to oldest. Let's do newest first.
  const sorted = transactions.slice().sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  
  // If the latest transaction has ownershipChange true or implies a change
  const latest = sorted[0];
  
  if (latest && (latest.ownershipChange || latest.type.includes('Transfer') || latest.type.includes('Sale'))) {
      
    // Try to find the second latest for previous owner details if available
    const previous = sorted[1];
    
    return {
      detected: true,
      newOwnerType: currentOwnerType || 'Unknown',
      newOwnerCategory: currentOwnerCategory || 'Unknown',
      previousOwnerType: previous ? previous.ownerType || 'Unknown' : 'Unknown',
      previousOwnerCategory: previous ? previous.ownerCategory || 'Unknown' : 'Unknown',
      transferDate: latest.date,
      eventType: latest.type as any
    };
  }

  return null;
}
