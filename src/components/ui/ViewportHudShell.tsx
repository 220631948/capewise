/**
 * ============================================================
 * FILE: src/components/ui/ViewportHudShell.tsx
 * PURPOSE:
 *   Lightweight, map-library-free responsive HUD layout shell and slot
 *   primitives modeled on the OverlayZone taxonomy in overlayRegistryStore.
 *   Consumes the shared viewport safe-area CSS tokens (--hud-top-inset,
 *   --hud-bottom-inset, --hud-side-inset) defined in src/index.css so
 *   floating overlays across /, /app/map, and /app/map3d never collide.
 *
 * RESPONSIBILITIES:
 *   - Render a pointer-transparent viewport overlay frame (absolute or fixed)
 *   - Position named HUD slots (top-left, top-right, bottom-center, bottom-right)
 *     using shared safe-area CSS custom properties
 *   - Render a collapsible mobile bottom-sheet (<640px, collapsed by default)
 *     that automatically promotes to a desktop corner slot (>=640px) without
 *     mounting duplicate child trees
 *   - Enforce WCAG 2.2 AA >=44px touch targets, visible focus rings, and
 *     Escape-to-collapse keyboard handling on mobile bottom sheets
 *
 * ARCHITECTURE ROLE:
 *   Shared UI layout primitive consumed by public landing overlays and
 *   authenticated map workspaces. Deliberately carries zero MapLibre, Turf,
 *   or GIS vendor imports so importing it on / keeps the public entry lean.
 *
 * KEY ELEMENTS:
 *   - HudSlotZone (exported type aligned with OverlayZone + 'bottom-sheet')
 *   - ViewportHudShell (exported layout frame)
 *   - ViewportHudSlot (exported corner/edge slot primitive)
 *   - ViewportHudBottomSheet (exported collapsible mobile sheet / desktop slot)
 *
 * DEPENDENCIES:
 *   - react, lucide-react (ChevronUp, ChevronDown, X), @/lib/utils (cn)
 *   - type-only import of OverlayZone from @/store/overlayRegistryStore
 *
 * DATA FLOW:
 *   Input:
 *     Slot children, zone placement, optional controlled/uncontrolled sheet state
 *   Output:
 *     Safe-area positioned HUD overlays with accessible mobile sheet collapse
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial implementation of unified responsive HUD layout shell
 *     and slot primitives consuming --hud-top-inset, --hud-bottom-inset, and
 *     --hud-side-inset.
 *   - 2026-12-27: Added 'bottom-left' to HudCornerZone and SLOT_BASE_CLASSES
 *     so React HUD scale bars and attribution/navigation clusters share the same
 *     safe-area layout shell with zero GIS vendor imports.
 *
 * AI AGENT NOTES:
 *   - NEVER import maplibre-gl, react-map-gl, or @turf/* here; PublicLayout/Landing
 *     must remain free of GIS vendor chunks.
 *   - Use surface-*, primary-*, state-*, and focus-ring design tokens only.
 * ============================================================
 */

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { OverlayZone } from '@/store/overlayRegistryStore';

export type HudCornerZone = Extract<
  OverlayZone,
  'top-left' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right'
>;

export type HudSlotZone = HudCornerZone | 'bottom-sheet';

export interface ViewportHudShellProps {
  children: React.ReactNode;
  /** 'absolute' for map viewports; 'fixed' for full-viewport landing overlays. */
  positioning?: 'absolute' | 'fixed';
  className?: string;
  ariaLabel?: string;
}

export const ViewportHudShell: React.FC<ViewportHudShellProps> = ({
  children,
  positioning = 'absolute',
  className,
  ariaLabel,
}) => {
  return (
    <div
      data-hud-shell="true"
      aria-label={ariaLabel}
      className={cn(
        positioning === 'fixed' ? 'fixed' : 'absolute',
        'inset-0 pointer-events-none z-[var(--z-controls,20)]',
        className,
      )}
    >
      {children}
    </div>
  );
};

export interface ViewportHudSlotProps {
  zone: HudCornerZone;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  dataOverlayId?: string;
}

const SLOT_BASE_CLASSES: Record<HudCornerZone, string> = {
  'top-left':
    'absolute top-[var(--hud-top-inset)] left-[var(--hud-side-inset)] pointer-events-auto flex flex-col items-start gap-2',
  'top-right':
    'absolute top-[var(--hud-top-inset)] right-[var(--hud-side-inset)] pointer-events-auto flex flex-col items-end gap-2',
  'bottom-left':
    'absolute bottom-[var(--hud-bottom-inset)] left-[var(--hud-side-inset)] pointer-events-auto flex flex-col items-start gap-2',
  'bottom-center':
    'absolute bottom-[var(--hud-bottom-inset)] inset-x-[var(--hud-side-inset)] pointer-events-none flex flex-col items-center justify-end',
  'bottom-right':
    'absolute bottom-[var(--hud-bottom-inset)] right-[var(--hud-side-inset)] pointer-events-auto flex flex-col items-end gap-2',
};

export const ViewportHudSlot: React.FC<ViewportHudSlotProps> = ({
  zone,
  children,
  className,
  style,
  dataOverlayId,
}) => {
  return (
    <div
      data-hud-zone={zone}
      data-overlay-id={dataOverlayId}
      style={style}
      className={cn(SLOT_BASE_CLASSES[zone], className)}
    >
      {children}
    </div>
  );
};

