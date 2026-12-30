/**
 * ============================================================
 * FILE: src/contexts/PortalContainerContext.tsx
 * PURPOSE:
 *   Lightweight React context providing an optional DOM portal host element
 *   so modals and dialogs opened inside theme-scoped layouts (such as
 *   PublicLayout's `.dark.public-editorial` shell) portal inside the scoped
 *   subtree instead of escaping to `document.body`.
 *
 * RESPONSIBILITIES:
 *   - Expose PortalContainerContext, PortalContainerProvider, and usePortalContainer
 *   - Keep zero UI-library dependencies so eager layouts can import it without
 *     pulling Radix chunks into the initial bundle
 *
 * ARCHITECTURE ROLE:
 *   Shared theme-scoping bridge between layout shells (PublicLayout) and
 *   portaled UI primitives (DialogContent).
 *
 * KEY ELEMENTS:
 *   - PortalContainerContext
 *   - PortalContainerProvider
 *   - usePortalContainer
 *
 * DEPENDENCIES:
 *   - react (createContext, useContext)
 *
 * DATA FLOW:
 *   Input: HTMLElement | null portal host ref from an ancestor layout
 *   Output: HTMLElement | null consumed by DialogContent / DialogPortal
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to keep public-route dialogs inside `.dark.public-editorial`.
 * ============================================================
 */

import React, { createContext, useContext } from 'react';

export const PortalContainerContext = createContext<HTMLElement | null>(null);

export interface PortalContainerProviderProps {
  value: HTMLElement | null;
  children?: React.ReactNode;
}

export const PortalContainerProvider: React.FC<PortalContainerProviderProps> = ({
  value,
  children,
}) => (
  <PortalContainerContext.Provider value={value}>
    {children}
  </PortalContainerContext.Provider>
);

export function usePortalContainer(): HTMLElement | null {
  return useContext(PortalContainerContext);
}
