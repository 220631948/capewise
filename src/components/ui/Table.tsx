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
 *
 * DATA FLOW:
 *   Input:
 *     Standard HTML table props + className per subcomponent
 *   Output:
 *     Themed table markup
 *
 * CHANGE NOTES:
 *   - Rows hover-highlight; borders use surface tokens
 *   - TableHead AA surface-600; Row focus-within + has(:focus-visible) ring; Cell focus ring
 *   - 2026-09-07: Cleaned up dark: overrides so table headers, borders, footers,
 *     and hover states automatically flip with high WCAG AA contrast.
 *   - 2026-12-26: Defaulted TableHead scope to "col" (matching SortableTableHead)
 *     and extended Table with accessible caption and optional wrapper configuration
 *     (wrapperClassName, disableWrapper) to satisfy WCAG 2.2 SC 1.3.1.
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

export interface TableProps extends React.ComponentProps<"table"> {
  /**
   * Accessible caption rendered inside a `<caption>` child.
   * Visually hidden (`sr-only`) by default unless `captionVisible` is true.
   */
  caption?: React.ReactNode;
  /**
   * When true, renders the `caption` prop visibly instead of `sr-only`.
   */
  captionVisible?: boolean;
  /**
   * Additional classes applied to the `<caption>` element rendered from `caption`.
   */
  captionClassName?: string;
  /**
   * Additional classes merged into the outer responsive scroll wrapper.
   */
  wrapperClassName?: string;
  /**
   * When true, omits the outer `<div className="relative w-full overflow-auto">` wrapper
   * so print layouts and sticky scroll modals keep their exact container structure.
   */
  disableWrapper?: boolean;
}

const Table = ({
  className,
  caption,
  captionVisible = false,
  captionClassName,
  wrapperClassName,
  disableWrapper = false,
  children,
  ref,
  ...props
}: TableProps) => {
  const tableElement = (
    // eslint-disable-next-line custom-rules/require-accessible-table -- Table primitive forwards caption/aria-label/aria-labelledby from callers (enforced on <Table> call sites)
    <table ref={ref} className={cn("w-full caption-bottom text-sm", className)} {...props}>
      {caption ? (
        <TableCaption className={cn(captionVisible ? undefined : "sr-only", captionClassName)}>
          {caption}
        </TableCaption>
      ) : null}
      {children}
    </table>
  );

  if (disableWrapper) {
    return tableElement;
  }

  return (
    <div className={cn("relative w-full overflow-auto", wrapperClassName)}>
      {tableElement}
    </div>
  );
};
Table.displayName = "Table";

const TableHeader = ({ className, ref, ...props }: React.ComponentProps<"thead">) => (
  <thead ref={ref} className={cn("[&_tr]:border-b border-border-default", className)} {...props} />
);
TableHeader.displayName = "TableHeader";

const TableBody = ({ className, ref, ...props }: React.ComponentProps<"tbody">) => (
  <tbody ref={ref} className={cn("[&_tr:last-child]:border-0", className)} {...props} />
);
TableBody.displayName = "TableBody";

const TableFooter = ({ className, ref, ...props }: React.ComponentProps<"tfoot">) => (
  <tfoot ref={ref} className={cn("border-t border-border-default bg-elevated font-medium text-fg-primary", className)} {...props} />
);
TableFooter.displayName = "TableFooter";

const TableRow = ({ className, ref, ...props }: React.ComponentProps<"tr">) => (
  <tr ref={ref} className={cn("border-b border-border-default transition-colors hover:bg-muted data-[state=selected]:bg-surface-100 focus-within:outline-none focus-within:ring-2 focus-within:ring-focus-ring focus-within:ring-inset has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-focus-ring", className)} {...props} />
);
TableRow.displayName = "TableRow";

const TableHead = ({ className, scope = "col", ref, ...props }: React.ComponentProps<"th">) => (
  <th ref={ref} scope={scope} className={cn("h-12 px-4 text-left align-middle font-medium text-fg-secondary [&:has([role=checkbox])]:pr-0", className)} {...props} />
);
TableHead.displayName = "TableHead";

export interface SortableTableHeadProps extends React.ComponentProps<"th"> {
  sortDirection?: "ascending" | "descending" | "none";
  onSort?: () => void;
  sortable?: boolean;
  buttonClassName?: string;
  sortLabel?: string;
  leadingSlot?: React.ReactNode;
  trailingSlot?: React.ReactNode;
}

const SortableTableHead = ({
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
  ref,
  ...props
}: SortableTableHeadProps) => (
    <th
      ref={ref}
      scope={scope}
      aria-sort={sortable ? sortDirection : undefined}
      className={cn(
        "h-12 px-4 text-left align-middle font-medium text-fg-secondary select-none [&:has([role=checkbox])]:pr-0",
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
                "min-h-6 inline-flex flex-1 items-center gap-1.5 text-left font-inherit uppercase tracking-inherit cursor-pointer rounded px-0.5 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset",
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
              "min-h-6 inline-flex w-full items-center gap-1.5 text-left font-inherit uppercase tracking-inherit cursor-pointer rounded px-0.5 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset",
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
  );
SortableTableHead.displayName = "SortableTableHead";

const TableCell = ({ className, ref, ...props }: React.ComponentProps<"td">) => (
  <td ref={ref} className={cn("p-4 align-middle [&:has([role=checkbox])]:pr-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset", className)} {...props} />
);
TableCell.displayName = "TableCell";

const TableCaption = ({ className, ref, ...props }: React.ComponentProps<"caption">) => (
  <caption ref={ref} className={cn("mt-4 text-sm text-fg-secondary", className)} {...props} />
);
TableCaption.displayName = "TableCaption";

export { Table, TableHeader, TableBody, TableFooter, TableRow, TableHead, SortableTableHead, TableCell, TableCaption };
