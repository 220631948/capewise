/**
 * ============================================================
 * FILE: src/components/map/workspace/MapOverlayZone.tsx
 * PURPOSE:
 *   The map workspace's composition primitives. MapOverlayZone reserves one of
 *   the seven canvas sub-zones inside the measured safe area, and MapOverlay
 *   registers a single surface into that zone so it inherits position,
 *   stacking, yield behaviour and mobile mode from the workspace instead of
 *   hardcoding its own offsets.
 *
 * RESPONSIBILITIES:
 *   - Position zone containers from --map-safe-* custom properties
 *   - Stack same-zone surfaces with a gap instead of letting them overlap
 *   - Tag every surface with data-overlay-id / data-overlay-zone for QA probes
 *   - Hide a surface deterministically when the registry says it must yield
 *   - Apply the declared mobileMode for narrow viewports
 *
 * ARCHITECTURE ROLE:
 *   Placement layer rendering. Consumed by MapPage's overlay JSX and by
 *   individual map surfaces. It reads placement from workspaceGeometry and
 *   yield state from overlayRegistryStore; it owns no feature state.
 *
 * KEY ELEMENTS:
 *   - MapOverlayZone ({ zone, children, className })
 *   - MapOverlay ({ id, children, className, style, hidden })
 *   - useIsYielding(id)
 *   - ZONE_STYLE (zone -> CSS inset/alignment mapping)
 *
 * DEPENDENCIES:
 *   - react
 *   - getPlacement, type OverlayZone from ./workspaceGeometry
 *   - useOverlayRegistry from @/store/overlayRegistryStore
 *
 * DATA FLOW:
 *   Input:  zone name + surface id + children.
 *   Output: a positioned wrapper element carrying the overlay contract
 *           attributes, or nothing when the surface yields / is hidden.
 *
 * CHANGE NOTES:
 *   - Zone containers are pointer-events-none and surfaces opt back in, so the
 *     gaps between floating panels stay draggable on the map.
 *   - bottom-left sits above --map-scale-rail because MapLibre's scale control
 *     is anchored to the same corner by src/index.css; both read the same
 *     workspace variables, so the offset is shared rather than guessed twice.
 *   - top-center and bottom-center are bounded by --map-corner-left /
 *     --map-corner-right instead of being centered on the whole canvas, and
 *     bottom-center is additionally lifted by --map-corner-band. They are
 *     `left`+`right` insets rather than `left:50%` + translateX, so a wide
 *     contextual HUD can no longer land on the scale control, the MapLibre
 *     control column, the status rail, or the right dock.
 *   - A missing placement id renders its children unstyled rather than
 *     throwing, so an unregistered surface degrades to today's behaviour
 *     instead of disappearing.
 *
 * AI AGENT NOTES:
 *   - Do not add per-component pixel offsets here; add a zone or adjust the
 *     placement contract in workspaceGeometry.ts.
 *   - z-index comes from the existing semantic scale only (--z-index-hud ..
 *     --z-index-toast); never introduce a raw large integer to win a stacking
 *     argument.
 * ============================================================
 */
import React, { type CSSProperties, type ReactNode } from 'react';
import { getPlacement, type OverlayZone } from './workspaceGeometry';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import { useWorkspaceGeometryStore } from '@/store/workspaceGeometryStore';
import { cn } from '@/lib/utils';

/**
 * Zone geometry expressed entirely in safe-area variables. `alignItems` makes
 * multiple occupants of one zone stack as a column instead of colliding.
 */
