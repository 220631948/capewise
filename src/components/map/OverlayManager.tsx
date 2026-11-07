/**
 * ============================================================
 * FILE: src/components/map/OverlayManager.tsx
 * PURPOSE:
 *   Lightweight overlay slot manager for the CapeWise map workspace.
 *   Tracks the active overlay, assigns z-index slots from the
 *   design-token scale (--z-canvas through --z-toast), and ensures
 *   only one modal claims primary focus at a time (DESIGN.md §5
 *   overlay collision contract).
 *
 * RESPONSIBILITIES:
 *   - Provide overlay context (active overlay id, registered set)
 *   - Map overlay roles to z-index token utilities
 *   - Ensure single primary-focus modal at a time
 *   - Expose register/activate/deactivate API via hook
 *
 * ARCHITECTURE ROLE:
 *   Additive overlay management layer consumed by map dialogs,
 *   drawers, and tooltips. Does not modify existing components.
 *
 * KEY ELEMENTS:
 *   - OverlayManagerProvider (context provider)
 *   - useOverlayManager (hook)
 *   - OverlaySlot (z-index slot component)
 *
 * DEPENDENCIES:
 *   - React (createContext, useContext, useState, useCallback, useEffect)
 *
 * DATA FLOW:
 *   Input: overlay activation requests from components
 *   Output: active overlay id, z-index class for slot
 *
 * CHANGE NOTES:
 *   - 2026-11-07: Created as part of map UI/UX redesign overlay
 *     management layer (DESIGN.md §5 overlay collision contract)
 *   - Uses existing --z-* tokens from src/index.css only
 *
 * AI AGENT NOTES:
 *   - Additive only; does not modify existing components
 *   - No prohibited surface colors (surface-950, raw hex, slate/zinc)
 *   - Single active modal guarantee: activateOverlay replaces the
 *     previous active id, never stacks multiple primaries
 * ============================================================
 */

import { createContext, useContext, useState, useCallback, type ReactNode } from "react";

export type OverlayRole =
  | "canvas"
  | "status"
  | "controls"
  | "tool-strip"
  | "dock"
  | "drawer"
  | "dialog"
  | "modal"
  | "toast";

const ROLE_Z_INDEX: Record<OverlayRole, string> = {
  canvas: "z-canvas",
  status: "z-status",
  controls: "z-controls",
  "tool-strip": "z-tool-strip",
  dock: "z-dock",
  drawer: "z-drawer",
  dialog: "z-dialog",
  modal: "z-modal",
  toast: "z-toast",
};

interface OverlayManagerContextValue {
  activeOverlay: string | null;
  registerOverlay: (id: string) => void;
  activateOverlay: (id: string) => void;
  deactivateOverlay: (id: string) => void;
  isPrimary: (id: string) => boolean;
  zIndexFor: (role: OverlayRole) => string;
}

const OverlayManagerContext =
  createContext<OverlayManagerContextValue | undefined>(undefined);

export function OverlayManagerProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [activeOverlay, setActiveOverlay] = useState<string | null>(null);
  const [registered, setRegistered] = useState<Set<string>>(new Set());

  const registerOverlay = useCallback((id: string) => {
    setRegistered((prev) => new Set(prev).add(id));
  }, []);

  const activateOverlay = useCallback((id: string) => {
    // Only one modal claims primary focus at a time (DESIGN.md §5)
    setActiveOverlay(id);
  }, []);

  const deactivateOverlay = useCallback((id: string) => {
    setRegistered((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setActiveOverlay((current) =>
      current === id ? null : current
    );
  }, []);

  const isPrimary = useCallback(
    (id: string) => activeOverlay === id,
    [activeOverlay]
  );

  const zIndexFor = useCallback(
    (role: OverlayRole) => ROLE_Z_INDEX[role],
    []
  );

  const value: OverlayManagerContextValue = {
    activeOverlay,
    registerOverlay,
    activateOverlay,
    deactivateOverlay,
    isPrimary,
    zIndexFor,
  };

  return (
    <OverlayManagerContext.Provider value={value}>
      {children}
    </OverlayManagerContext.Provider>
  );
}

export function useOverlayManager() {
  const ctx = useContext(OverlayManagerContext);
  if (!ctx) {
    throw new Error(
      "useOverlayManager must be used within an OverlayManagerProvider"
    );
  }
  return ctx;
}

export function OverlaySlot({
  role,
  children,
}: {
  role: OverlayRole;
  children: ReactNode;
}) {
  const { zIndexFor } = useOverlayManager();
  const zIndexClass = zIndexFor(role);
  return <div className={`relative ${zIndexClass}`}>{children}</div>;
}
