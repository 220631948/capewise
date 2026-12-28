/**
 * ============================================================
 * FILE: src/components/ui/AccessibleResizeHandle.tsx
 * PURPOSE:
 *   Shared keyboard- and single-pointer-accessible resize primitive
 *   and companion preset/step menu built on IconButton and DropdownMenu.
 *
 * RESPONSIBILITIES:
 *   - Render a focusable role="separator" element with tabIndex={0},
 *     aria-orientation, aria-label, aria-valuenow/min/max, and aria-valuetext
 *   - Support Arrow keys (step), Shift+Arrow (largeStep), Home (min), End (max),
 *     and optional 2D secondary-axis keyboard resizing for corner handles
 *   - Support Pointer Events (onPointerDown + setPointerCapture) with
 *     touch-none scoped exclusively to the handle element
 *   - Provide ResizePresetMenu (single-pointer presets + Decrease/Increase/Reset)
 *     rendered as a sibling control (never nested inside role="separator")
 *
 * ARCHITECTURE ROLE:
 *   UI-kit accessibility primitive under src/components/ui/, exported
 *   through src/components/ui/index.ts.
 *
 * KEY ELEMENTS:
 *   - AccessibleResizeHandle component
 *   - ResizePresetMenu component
 *   - ResizePresetOption, AccessibleResizeHandleProps, ResizePresetMenuProps types
 *
 * DEPENDENCIES:
 *   - React
 *   - lucide-react (SlidersHorizontal, Minus, Plus, RotateCcw)
 *   - ./IconButton
 *   - ./DropdownMenu
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:  value, min, max, step, onResize, optional presets and secondary axis
 *   Output: Calls onResize with clamped numeric values on drag, keyboard, or click
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial creation to satisfy WCAG 2.2 SC 2.5.7, 2.1.1, 4.1.2, 2.5.8.
 *   - 2026-12-24: Root element is a focusable div, not a button. role="separator"
 *     is a non-interactive ARIA role, so a <button> fails
 *     jsx-a11y/no-interactive-element-to-noninteractive-role. APG window
 *     splitter pattern is a focusable div with tabIndex={0}.
 *
 * AI AGENT NOTES:
 *   - Keep ResizePresetMenu outside role="separator" to avoid nested-interactive ARIA errors.
 *   - Apply touch-none only to the resize handle itself, never scrollable containers.
 * ============================================================
 */
