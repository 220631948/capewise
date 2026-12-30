/**
 * ============================================================
 * FILE: src/components/map/sectionalUnitSelection.ts
 * PURPOSE:
 *   Lightweight, zero-dependency pending-selection buffer for sectional
 *   title unit clicks. Bridges map marker clicks in SectionalUnitsLayer
 *   with lazy-mounted SectionalUnitsTab without creating a static import
 *   edge between the drawer chunk and the map layer chunk.
 *
 * RESPONSIBILITIES:
 *   - Store the most recently clicked { parentErfId, unitId }
 *   - Consume and clear the pending selection once when SectionalUnitsTab
 *     mounts or switches to a matching feature.id
 *   - Discard stale pending selections when a different parent erf opens
 *
 * ARCHITECTURE ROLE:
 *   Shared tiny state helper imported by SectionalUnitsLayer (writer) and
 *   SectionalUnitsTab (reader/consumer). Carries zero React or MapLibre
 *   imports so drawer lazy chunk boundaries remain intact.
 *
 * DEPENDENCIES:
 *   - None
 *
 * DATA FLOW:
 *   Input:  { parentErfId, unitId } from SectionalUnitsLayer click handlers
 *   Output: unitId | null consumed once by SectionalUnitsTab
 * ============================================================
 */

export interface PendingSectionalUnitSelection {
  parentErfId: string | null;
  unitId: string;
}

let pendingSelection: PendingSectionalUnitSelection | null = null;

/** Record the most recently clicked sectional unit before dispatching the DOM event. */
export function setPendingSectionalUnitSelection(
  selection: PendingSectionalUnitSelection,
): void {
  const normalizedParentErfId =
    selection.parentErfId !== null && selection.parentErfId !== ''
      ? String(selection.parentErfId)
      : null;
  pendingSelection = {
    parentErfId: normalizedParentErfId,
    unitId: String(selection.unitId),
  };
}

/**
 * Consume and clear the pending sectional unit selection for the given parent erf.
 * Always clears the stored entry so a stale selection from a previous erf cannot
 * leak into a subsequent parcel.
 */
export function consumePendingSectionalUnitSelection(parentErfId: string): string | null {
  if (!pendingSelection) return null;
  const current = pendingSelection;
  pendingSelection = null;
  if (current.parentErfId !== null && current.parentErfId !== parentErfId) {
    return null;
  }
  return current.unitId;
}

/** Clear any pending sectional unit selection without consuming it. */
export function clearPendingSectionalUnitSelection(): void {
  pendingSelection = null;
}
