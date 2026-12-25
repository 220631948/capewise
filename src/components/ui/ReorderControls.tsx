/**
 * ============================================================
 * FILE: src/components/ui/ReorderControls.tsx
 * PURPOSE:
 *   Shared single-pointer and keyboard-accessible reorder primitive
 *   composed from IconButton and DropdownMenu. Pairs with @dnd-kit
 *   drag-and-drop lists, tables, and grids so every reorderable item
 *   can be moved with single clicks or taps without dragging.
 *
 * RESPONSIBILITIES:
 *   - Render Move Up/Down, Move Left/Right, or Move Previous/Next controls
 *   - Enforce required itemLabel for descriptive aria-label names
 *   - Disable boundary actions when an item is first or last
 *   - Preserve keyboard focus on the triggered control after DOM reorder
 *   - Announce position changes via a polite aria-live="polite" region
 *   - Stop pointer/click propagation to avoid firing parent drag listeners
 *
 * ARCHITECTURE ROLE:
 *   UI-kit accessibility primitive under src/components/ui/, exported
 *   through src/components/ui/index.ts.
 *
 * KEY ELEMENTS:
 *   - ReorderControls component
 *   - ReorderControlsProps, ReorderOrientation, ReorderDensity types
 *
 * DEPENDENCIES:
 *   - React
 *   - lucide-react (ArrowUp, ArrowDown, ArrowLeft, ArrowRight, MoreHorizontal)
 *   - ./IconButton
 *   - ./DropdownMenu
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:  itemLabel, orientation, position (1-based), total, onMovePrev, onMoveNext
 *   Output: Invokes onMovePrev/onMoveNext, restores focus, announces status text
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial creation to satisfy WCAG 2.2 SC 2.5.7, 2.1.1, 4.1.2, 2.5.8.
 *
 * AI AGENT NOTES:
 *   - Use semantic theme tokens only (never raw hex, slate, zinc, white, black).
 *   - Keep default density at 44x44px (IconButton default); use compact (24x24px)
 *     only in dense table headers where horizontal space is constrained.
 * ============================================================
 */
import * as React from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  MoreHorizontal,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { IconButton } from "./IconButton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./DropdownMenu";

export type ReorderOrientation = "vertical" | "horizontal" | "grid";
export type ReorderDensity = "default" | "compact";
export type ReorderDisplayMode = "buttons" | "menu";

export interface ReorderControlsProps {
  /** Human-readable name of the item being reordered (used for aria-label and live announcements). */
  itemLabel: string;
  /** Axis or grid orientation controlling icons and accessible action verbs. */
  orientation?: ReorderOrientation;
  /** 1-based position of the item in its reorderable collection. */
  position: number;
  /** Total number of items in the reorderable collection. */
  total: number;
  /** Called when moving the item one step earlier (up / left / previous). */
  onMovePrev: () => void;
  /** Called when moving the item one step later (down / right / next). */
  onMoveNext: () => void;
  /** Override whether moving earlier is enabled (defaults to position > 1). */
  canMovePrev?: boolean;
  /** Override whether moving later is enabled (defaults to position < total). */
  canMoveNext?: boolean;
  /** Target size density: 'default' (44x44px) or 'compact' (24x24px minimum for dense table headers). */
  density?: ReorderDensity;
  /** Render inline IconButtons ('buttons') or a compact DropdownMenu ('menu') for narrow headers. */
  displayMode?: ReorderDisplayMode;
  /** Visual variant forwarded to IconButton. */
  variant?: "ghost" | "surface";
  /** Optional callback to forward live-region announcement text to a parent announcer. */
  onAnnounce?: (message: string) => void;
  /** Optional extra classes for the wrapper container. */
  className?: string;
  /** Optional extra classes applied to each IconButton. */
  buttonClassName?: string;
}

const ORIENTATION_CONFIG = {
  vertical: {
    prevIcon: ArrowUp,
    nextIcon: ArrowDown,
    prevVerb: "up",
    nextVerb: "down",
    prevMenuLabel: "Move up",
    nextMenuLabel: "Move down",
  },
  horizontal: {
    prevIcon: ArrowLeft,
    nextIcon: ArrowRight,
    prevVerb: "left",
    nextVerb: "right",
    prevMenuLabel: "Move left",
    nextMenuLabel: "Move right",
  },
  grid: {
    prevIcon: ArrowLeft,
    nextIcon: ArrowRight,
    prevVerb: "to previous position",
    nextVerb: "to next position",
    prevMenuLabel: "Move previous",
    nextMenuLabel: "Move next",
  },
} as const;