export interface ViewportHudBottomSheetProps {
  /** Visible title on the collapsed mobile trigger pill and expanded sheet header. */
  title: string;
  /** Optional concise subtitle shown in the collapsed mobile trigger pill. */
  summary?: string;
  /** Optional leading icon rendered inside the mobile trigger pill. */
  icon?: React.ReactNode;
  /** Desktop slot placement at >=640px (sm:). Defaults to 'top-left'. */
  desktopZone?: Extract<OverlayZone, 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'>;
  /** Initial open state on mobile (<640px). Defaults to false (collapsed). */
  defaultMobileOpen?: boolean;
  /** Controlled open state on mobile (<640px). */
  mobileOpen?: boolean;
  /** Callback invoked when mobile open state changes. */
  onMobileOpenChange?: (open: boolean) => void;
  /** Additional classes for the desktop container / wrapper. */
  className?: string;
  /** Additional classes for the children container. */
  contentClassName?: string;
  children: React.ReactNode;
}

const DESKTOP_ZONE_CLASSES: Record<
  NonNullable<ViewportHudBottomSheetProps['desktopZone']>,
  string
> = {
  'top-left':
    'sm:top-[var(--hud-top-inset)] sm:left-[var(--hud-side-inset)] sm:right-auto sm:bottom-auto sm:max-w-sm',
  'top-right':
    'sm:top-[var(--hud-top-inset)] sm:right-[var(--hud-side-inset)] sm:left-auto sm:bottom-auto sm:max-w-sm',
  'bottom-left':
    'sm:bottom-[var(--hud-bottom-inset)] sm:left-[var(--hud-side-inset)] sm:right-auto sm:top-auto sm:max-w-sm',
  'bottom-right':
    'sm:bottom-[var(--hud-bottom-inset)] sm:right-[var(--hud-side-inset)] sm:left-auto sm:top-auto sm:max-w-sm',
};

export const ViewportHudBottomSheet: React.FC<ViewportHudBottomSheetProps> = ({
  title,
  summary,
  icon,
  desktopZone = 'top-left',
  defaultMobileOpen = false,
  mobileOpen,
  onMobileOpenChange,
  className,
  contentClassName,
  children,
}) => {
  const [uncontrolledOpen, setUncontrolledOpen] = useState<boolean>(defaultMobileOpen);
  const isOpen = mobileOpen !== undefined ? mobileOpen : uncontrolledOpen;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const contentId = useId();

  const setOpen = useCallback(
    (next: boolean) => {
      if (mobileOpen === undefined) {
        setUncontrolledOpen(next);
      }
      onMobileOpenChange?.(next);
    },
    [mobileOpen, onMobileOpenChange],
  );

  // Escape-to-collapse keyboard handler for mobile bottom sheet
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, setOpen]);

  return (
    <div
      data-hud-zone="bottom-sheet"
      data-hud-sheet-open={isOpen ? 'true' : 'false'}
      className={cn(
        'absolute bottom-[var(--hud-bottom-inset)] left-[var(--hud-side-inset)] right-[var(--hud-side-inset)] pointer-events-auto flex flex-col gap-2 z-20',
        'sm:w-full',
        DESKTOP_ZONE_CLASSES[desktopZone],
        className,
      )}
    >
      {/* Mobile (<640px) collapsed trigger bar */}
      {!isOpen && (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={false}
          aria-controls={contentId}
          className="sm:hidden flex min-h-[44px] w-full items-center justify-between gap-3 rounded-2xl border border-surface-200 dark:border-surface-300 bg-surface-50/95 dark:bg-surface-100/95 px-4 py-2.5 text-left text-surface-900 shadow-2xl backdrop-blur-md transition-colors hover:bg-surface-100 dark:hover:bg-surface-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            {icon && <span className="shrink-0" aria-hidden="true">{icon}</span>}
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-xs font-bold tracking-tight text-surface-900">
                {title}
              </span>
              {summary && (
                <span className="truncate text-[11px] text-surface-600">
                  {summary}
                </span>
              )}
            </span>
          </span>
          <ChevronUp className="h-4 w-4 shrink-0 text-surface-600" aria-hidden="true" />
        </button>
      )}

      {/* Mobile (<640px) expanded sheet header */}
      {isOpen && (
        <div
          role="region"
          aria-label={title}
          className="sm:hidden flex items-center justify-between gap-2 rounded-t-2xl border border-b-0 border-surface-200 dark:border-surface-300 bg-surface-50/95 dark:bg-surface-100/95 px-4 py-2 text-surface-900 shadow-xl backdrop-blur-md"
        >
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              triggerRef.current?.focus();
            }}
            aria-expanded={true}
            aria-controls={contentId}
            className="flex min-h-[44px] flex-1 items-center gap-2 text-left text-xs font-bold tracking-tight text-surface-900 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] rounded-lg"
          >
            {icon && <span className="shrink-0" aria-hidden="true">{icon}</span>}
            <span className="truncate">{title}</span>
            <ChevronDown className="h-4 w-4 shrink-0 text-surface-600" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              triggerRef.current?.focus();
            }}
            aria-label={`Collapse ${title}`}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-surface-600 hover:bg-surface-200 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Single shared children tree: hidden on mobile when collapsed, scrollable sheet when open, always visible >=640px */}
      <div
        id={contentId}
        className={cn(
          isOpen
            ? 'flex -mt-2 max-h-[62vh] flex-col gap-3 overflow-y-auto rounded-b-2xl border border-t-0 border-surface-200 dark:border-surface-300 bg-surface-50/95 dark:bg-surface-100/95 p-3 shadow-2xl backdrop-blur-md sm:mt-0 sm:max-h-none sm:overflow-visible sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none sm:backdrop-blur-none'
            : 'hidden sm:flex sm:flex-col sm:gap-3',
          contentClassName,
        )}
      >
        {children}
      </div>
    </div>
  );
};
