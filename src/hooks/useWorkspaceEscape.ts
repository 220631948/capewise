/**
 * ============================================================
 * FILE: src/hooks/useWorkspaceEscape.ts
 * PURPOSE:
 *   Centralized keyboard event coordinator for Escape dismissal on /app/map.
 *   Enforces deterministic Escape hierarchy across workspace overlays:
 *   Modal -> Major Overlay (Drawer/Studio) -> In-flight Tool -> Search -> Left Dock.
 *
 * RESPONSIBILITIES:
 *   - Listen for Escape key on window when not intercepted by focused Radix primitives
 *   - Delegate to useOverlayRegistry.getState().handleGlobalEscape()
 *   - Ensure single-press dismissal (pops exactly one layer per keypress)
 *   - Prevent accidental bubbling or duplicate closure cascades
 *
 * ARCHITECTURE ROLE:
 *   Root workspace interaction hook mounted once in MapPage.tsx.
 *
 * KEY ELEMENTS:
 *   - useWorkspaceEscape (exported custom React hook)
 *
 * DEPENDENCIES:
 *   - react (useEffect)
 *   - @/store/overlayRegistryStore (useOverlayRegistry)
 *
 * DATA FLOW:
 *   Input: Native KeyboardEvent ('Escape')
 *   Output: Invokes handleGlobalEscape() on active overlay state machine
 *
 * CHANGE NOTES:
 *   - 2026-10-04: Initial implementation per Phase 1 Workspace Composition Plan.
 *   - 2026-12-28: Switched window keydown listener to bubble phase and added
 *     defaultPrevented + contentEditable guards so Radix Dialog onEscapeKeyDown
 *     handles active non-modal drawers first (preserving onCloseAutoFocus) without
 *     double-firing a second overlay layer.
 *
 * AI AGENT NOTES:
 *   - Radix dialogs/popovers manage their own internal Escape keys via onEscapeKeyDown.
 *   - This hook governs global workspace docks, tools, and search.
 * ============================================================
 */

import { useEffect } from 'react';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';

export function useWorkspaceEscape(enabled: boolean = true) {
  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;

      // Do not consume Escape if the user is typing inside an editable field unless it's search
      const target = event.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        Boolean(target?.isContentEditable);

      // Let input handle Escape if it's not the command bar
      if (isInput && !target?.hasAttribute('data-command-input')) {
        return;
      }

      const consumed = useOverlayRegistry.getState().handleGlobalEscape();
      if (consumed) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener('keydown', handleKeyDown, false);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, false);
    };
  }, [enabled]);
}
