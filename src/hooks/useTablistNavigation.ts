/**
 * ============================================================
 * FILE: src/hooks/useTablistNavigation.ts
 * PURPOSE:
 *   Headless WAI-ARIA Tabs Pattern hook providing roving tabIndex,
 *   ArrowLeft/ArrowRight/Home/End keyboard navigation with DOM focus
 *   transfer, and linked tab/tabpanel ARIA attributes for animated
 *   tablists that preserve custom Framer Motion DOM trees.
 *
 * RESPONSIBILITIES:
 *   - Generate deterministic or unique tab and tabpanel IDs
 *   - Return getTabProps(tab) with role="tab", id, aria-selected,
 *     aria-controls, roving tabIndex, ref, onClick, and onKeyDown
 *   - Return getPanelProps(tab?) with role="tabpanel", id, and aria-labelledby
 *   - Move selection and DOM focus on ArrowLeft, ArrowRight, Home, and End
 *
 * ARCHITECTURE ROLE:
 *   Shared accessibility hook consumed by landing-page animated tablists
 *   (ProductCapabilitiesMatrix, LiveMvpGisCard, AppScreensExplorer,
 *   CustomerSolutionsSection). Workspace surfaces use @/components/ui/Tabs.
 *
 * KEY ELEMENTS:
 *   - useTablistNavigation (named export)
 *   - UseTablistNavigationOptions, TabTriggerProps, TabPanelProps
 *
 * DEPENDENCIES:
 *   - react (useCallback, useId, useRef)
 *
 * DATA FLOW:
 *   Input: ordered tabs array, activeTab, onSelect callback, optional idPrefix & sharedPanel
 *   Output: { getTabProps, getPanelProps } prop getters
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation to remediate WCAG 2.2 Level A SC 4.1.2
 *     and SC 2.1.1 across animated landing-page tablists.
 *
 * AI AGENT NOTES:
 *   - Consumers must attach getPanelProps() to a valid role="tabpanel" element
 *     and wrap triggers inside a role="tablist" container with an accessible name.
 * ============================================================
 */

import { useCallback, useId, useRef, type KeyboardEvent } from 'react';

export interface UseTablistNavigationOptions<T extends string> {
  /** Ordered list of tab identifiers */
  tabs: readonly T[];
  /** Currently selected tab identifier */
  activeTab: T;
  /** Callback invoked when a tab is activated via click or keyboard */
  onSelect: (tab: T) => void;
  /** Optional prefix for generated tab and panel DOM IDs (falls back to React useId) */
  idPrefix?: string;
  /**
   * When true, all tabs reference a single shared panel ID (`${prefix}-panel`)
   * whose `aria-labelledby` updates to the active tab's ID. Useful for single-panel
   * `AnimatePresence` showcases so `aria-controls` always resolves to a mounted node.
   */
  sharedPanel?: boolean;
}

export interface TabTriggerProps {
  id: string;
  role: 'tab';
  type: 'button';
  'aria-selected': boolean;
  'aria-controls': string;
  tabIndex: 0 | -1;
  ref: (el: HTMLButtonElement | null) => void;
  onClick: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}

export interface TabPanelProps {
  id: string;
  role: 'tabpanel';
  'aria-labelledby': string;
}

export interface UseTablistNavigationResult<T extends string> {
  getTabProps: (tab: T) => TabTriggerProps;
  getPanelProps: (tab?: T) => TabPanelProps;
}

export function useTablistNavigation<T extends string>({
  tabs,
  activeTab,
  onSelect,
  idPrefix,
  sharedPanel = false,
}: UseTablistNavigationOptions<T>): UseTablistNavigationResult<T> {
  const autoId = useId();
  const prefix = idPrefix ?? autoId;
  const tabRefs = useRef<Map<T, HTMLButtonElement>>(new Map());

  const getTabId = useCallback(
    (tab: T) => `${prefix}-tab-${tab}`,
    [prefix]
  );

  const getPanelId = useCallback(
    (tab: T) => (sharedPanel ? `${prefix}-panel` : `${prefix}-panel-${tab}`),
    [prefix, sharedPanel]
  );

  const getTabProps = useCallback(
    (tab: T): TabTriggerProps => {
      const isSelected = tab === activeTab;
      return {
        id: getTabId(tab),
        role: 'tab',
        type: 'button',
        'aria-selected': isSelected,
        'aria-controls': getPanelId(tab),
        tabIndex: isSelected ? 0 : -1,
        ref: (el: HTMLButtonElement | null) => {
          if (el) {
            tabRefs.current.set(tab, el);
          } else {
            tabRefs.current.delete(tab);
          }
        },
        onClick: () => {
          onSelect(tab);
        },
        onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
          if (tabs.length === 0) return;

          const currentIndex = tabs.indexOf(tab);
          const safeIndex = currentIndex === -1 ? 0 : currentIndex;
          let nextIndex: number | null = null;

          switch (event.key) {
            case 'ArrowRight':
              nextIndex = (safeIndex + 1) % tabs.length;
              break;
            case 'ArrowLeft':
              nextIndex = (safeIndex - 1 + tabs.length) % tabs.length;
              break;
            case 'Home':
              nextIndex = 0;
              break;
            case 'End':
              nextIndex = tabs.length - 1;
              break;
            default:
              return;
          }

          event.preventDefault();
          const nextTab = tabs[nextIndex];
          if (nextTab === undefined) return;
          onSelect(nextTab);
          tabRefs.current.get(nextTab)?.focus();
        },
      };
    },
    [activeTab, getPanelId, getTabId, onSelect, tabs]
  );

  const getPanelProps = useCallback(
    (tab?: T): TabPanelProps => {
      const resolvedTab = tab ?? activeTab;
      return {
        id: getPanelId(resolvedTab),
        role: 'tabpanel',
        'aria-labelledby': getTabId(resolvedTab),
      };
    },
    [activeTab, getPanelId, getTabId]
  );

  return { getTabProps, getPanelProps };
}
