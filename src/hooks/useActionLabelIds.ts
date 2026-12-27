/**
 * ============================================================
 * FILE: src/hooks/useActionLabelIds.ts
 * PURPOSE:
 *   Generate unique, collision-free DOM IDs (built on React useId) that link
 *   repeated action links and buttons to their item heading or row title via
 *   aria-labelledby, satisfying WCAG 2.2 SC 2.4.4, SC 2.4.6, and SC 2.5.3.
 *
 * RESPONSIBILITIES:
 *   - Produce whitespace-free, injective ID segments for scopes, items, and actions
 *   - Guarantee action label IDs always precede the item heading ID in aria-labelledby
 *   - Prevent ID collisions across list items, sibling lists, and component instances
 *
 * ARCHITECTURE ROLE:
 *   Shared accessibility hook consumed by list, card, and table views with
 *   repeated action controls.
 *
 * KEY ELEMENTS:
 *   - sanitizeIdSegment(): injective encoder producing valid, whitespace-free ID tokens
 *   - useActionLabelIds(scope?): list/table helper returning { forItem(itemKey) }
 *   - useItemActionIds(scope?): single-item card helper returning { headingId, action }
 *
 * DEPENDENCIES:
 *   - react (useId, useMemo)
 *
 * DATA FLOW:
 *   Input:  optional scope string, item key, and action key
 *   Output: { headingId, action(actionKey) => { labelId, labelledBy } }
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial implementation for repeated action control accessibility.
 *
 * AI AGENT NOTES:
 *   - Always keep labelId first in labelledBy (`${labelId} ${headingId}`) so
 *     computed accessible names begin with the visible label text (WCAG 2.5.3).
 * ============================================================
 */

import { useId, useMemo } from 'react';

export interface ActionLabelBinding {
  /** DOM id for the <span> wrapping the control's visible label text. */
  labelId: string;
  /** Space-separated aria-labelledby value (`${labelId} ${headingId}`), visible label first. */
  labelledBy: string;
}

export interface ItemActionIds {
  /** DOM id for the card or table row's primary heading/title element. */
  headingId: string;
  /** Returns the action label span id and aria-labelledby attribute value for a control. */
  action: (actionKey: string) => ActionLabelBinding;
}

export interface ActionLabelIdBuilder {
  /** Returns heading and action label ID bindings scoped to a single item in a collection. */
  forItem: (itemKey: string | number) => ItemActionIds;
}

/**
 * Injective, whitespace-free ID segment encoder.
 * Preserves ASCII alphanumerics and hyphens while hex-encoding all other
 * characters so distinct inputs never collide and aria-labelledby tokens never
 * split on whitespace.
 */
export function sanitizeIdSegment(value: string | number): string {
  const str = String(value);
  if (str.length === 0) return '_0_';
  return str.replace(/[^A-Za-z0-9-]/g, (ch) => `_${ch.charCodeAt(0).toString(16)}_`);
}

function buildItemActionIds(prefix: string): ItemActionIds {
  const headingId = `${prefix}-heading`;
  return {
    headingId,
    action: (actionKey: string): ActionLabelBinding => {
      const labelId = `${prefix}-${sanitizeIdSegment(actionKey)}-label`;
      return {
        labelId,
        labelledBy: `${labelId} ${headingId}`,
      };
    },
  };
}

/**
 * Collection-level hook returning a per-item ID builder backed by React useId().
 * Use in list or table components that render multiple items via `.map(...)`.
 */
export function useActionLabelIds(scope?: string): ActionLabelIdBuilder {
  const instanceId = useId();
  return useMemo(() => {
    const base = sanitizeIdSegment(instanceId);
    const prefix = scope ? `${base}-${sanitizeIdSegment(scope)}` : base;
    return {
      forItem: (itemKey: string | number): ItemActionIds =>
        buildItemActionIds(`${prefix}-${sanitizeIdSegment(itemKey)}`),
    };
  }, [instanceId, scope]);
}

/**
 * Item-level hook returning heading and action label ID bindings backed by
 * React useId(). Use inside per-item card/row components (e.g. AnnotationCard).
 */
export function useItemActionIds(scope?: string): ItemActionIds {
  const instanceId = useId();
  return useMemo(() => {
    const base = sanitizeIdSegment(instanceId);
    const prefix = scope ? `${base}-${sanitizeIdSegment(scope)}` : base;
    return buildItemActionIds(prefix);
  }, [instanceId, scope]);
}
