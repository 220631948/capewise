/**
 * ============================================================
 * FILE: src/components/ui/ActionItemContext.tsx
 * PURPOSE:
 *   Shared accessibility helper for appending item-specific context
 *   to repeated action links and buttons in lists, cards, and tables
 *   without altering visible UI copy or layout.
 *
 * RESPONSIBILITIES:
 *   - Format prefix-preserving accessible labels (`${visibleLabel}: ${itemName}`)
 *   - Render visually hidden (`sr-only`) item context suffixes that stay
 *     automatically synced with dynamic visible button text
 *
 * ARCHITECTURE ROLE:
 *   Shared UI accessibility primitive in src/components/ui/, consumed by
 *   Button (via optional `itemContext` prop) and collection views across
 *   src/pages/app/ and src/components/.
 *
 * KEY ELEMENTS:
 *   - formatItemActionLabel(visibleLabel, itemName): string
 *   - ActionItemContext component (`<span className="sr-only">: {itemName}</span>`)
 *   - NewTabCue component (`<span className="sr-only"> (opens in new tab)</span>`)
 *   - ActionItemContextProps interface
 *
 * DEPENDENCIES:
 *   - react
 *
 * DATA FLOW:
 *   Input:
 *     itemName (and optional separator) or (visibleLabel, itemName)
 *   Output:
 *     Visually hidden suffix span or formatted aria-label string
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created shared item-context action helper to satisfy
 *     WCAG 2.2 SC 2.4.4, SC 2.4.6, and SC 2.5.3 Label in Name across
 *     repeated collection action controls.
 *
 * AI AGENT NOTES:
 *   - Always preserve the exact visible label as the prefix of the
 *     accessible name (WCAG 2.2 SC 2.5.3 / G208; avoid F96).
 *   - Prefer <ActionItemContext itemName={...} /> (or Button's itemContext
 *     prop) on controls with dynamic labels so the accessible name stays
 *     in sync automatically.
 * ============================================================
 */
import * as React from 'react';

export interface ActionItemContextProps {
  /** Target record name appended to the control's accessible name (e.g. map title, role name). */
  itemName?: string | null;
  /** Separator placed between the visible label and item name. Defaults to ": ". */
  separator?: string;
}

/**
 * Formats a prefix-preserving accessible label (`${visibleLabel}: ${itemName}`)
 * matching WCAG 2.2 SC 2.4.4 / SC 2.4.6 / SC 2.5.3 Label in Name.
 */
export function formatItemActionLabel(
  visibleLabel: string,
  itemName?: string | null,
): string {
  const cleanLabel = visibleLabel.trim();
  const cleanItem = typeof itemName === 'string' ? itemName.trim() : '';
  if (!cleanItem) {
    return cleanLabel;
  }
  return `${cleanLabel}: ${cleanItem}`;
}

/**
 * Renders visually hidden item context (`: <itemName>`) inside a link or button
 * so its accessible name starts with the exact visible label and uniquely
 * identifies the target record across screen reader element lists.
 */
export const ActionItemContext = ({
  itemName,
  separator = ': ',
}: ActionItemContextProps) => {
  const cleanItem = typeof itemName === 'string' ? itemName.trim() : '';
  if (!cleanItem) {
    return null;
  }

  return <span className="sr-only">{`${separator}${cleanItem}`}</span>;
};
ActionItemContext.displayName = 'ActionItemContext';

/**
 * Renders a visually hidden new-tab warning (` (opens in new tab)`) inside
 * `target="_blank"` anchors so screen-reader users are warned before a new
 * browser tab opens (WCAG 2.2 Technique G201).
 */
export const NewTabCue = () => (
  <span className="sr-only"> (opens in new tab)</span>
);
NewTabCue.displayName = 'NewTabCue';