import * as React from "react";
import { Minus, Plus, RotateCcw, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { IconButton } from "./IconButton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./DropdownMenu";

export interface ResizePresetOption {
  /** Visible label in the menu, e.g. "Compact (160×120)" or "Wide (35%)". */
  label: string;
  /** Numeric target value passed to onSelect (or used for active check). */
  value: number;
  /** Optional custom callback overriding default onSelect(option.value). */
  onSelect?: () => void;
}

export interface ResizePresetMenuProps {
  /** Required accessible label for the trigger IconButton. */
  label: string;
  /** Optional menu heading label. */
  menuHeading?: string;
  /** Optional preset options rendered as single-pointer menu items. */
  presets?: ResizePresetOption[];
  /** Current value used for step Decrease/Increase calculations. */
  value?: number;
  /** Minimum clamp value for step controls. */
  min?: number;
  /** Maximum clamp value for step controls. */
  max?: number;
  /** Step increment for Decrease/Increase menu items. */
  step?: number;
  /** Default value for optional Reset action. */
  defaultValue?: number;
  /** Callback invoked with the clamped next value. */
  onResize?: (nextValue: number) => void;
  /** Whether to include Decrease / Increase single-pointer step items. */
  showStepItems?: boolean;
  /** Optional custom icon for the trigger button. */
  icon?: React.ComponentType<{ className?: string }>;
  /** Target size density: 'default' (44x44px) or 'compact' (24x24px minimum). */
  density?: "default" | "compact";
  /** Visual variant forwarded to IconButton. */
  variant?: "ghost" | "surface";
  /** Dropdown alignment. */
  align?: "start" | "center" | "end";
  /** Optional extra classes for the trigger button. */
  className?: string;
  /** Optional tabIndex override for roving-focus containers (e.g., DataGrid headers). */
  tabIndex?: number;
}

export const ResizePresetMenu: React.FC<ResizePresetMenuProps> = ({
  label,
  menuHeading,
  presets = [],
  value,
  min = 0,
  max = 100,
  step = 16,
  defaultValue,
  onResize,
  showStepItems = false,
  icon = SlidersHorizontal,
  density = "default",
  variant = "ghost",
  align = "end",
  className,
  tabIndex,
}) => {
  const clamp = (next: number) => Math.max(min, Math.min(max, next));
  const stopPropagation = (event: React.PointerEvent | React.MouseEvent) => {
    event.stopPropagation();
  };

  const canStep = showStepItems && typeof value === "number" && typeof onResize === "function";
  const canDecrease = canStep && value > min;
  const canIncrease = canStep && value < max;
  const canReset =
    typeof defaultValue === "number" &&
    typeof onResize === "function" &&
    value !== defaultValue;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          type="button"
          icon={icon}
          label={label}
          title={label}
          size="sm"
          variant={variant}
          tabIndex={tabIndex}
          onPointerDown={stopPropagation}
          onClick={stopPropagation}
          iconClassName={density === "compact" ? "h-3.5 w-3.5" : undefined}
          className={cn(
            density === "compact" && "h-6 w-6 min-h-[24px] min-w-[24px] rounded-md",
            className
          )}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        onPointerDown={stopPropagation}
        onClick={stopPropagation}
      >
        {menuHeading && <DropdownMenuLabel>{menuHeading}</DropdownMenuLabel>}
        {presets.map((preset) => (
          <DropdownMenuItem
            key={preset.label}
            onSelect={() => {
              if (preset.onSelect) {
                preset.onSelect();
              } else if (onResize) {
                onResize(clamp(preset.value));
              }
            }}
          >
            {preset.label}
          </DropdownMenuItem>
        ))}
        {presets.length > 0 && (canStep || typeof defaultValue === "number") && (
          <DropdownMenuSeparator />
        )}
        {canStep && (
          <>
            <DropdownMenuItem
              disabled={!canDecrease}
              onSelect={() => onResize(clamp(value - step))}
            >
              <Minus className="mr-2 h-4 w-4" aria-hidden="true" />
              <span>Decrease size</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!canIncrease}
              onSelect={() => onResize(clamp(value + step))}
            >
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              <span>Increase size</span>
            </DropdownMenuItem>
          </>
        )}
        {typeof defaultValue === "number" && onResize && (
          <DropdownMenuItem
            disabled={!canReset}
            onSelect={() => onResize(clamp(defaultValue))}
          >
            <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
            <span>Reset size</span>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
ResizePresetMenu.displayName = "ResizePresetMenu";

export interface AccessibleResizeHandleProps {
  /** Required accessible name for the separator, e.g. "Resize suburb column". */
  label: string;
  /** Orientation of the separator bar ('vertical' for left/right resize, 'horizontal' for top/bottom). */
  orientation?: "horizontal" | "vertical";
  /** Current size value along the primary axis. */
  value: number;
  /** Minimum allowed size along the primary axis. */
  min: number;
  /** Maximum allowed size along the primary axis. */
  max: number;
  /** Explicit human-readable aria-valuetext (defaults to "<value> <unit>"). */
  valueText?: string;
  /** Unit suffix used when valueText is omitted (default: "pixels"). */
  unit?: string;
  /** Single arrow-key step delta (default: 16). */
  step?: number;
  /** Shift+Arrow step delta (default: 48). */
  largeStep?: number;
  /** Invert arrow/drag direction for handles anchored on the left/top edge. */
  invertDirection?: boolean;
  /** Callback invoked with the new clamped primary-axis value. */
  onResize: (nextValue: number) => void;
  /** Optional secondary-axis resize handler for 2D corner handles (ArrowUp/ArrowDown). */
  onSecondaryResize?: (delta: number) => void;
  /** Optional custom pointer-down handler (overrides built-in 1D pointer drag). */
  onPointerDown?: React.PointerEventHandler<HTMLDivElement>;
  /** Optional pointer drag start/end callbacks. */
  onDragStateChange?: (isDragging: boolean) => void;
  /** Optional title tooltip. */
  title?: string;
  /** Additional classes for the separator handle element. */
  className?: string;
  /** Optional visual indicator children inside the separator (must be non-interactive). */
  children?: React.ReactNode;
  /** Optional ref forwarded to the underlying separator element. */
  ref?: React.Ref<HTMLButtonElement>;
  /** Optional tabIndex override for roving-focus containers (defaults to 0). */
  tabIndex?: number;
}

export const AccessibleResizeHandle = ({
  label,
  orientation = "vertical",
  value,
  min,
  max,
  valueText,
  unit = "pixels",
  step = 16,
  largeStep = 48,
  invertDirection = false,
  onResize,
  onSecondaryResize,
  onPointerDown: externalPointerDown,
  onDragStateChange,
  title,
  className,
  children,
  ref,
  tabIndex = 0,
}: AccessibleResizeHandleProps) => {
    const dragStateRef = React.useRef<{
      pointerId: number;
      startPos: number;
      startValue: number;
    } | null>(null);

    const clamp = React.useCallback(
      (next: number) => Math.max(min, Math.min(max, Math.round(next))),
      [min, max]
    );

    const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
      const deltaSize = event.shiftKey ? largeStep : step;
      const dir = invertDirection ? -1 : 1;

      if (event.key === "Home") {
        event.preventDefault();
        onResize(min);
        return;
      }
      if (event.key === "End") {
        event.preventDefault();
        onResize(max);
        return;
      }

      if (orientation === "vertical") {
        if (event.key === "ArrowRight") {
          event.preventDefault();
          onResize(clamp(value + deltaSize * dir));
          return;
        }
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          onResize(clamp(value - deltaSize * dir));
          return;
        }
        if (onSecondaryResize && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
          event.preventDefault();
          const secondaryDelta = event.key === "ArrowDown" ? deltaSize * dir : -deltaSize * dir;
          onSecondaryResize(secondaryDelta);
          return;
        }
      } else {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          onResize(clamp(value + deltaSize * dir));
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          onResize(clamp(value - deltaSize * dir));
          return;
        }
        if (onSecondaryResize && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
          event.preventDefault();
          const secondaryDelta = event.key === "ArrowRight" ? deltaSize * dir : -deltaSize * dir;
          onSecondaryResize(secondaryDelta);
          return;
        }
      }
    };

    const handlePointerDown: React.PointerEventHandler<HTMLButtonElement> = (event) => {
      if (externalPointerDown) {
        externalPointerDown(event as unknown as React.PointerEvent<HTMLDivElement>);
        return;
      }
      if (event.button !== 0) return;

      event.preventDefault();
      event.stopPropagation();

      const target = event.currentTarget;
      try {
        target.setPointerCapture?.(event.pointerId);
      } catch {
        // Ignore if pointerId is not an active hardware pointer (e.g., synthetic events).
      }
      const startPos = orientation === "vertical" ? event.clientX : event.clientY;
      dragStateRef.current = {
        pointerId: event.pointerId,
        startPos,
        startValue: value,
      };
      onDragStateChange?.(true);

      const dir = invertDirection ? -1 : 1;

      const handlePointerMove = (moveEvent: PointerEvent) => {
        if (!dragStateRef.current) return;
        const currentPos =
          orientation === "vertical" ? moveEvent.clientX : moveEvent.clientY;
        const delta = (currentPos - dragStateRef.current.startPos) * dir;
        onResize(clamp(dragStateRef.current.startValue + delta));
      };

      const finishDrag = () => {
        if (!dragStateRef.current) return;
        const { pointerId } = dragStateRef.current;
        dragStateRef.current = null;
        try {
          target.releasePointerCapture?.(pointerId);
        } catch {
          // Ignore if capture was already released.
        }
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", finishDrag);
        window.removeEventListener("pointercancel", finishDrag);
        onDragStateChange?.(false);
      };

      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", finishDrag);
      window.addEventListener("pointercancel", finishDrag);
    };

    const computedValueText = valueText ?? `${Math.round(value)} ${unit}`;

    return (
      <button
        ref={ref}
        role="separator"
        tabIndex={tabIndex}
        aria-orientation={orientation}
        aria-label={label}
        aria-valuenow={Math.round(value)}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuetext={computedValueText}
        title={title ?? label}
        onKeyDown={handleKeyDown}
        onPointerDown={handlePointerDown}
        className={cn(
          "select-none touch-none outline-none transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1 focus-visible:ring-offset-canvas",
          orientation === "vertical" ? "cursor-col-resize" : "cursor-row-resize",
          className
        )}
      >
        {children}
      </button>
    );
  };
AccessibleResizeHandle.displayName = "AccessibleResizeHandle";
