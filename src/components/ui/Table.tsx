/**
 * ============================================================
 * FILE: src/components/ui/Table.tsx
 * PURPOSE:
 *   Semantic table primitives (wrapper, header, body, footer, row,
 *   head, cell, caption) with consistent border and hover styling.
 *
 * RESPONSIBILITIES:
 *   - Render a responsive overflow wrapper around the table
 *   - Provide thead/tbody/tfoot/tr/th/td/caption subcomponents
 *
 * ARCHITECTURE ROLE:
 *   Standard data-table primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - Table, TableHeader, TableBody, TableFooter
 *   - TableRow, TableHead, TableCell, TableCaption
 *
 * DEPENDENCIES:
 *   - cn from @/lib/utils
 *   - ScrollableRegion from ./ScrollableRegion
 *
 * DATA FLOW:
 *   Input:
 *     Standard HTML table props + optional containerLabel/containerLabelledBy/containerClassName
 *   Output:
 *     Themed keyboard-scrollable table markup
 *
 * CHANGE NOTES:
 *   - Rows hover-highlight; borders use surface tokens
 *   - TableHead AA surface-600; Row focus-within + has(:focus-visible) ring; Cell focus ring
 *   - 2026-09-07: Cleaned up dark: overrides so table headers, borders, footers,
 *     and hover states automatically flip with high WCAG AA contrast.
 *   - 2026-12-24: Upgraded Table wrapper to ScrollableRegion for WCAG 2.2 SC 2.1.1
 *     keyboard scrolling with optional containerLabel / containerLabelledBy props.
 *   - PERF TRACK 2026-09 (note only, no rewrite): no windowing/virtualization
 *     in these primitives. CadastreDataTableModal (owns its own memo +
 *     250ms debounce) is the windowing candidate: adopt a row-windowed
 *     renderer there when parcel sets exceed ~500 rows; keep these
 *     primitives API-stable so all consumers are unaffected.
 *
 * AI AGENT NOTES:
 *   - Keep all named exports; pages compose these subcomponents
 *   - Focus ring uses --focus-ring; ensure row height >=44 via cells
 *   - Async result counts/latency must be announced by the consuming modal
 *     via role="status" + aria-live="polite" (primitives stay neutral).
 * ============================================================
 */
import * as React from "react";
import { cn } from "@/lib/utils";
import { ScrollableRegion } from "./ScrollableRegion";

export interface TableProps extends React.ComponentPropsWithoutRef<"table"> {
  /** Accessible name for the scrollable table region; falls back to table aria-label or "Scrollable data table". */
  containerLabel?: string;
  /** Optional ID reference labelling the scrollable table region. */
  containerLabelledBy?: string;
  /** Optional additional classes for the outer ScrollableRegion wrapper. */
  containerClassName?: string;
}

const Table = React.forwardRef<HTMLTableElement, TableProps>(
  ({ className, containerLabel, containerLabelledBy, containerClassName, ...props }, ref) => {
    const regionLabelProps = containerLabelledBy
      ? { "aria-labelledby": containerLabelledBy, ...(containerLabel ? { "aria-label": containerLabel } : {}) }
      : { "aria-label": containerLabel ?? props["aria-label"] ?? "Scrollable data table" };

    return (
      <ScrollableRegion
        className={cn("relative w-full overflow-auto", containerClassName)}
        {...regionLabelProps}
      >
        <table ref={ref} className={cn("w-full caption-bottom text-sm", className)} {...props} />
      </ScrollableRegion>
    );
  }
);
Table.displayName = "Table";

const TableHeader = React.forwardRef<HTMLTableSectionElement, React.ComponentPropsWithoutRef<"thead">>(
  ({ className, ...props }, ref) => <thead ref={ref} className={cn("[&_tr]:border-b border-surface-200", className)} {...props} />
);
TableHeader.displayName = "TableHeader";

const TableBody = React.forwardRef<HTMLTableSectionElement, React.ComponentPropsWithoutRef<"tbody">>(
  ({ className, ...props }, ref) => <tbody ref={ref} className={cn("[&_tr:last-child]:border-0", className)} {...props} />
);
TableBody.displayName = "TableBody";

