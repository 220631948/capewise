/**
 * ============================================================
 * FILE: src/components/ui/Combobox.tsx
 * PURPOSE:
 *   Shared accessible WAI-ARIA 1.2 Combobox with Listbox Popup primitive.
 *   Provides keyboard navigation (ArrowDown, ArrowUp, Home, End, Enter, Escape),
 *   aria-activedescendant management, single-element role="option" rows, and
 *   external role="status" announcements for loading and empty states.
 *
 * RESPONSIBILITIES:
 *   - Manage open state (controlled or uncontrolled) and active option ID
 *   - Keep DOM focus on the combobox input while navigating options via aria-activedescendant
 *   - Close cleanly on outside pointer-down, focus-out, Escape, or option selection
 *   - Render 44px-minimum single-element role="option" rows with focus-visible rings
 *   - Announce loading and empty states outside role="listbox" via role="status"
 *
 * ARCHITECTURE ROLE:
 *   Standard combobox interaction primitive of the UI kit (reused by PlanningPage
 *   Erf search and MunicipalitySelector).
 *
 * KEY ELEMENTS:
 *   - Combobox, ComboboxInput, ComboboxList, ComboboxOption, ComboboxStatus
 *   - useComboboxContext
 *
 * DEPENDENCIES:
 *   - react
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Controlled or uncontrolled open state, input props, option rows, status copy
 *   Output:
 *     Accessible ARIA 1.2 combobox markup and option selection callbacks
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial React 19-compliant implementation (no React.forwardRef,
 *     ElementRef, or FormEvent) following OmniSearchPalette reference pattern.
 *
 * AI AGENT NOTES:
 *   - Never nest <button> inside ComboboxOption (role="option").
 *   - Always render ComboboxStatus as a sibling outside ComboboxList (role="listbox").
 * ============================================================
 */

import * as React from 'react';
import { cn } from '@/lib/utils';

export interface ComboboxContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  listboxId: string;
  activeOptionId: string | null;
  setActiveOptionId: (id: string | null) => void;
  listboxRef: React.RefObject<HTMLDivElement | null>;
  inputRef: React.RefObject<HTMLInputElement | null>;
  registerOption: (id: string, onSelect: () => void) => () => void;
  selectOptionById: (id: string) => void;
  onEscape?: () => void;
}

const ComboboxContext = React.createContext<ComboboxContextValue | null>(null);

export function useComboboxContext(): ComboboxContextValue {
  const ctx = React.useContext(ComboboxContext);
  if (!ctx) {
    throw new Error('Combobox subcomponents must be rendered inside <Combobox>.');
  }
  return ctx;
}

export interface ComboboxProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Controlled open state. */
  open?: boolean;
  /** Default open state when uncontrolled. */
  defaultOpen?: boolean;
  /** Called when open state changes. */
  onOpenChange?: (open: boolean) => void;
  /** Optional explicit ID for the listbox element (linked via aria-controls). */
  listboxId?: string;
  /** Optional callback invoked when Escape is pressed inside the combobox input. */
  onEscape?: () => void;
  /** Whether clicking outside or moving focus outside closes the combobox (default true). */
  closeOnOutsideInteraction?: boolean;
  ref?: React.Ref<HTMLDivElement>;
}

function assignRef<T>(ref: React.Ref<T> | undefined, value: T | null): void {
  if (typeof ref === 'function') {
    ref(value);
  } else if (ref && typeof ref === 'object') {
    (ref as React.MutableRefObject<T | null>).current = value;
  }
}