const ZONE_STYLE: Record<OverlayZone, CSSProperties> = {
  'top-left': { top: 'var(--map-safe-top, 16px)', left: 'var(--map-safe-left, 16px)', alignItems: 'flex-start' },
  'top-center': {
    top: 'var(--map-safe-top, 16px)',
    left: 'calc(var(--map-safe-left, 16px) + var(--map-corner-left, 152px))',
    right: 'calc(var(--map-safe-right, 16px) + var(--map-corner-right, 70px))',
    alignItems: 'center',
  },
  'top-right': { top: 'var(--map-safe-top, 16px)', right: 'var(--map-safe-right, 16px)', alignItems: 'flex-end' },
  center: {
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  'bottom-left': {
    bottom: 'calc(var(--map-safe-bottom, 48px) + var(--map-scale-rail, 64px))',
    left: 'var(--map-safe-left, 16px)',
    alignItems: 'flex-start',
    flexDirection: 'column-reverse',
  },
  'bottom-center': {
    bottom: 'calc(var(--map-safe-bottom, 48px) + var(--map-corner-band, 124px))',
    left: 'calc(var(--map-safe-left, 16px) + var(--map-corner-left, 152px))',
    right: 'calc(var(--map-safe-right, 16px) + var(--map-corner-right, 70px))',
    alignItems: 'center',
    flexDirection: 'column-reverse',
  },
  'bottom-right': {
    bottom: 'var(--map-safe-bottom, 48px)',
    right: 'var(--map-safe-right, 16px)',
    alignItems: 'flex-end',
    flexDirection: 'column-reverse',
  },
};

/** Maximum vertical space a zone may claim, so it can never bury the canvas. */
const ZONE_MAX_HEIGHT = 'calc(100% - var(--map-safe-top, 16px) - var(--map-safe-bottom, 48px))';

export interface MapOverlayZoneProps {
  zone: OverlayZone;
  children: ReactNode;
  className?: string;
  /** Extra horizontal cap for the whole column (defaults to the safe width). */
  maxWidth?: number | string;
}

/**
 * A reserved band of the map canvas. Renders a non-interactive flex column;
 * each MapOverlay child re-enables pointer events for itself only.
 */
export const MapOverlayZone: React.FC<MapOverlayZoneProps> = ({ zone, children, className, maxWidth }) => (
  <div
    data-overlay-zone={zone}
    className={cn('pointer-events-none absolute z-auto flex flex-col gap-2', className)}
    style={{ ...ZONE_STYLE[zone], maxHeight: ZONE_MAX_HEIGHT, maxWidth: maxWidth ?? 'var(--map-safe-width, 100%)' }}
  >
    {children}
  </div>
);

/** True when the registry has decided this surface must yield to a dominant one. */
export function useIsYielding(id: string): boolean {
  return useOverlayRegistry((s) => s.yielding.includes(id));
}

export interface MapOverlayProps {
  /** Placement id declared in workspaceGeometry's OVERLAY_PLACEMENTS. */
  id: string;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  /** Caller-driven visibility, kept separate from registry-driven yielding. */
  hidden?: boolean;
}

/**
 * Registers one surface with the workspace: applies its declared stacking level
 * and hides it when a higher-priority overlay owns the interaction.
 */
export const MapOverlay: React.FC<MapOverlayProps> = ({ id, children, className, style, hidden = false }) => {
  const placement = getPlacement(id);
  const yielding = useIsYielding(id);
  const isDesktop = useWorkspaceGeometryStore((s) => s.isDesktop);

  if (hidden || yielding) return null;

  if (!placement) {
    return (
      <div data-overlay-id={id} className={cn('pointer-events-auto', className)} style={style}>
        {children}
      </div>
    );
  }

  if (!isDesktop && placement.mobileMode === 'hide') return null;

  return (
    <div
      data-overlay-id={placement.id}
      data-overlay-zone={placement.zone ?? ''}
      data-overlay-category={placement.category}
      className={cn('pointer-events-auto min-w-0', className)}
      style={{
        maxWidth: placement.maxWidth ? `${placement.maxWidth}px` : undefined,
        maxHeight: placement.maxHeight ? `${placement.maxHeight}px` : undefined,
        ...style,
      }}
    >
      {children}
    </div>
  );
};