const TableFooter = React.forwardRef<HTMLTableSectionElement, React.ComponentPropsWithoutRef<"tfoot">>(
  ({ className, ...props }, ref) => (
    <tfoot ref={ref} className={cn("border-t border-surface-200 bg-surface-50 font-medium text-surface-900", className)} {...props} />
  )
);
TableFooter.displayName = "TableFooter";

const TableRow = React.forwardRef<HTMLTableRowElement, React.ComponentPropsWithoutRef<"tr">>(
  ({ className, ...props }, ref) => (
    <tr ref={ref} className={cn("border-b border-surface-200 transition-colors hover:bg-surface-100 data-[state=selected]:bg-surface-100 focus-within:outline-none focus-within:ring-2 focus-within:ring-focus-ring focus-within:ring-inset has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-focus-ring", className)} {...props} />
  )
);
TableRow.displayName = "TableRow";

const TableHead = React.forwardRef<HTMLTableCellElement, React.ComponentPropsWithoutRef<"th">>(
  ({ className, ...props }, ref) => (
    <th ref={ref} className={cn("h-12 px-4 text-left align-middle font-medium text-surface-600 [&:has([role=checkbox])]:pr-0", className)} {...props} />
  )
);
TableHead.displayName = "TableHead";

export interface SortableTableHeadProps extends React.ComponentPropsWithoutRef<"th"> {
  sortDirection?: "ascending" | "descending" | "none";
  onSort?: () => void;
  sortable?: boolean;
  buttonClassName?: string;
  sortLabel?: string;
  leadingSlot?: React.ReactNode;
  trailingSlot?: React.ReactNode;
}

const SortableTableHead = React.forwardRef<HTMLTableCellElement, SortableTableHeadProps>(
  (
    {
      className,
      buttonClassName,
      children,
      sortDirection = "none",
      onSort,
      sortable = true,
      sortLabel,
      leadingSlot,
      trailingSlot,
      scope = "col",
      ...props
    },
    ref
  ) => (
    <th
      ref={ref}
      scope={scope}
      aria-sort={sortable ? sortDirection : undefined}
      className={cn(
        "h-12 px-4 text-left align-middle font-medium text-surface-600 select-none [&:has([role=checkbox])]:pr-0",
        className
      )}
      {...props}
    >
      {sortable && onSort ? (
        leadingSlot || trailingSlot ? (
          <div className="flex items-center gap-1">
            {leadingSlot}
            <button
              type="button"
              onClick={onSort}
              aria-label={sortLabel}
              className={cn(
                "inline-flex flex-1 items-center gap-1.5 text-left font-inherit uppercase tracking-inherit cursor-pointer rounded px-0.5 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset",
                buttonClassName
              )}
            >
              {children}
            </button>
            {trailingSlot}
          </div>
        ) : (
          <button
            type="button"
            onClick={onSort}
            aria-label={sortLabel}
            className={cn(
              "inline-flex w-full items-center gap-1.5 text-left font-inherit uppercase tracking-inherit cursor-pointer rounded px-0.5 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset",
              buttonClassName
            )}
          >
            {children}
          </button>
        )
      ) : leadingSlot || trailingSlot ? (
        <div className="flex items-center gap-1">
          {leadingSlot}
          <span className="flex items-center gap-1 flex-1">{children}</span>
          {trailingSlot}
        </div>
      ) : (
        children
      )}
    </th>
  )
);
SortableTableHead.displayName = "SortableTableHead";

const TableCell = React.forwardRef<HTMLTableCellElement, React.ComponentPropsWithoutRef<"td">>(
  ({ className, ...props }, ref) => <td ref={ref} className={cn("p-4 align-middle [&:has([role=checkbox])]:pr-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset", className)} {...props} />
);
TableCell.displayName = "TableCell";

const TableCaption = React.forwardRef<HTMLTableCaptionElement, React.ComponentPropsWithoutRef<"caption">>(
  ({ className, ...props }, ref) => <caption ref={ref} className={cn("mt-4 text-sm text-surface-600", className)} {...props} />
);
TableCaption.displayName = "TableCaption";

export { Table, TableHeader, TableBody, TableFooter, TableRow, TableHead, SortableTableHead, TableCell, TableCaption };