export function Combobox({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  listboxId: providedListboxId,
  onEscape,
  closeOnOutsideInteraction = true,
  className,
  children,
  onBlur,
  ref,
  ...props
}: ComboboxProps) {
  const generatedId = React.useId();
  const listboxId = providedListboxId ?? `${generatedId}-listbox`;

  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;

  const [activeOptionId, setActiveOptionId] = React.useState<string | null>(null);
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const listboxRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const optionHandlersRef = React.useRef<Map<string, () => void>>(new Map());

  const setOpen = React.useCallback(
    (next: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(next);
      }
      if (!next) {
        setActiveOptionId(null);
      }
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange]
  );

  React.useEffect(() => {
    if (!open) {
      setActiveOptionId(null);
    }
  }, [open]);

  React.useEffect(() => {
    if (!open || !closeOnOutsideInteraction) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open, closeOnOutsideInteraction, setOpen]);

  const registerOption = React.useCallback((id: string, onSelect: () => void) => {
    optionHandlersRef.current.set(id, onSelect);
    return () => {
      optionHandlersRef.current.delete(id);
    };
  }, []);

  const selectOptionById = React.useCallback((id: string) => {
    const handler = optionHandlersRef.current.get(id);
    if (handler) {
      handler();
    }
  }, []);

  const handleBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    onBlur?.(event);
    if (!closeOnOutsideInteraction || !open) return;
    const nextFocused = event.relatedTarget as Node | null;
    if (nextFocused && containerRef.current?.contains(nextFocused)) {
      return;
    }
    setOpen(false);
  };

  const contextValue = React.useMemo<ComboboxContextValue>(
    () => ({
      open,
      setOpen,
      listboxId,
      activeOptionId,
      setActiveOptionId,
      listboxRef,
      inputRef,
      registerOption,
      selectOptionById,
      onEscape,
    }),
    [open, setOpen, listboxId, activeOptionId, registerOption, selectOptionById, onEscape]
  );

  return (
    <ComboboxContext.Provider value={contextValue}>
      <div
        ref={(node) => {
          containerRef.current = node;
          assignRef(ref, node);
        }}
        className={cn('relative', className)}
        onBlur={handleBlur}
        {...props}
      >
        {children}
      </div>
    </ComboboxContext.Provider>
  );
}

export interface ComboboxInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'role'> {
  /** Override aria-expanded when the popup visibility depends on external conditions. */
  expanded?: boolean;
  ref?: React.Ref<HTMLInputElement>;
}

export function ComboboxInput({
  expanded,
  className,
  onChange,
  onKeyDown,
  ref,
  ...props
}: ComboboxInputProps) {
  const {
    open,
    setOpen,
    listboxId,
    activeOptionId,
    setActiveOptionId,
    listboxRef,
    inputRef,
    selectOptionById,
    onEscape,
  } = useComboboxContext();

  const isExpanded = expanded ?? open;

  const getEnabledOptions = (): HTMLElement[] => {
    const list = listboxRef.current;
    if (!list) return [];
    return Array.from(
      list.querySelectorAll<HTMLElement>('[role="option"]:not([aria-disabled="true"])')
    );
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
      }
      const options = getEnabledOptions();
      if (options.length === 0) return;
      const currentIdx = activeOptionId
        ? options.findIndex((el) => el.id === activeOptionId)
        : -1;
      const nextIdx = currentIdx === -1 ? 0 : (currentIdx + 1) % options.length;
      const nextEl = options[nextIdx];
      if (nextEl?.id) {
        setActiveOptionId(nextEl.id);
        nextEl.scrollIntoView?.({ block: 'nearest' });
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
      }
      const options = getEnabledOptions();
      if (options.length === 0) return;
      const currentIdx = activeOptionId
        ? options.findIndex((el) => el.id === activeOptionId)
        : -1;
      const nextIdx =
        currentIdx === -1 ? options.length - 1 : (currentIdx - 1 + options.length) % options.length;
      const nextEl = options[nextIdx];
      if (nextEl?.id) {
        setActiveOptionId(nextEl.id);
        nextEl.scrollIntoView?.({ block: 'nearest' });
      }
      return;
    }

    if (event.key === 'Home') {
      const options = getEnabledOptions();
      if (isExpanded && options.length > 0) {
        event.preventDefault();
        const firstEl = options[0];
        if (firstEl?.id) {
          setActiveOptionId(firstEl.id);
          firstEl.scrollIntoView?.({ block: 'nearest' });
        }
      }
      return;
    }

    if (event.key === 'End') {
      const options = getEnabledOptions();
      if (isExpanded && options.length > 0) {
        event.preventDefault();
        const lastEl = options[options.length - 1];
        if (lastEl?.id) {
          setActiveOptionId(lastEl.id);
          lastEl.scrollIntoView?.({ block: 'nearest' });
        }
      }
      return;
    }

    if (event.key === 'Enter') {
      if (isExpanded && activeOptionId) {
        event.preventDefault();
        selectOptionById(activeOptionId);
      }
      return;
    }

    if (event.key === 'Escape') {
      if (isExpanded || onEscape) {
        event.preventDefault();
        event.stopPropagation();
        setActiveOptionId(null);
        setOpen(false);
        onEscape?.();
      }
    }
  };

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setActiveOptionId(null);
    onChange?.(event);
  };

  return (
    <input
      ref={(node) => {
        inputRef.current = node;
        assignRef(ref, node);
      }}
      type="text"
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={isExpanded}
      aria-controls={listboxId}
      aria-activedescendant={isExpanded && activeOptionId ? activeOptionId : undefined}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      className={cn(
        'w-full min-h-[44px] rounded-lg border border-border-control bg-elevated text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
        className
      )}
      {...props}
    />
  );
}