export const ReorderControls: React.FC<ReorderControlsProps> = ({
  itemLabel,
  orientation = "vertical",
  position,
  total,
  onMovePrev,
  onMoveNext,
  canMovePrev,
  canMoveNext,
  density = "default",
  displayMode = "buttons",
  variant = "ghost",
  onAnnounce,
  className,
  buttonClassName,
}) => {
  const prevAllowed = canMovePrev ?? position > 1;
  const nextAllowed = canMoveNext ?? position < total;

  const prevButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const nextButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const menuTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const pendingFocusRef = React.useRef<"prev" | "next" | "menu" | null>(null);

  const [announcement, setAnnouncement] = React.useState("");

  const config = ORIENTATION_CONFIG[orientation];
  const prevLabel = `Move ${itemLabel} ${config.prevVerb}`;
  const nextLabel = `Move ${itemLabel} ${config.nextVerb}`;
  const menuLabel = `Reorder ${itemLabel}`;

  const compactButtonClass =
    density === "compact"
      ? "h-6 w-6 min-h-[24px] min-w-[24px] rounded-md"
      : undefined;
  const compactIconClass = density === "compact" ? "h-3.5 w-3.5" : undefined;

  const scheduleFocusRestore = React.useCallback(
    (target: "prev" | "next" | "menu") => {
      pendingFocusRef.current = target;
      const restore = () => {
        const activeTarget = pendingFocusRef.current;
        pendingFocusRef.current = null;
        if (!activeTarget) return;

        if (activeTarget === "menu") {
          menuTriggerRef.current?.focus();
          return;
        }

        const primary =
          activeTarget === "prev" ? prevButtonRef.current : nextButtonRef.current;
        const fallback =
          activeTarget === "prev" ? nextButtonRef.current : prevButtonRef.current;

        if (primary && !primary.disabled) {
          primary.focus();
        } else if (fallback && !fallback.disabled) {
          fallback.focus();
        }
      };

      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(restore);
      } else {
        setTimeout(restore, 0);
      }
    },
    []
  );

  // Also restore focus whenever position changes after a triggered move.
  React.useEffect(() => {
    if (!pendingFocusRef.current) return;
    const target = pendingFocusRef.current;
    scheduleFocusRestore(target);
  }, [position, scheduleFocusRestore]);

  const announceMove = React.useCallback(
    (nextPosition: number) => {
      const clamped = Math.max(1, Math.min(total, nextPosition));
      const message = `Moved ${itemLabel} to position ${clamped} of ${total}`;
      setAnnouncement(message);
      onAnnounce?.(message);
    },
    [itemLabel, onAnnounce, total]
  );

  const stopDragPropagation = (event: React.PointerEvent | React.MouseEvent) => {
    event.stopPropagation();
  };

  const handleMovePrev = (event?: React.MouseEvent) => {
    event?.stopPropagation();
    if (!prevAllowed) return;
    scheduleFocusRestore(displayMode === "menu" ? "menu" : "prev");
    onMovePrev();
    announceMove(position - 1);
  };

  const handleMoveNext = (event?: React.MouseEvent) => {
    event?.stopPropagation();
    if (!nextAllowed) return;
    scheduleFocusRestore(displayMode === "menu" ? "menu" : "next");
    onMoveNext();
    announceMove(position + 1);
  };

  const liveRegion = (
    <span
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="sr-only"
    >
      {announcement}
    </span>
  );

  if (displayMode === "menu") {
    const PrevIcon = config.prevIcon;
    const NextIcon = config.nextIcon;
    return (
      <div
        className={cn("inline-flex items-center", className)}
        onPointerDown={stopDragPropagation}
      >
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              ref={menuTriggerRef}
              type="button"
              icon={MoreHorizontal}
              label={menuLabel}
              title={menuLabel}
              size="sm"
              variant={variant}
              disabled={!prevAllowed && !nextAllowed}
              onPointerDown={stopDragPropagation}
              onClick={stopDragPropagation}
              iconClassName={compactIconClass}
              className={cn(compactButtonClass, buttonClassName)}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            onPointerDown={stopDragPropagation}
            onClick={stopDragPropagation}
          >
            <DropdownMenuItem
              disabled={!prevAllowed}
              onSelect={() => handleMovePrev()}
            >
              <PrevIcon className="mr-2 h-4 w-4" aria-hidden="true" />
              <span>{config.prevMenuLabel}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!nextAllowed}
              onSelect={() => handleMoveNext()}
            >
              <NextIcon className="mr-2 h-4 w-4" aria-hidden="true" />
              <span>{config.nextMenuLabel}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {liveRegion}
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label={`Reorder ${itemLabel}`}
      className={cn("inline-flex items-center gap-0.5 shrink-0", className)}
      onPointerDown={stopDragPropagation}
    >
      <IconButton
        ref={prevButtonRef}
        type="button"
        icon={config.prevIcon}
        label={prevLabel}
        title={prevLabel}
        size="sm"
        variant={variant}
        disabled={!prevAllowed}
        onPointerDown={stopDragPropagation}
        onClick={handleMovePrev}
        iconClassName={compactIconClass}
        className={cn(compactButtonClass, buttonClassName)}
      />
      <IconButton
        ref={nextButtonRef}
        type="button"
        icon={config.nextIcon}
        label={nextLabel}
        title={nextLabel}
        size="sm"
        variant={variant}
        disabled={!nextAllowed}
        onPointerDown={stopDragPropagation}
        onClick={handleMoveNext}
        iconClassName={compactIconClass}
        className={cn(compactButtonClass, buttonClassName)}
      />
      {liveRegion}
    </div>
  );
};
ReorderControls.displayName = "ReorderControls";