export interface ComboboxListProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'role'> {
  ref?: React.Ref<HTMLDivElement>;
}

export function ComboboxList({
  className,
  children,
  ref,
  ...props
}: ComboboxListProps) {
  const { listboxId, listboxRef } = useComboboxContext();

  return (
    <div
      ref={(node) => {
        listboxRef.current = node;
        assignRef(ref, node);
      }}
      id={listboxId}
      role="listbox"
      className={cn('overflow-y-auto', className)}
      {...props}
    >
      {children}
    </div>
  );
}

export interface ComboboxOptionProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'role' | 'onSelect' | 'type'> {
  /** Unique option value used to build a stable option ID. */
  value: string;
  /** Whether this option represents the currently committed selection. */
  selected?: boolean;
  /** Whether this option is disabled and skipped during keyboard navigation. */
  disabled?: boolean;
  /** Invoked when the option is selected via pointer click or Enter key. */
  onSelect: () => void;
  ref?: React.Ref<HTMLButtonElement>;
}

export function ComboboxOption({
  value,
  selected = false,
  disabled = false,
  onSelect,
  className,
  children,
  id: providedId,
  onMouseDown,
  onMouseEnter,
  onClick,
  ref,
  ...props
}: ComboboxOptionProps) {
  const { listboxId, activeOptionId, setActiveOptionId, registerOption } = useComboboxContext();
  const safeSuffix = React.useMemo(
    () => value.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'item',
    [value]
  );
  const optionId = providedId ?? `${listboxId}-opt-${safeSuffix}`;
  const isActive = activeOptionId === optionId;

  const onSelectRef = React.useRef(onSelect);
  onSelectRef.current = onSelect;

  React.useEffect(() => {
    if (disabled) return;
    return registerOption(optionId, () => onSelectRef.current());
  }, [disabled, optionId, registerOption]);

  return (
    <button
      ref={ref}
      type="button"
      id={optionId}
      role="option"
      tabIndex={-1}
      disabled={disabled}
      aria-selected={selected}
      aria-disabled={disabled || undefined}
      data-active={isActive ? 'true' : undefined}
      onMouseDown={(event) => {
        // Keep focus on the combobox input so blur does not dismiss the listbox before click fires.
        event.preventDefault();
        onMouseDown?.(event);
      }}
      onMouseEnter={(event) => {
        if (!disabled) {
          setActiveOptionId(optionId);
        }
        onMouseEnter?.(event);
      }}
      onClick={(event) => {
        if (disabled) return;
        onSelect();
        onClick?.(event);
      }}
      className={cn(
        'min-h-[44px] w-full cursor-pointer select-none px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset',
        isActive && 'bg-muted text-fg-primary',
        disabled && 'pointer-events-none opacity-50',
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export interface ComboboxStatusProps extends React.HTMLAttributes<HTMLDivElement> {
  ref?: React.Ref<HTMLDivElement>;
}

export function ComboboxStatus({
  className,
  children,
  ref,
  ...props
}: ComboboxStatusProps) {
  return (
    <div
      ref={ref}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={cn('px-3 py-2.5 text-xs text-fg-secondary', className)}
      {...props}
    >
      {children}
    </div>
  );
}
