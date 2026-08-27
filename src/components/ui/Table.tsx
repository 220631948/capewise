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
 *
 * AI AGENT NOTES:
 *   - Keep all named exports; pages compose these subcomponents
 * ============================================================
 */
import * as React from "react";
import { cn } from "@/lib/utils";

const Table = React.forwardRef<HTMLTableElement, React.ComponentPropsWithoutRef<"table">>(
  ({ className, ...props }, ref) => (
    <div className="relative w-full overflow-auto">
      <table ref={ref} className={cn("w-full caption-bottom text-sm", className)} {...props} />
    </div>
  )
);
Table.displayName = "Table";

const TableHeader = React.forwardRef<HTMLTableSectionElement, React.ComponentPropsWithoutRef<"thead">>(
  ({ className, ...props }, ref) => <thead ref={ref} className={cn("[&_tr]:border-b border-surface-200 dark:border-surface-700", className)} {...props} />
);
TableHeader.displayName = "TableHeader";

const TableBody = React.forwardRef<HTMLTableSectionElement, React.ComponentPropsWithoutRef<"tbody">>(
  ({ className, ...props }, ref) => <tbody ref={ref} className={cn("[&_tr:last-child]:border-0", className)} {...props} />
);
TableBody.displayName = "TableBody";

const TableFooter = React.forwardRef<HTMLTableSectionElement, React.ComponentPropsWithoutRef<"tfoot">>(
  ({ className, ...props }, ref) => (
    <tfoot ref={ref} className={cn("border-t border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800 font-medium text-surface-900 dark:text-surface-50", className)} {...props} />
  )
);
TableFooter.displayName = "TableFooter";

const TableRow = React.forwardRef<HTMLTableRowElement, React.ComponentPropsWithoutRef<"tr">>(
  ({ className, ...props }, ref) => (
    <tr ref={ref} className={cn("border-b border-surface-200 dark:border-surface-700 transition-colors hover:bg-surface-50 dark:hover:bg-surface-800/50 data-[state=selected]:bg-surface-100 dark:data-[state=selected]:bg-surface-800", className)} {...props} />
  )
);
TableRow.displayName = "TableRow";

const TableHead = React.forwardRef<HTMLTableCellElement, React.ComponentPropsWithoutRef<"th">>(
  ({ className, ...props }, ref) => (
    <th ref={ref} className={cn("h-12 px-4 text-left align-middle font-medium text-surface-500 dark:text-surface-400 [&:has([role=checkbox])]:pr-0", className)} {...props} />
  )
);
TableHead.displayName = "TableHead";

const TableCell = React.forwardRef<HTMLTableCellElement, React.ComponentPropsWithoutRef<"td">>(
  ({ className, ...props }, ref) => <td ref={ref} className={cn("p-4 align-middle [&:has([role=checkbox])]:pr-0", className)} {...props} />
);
TableCell.displayName = "TableCell";

const TableCaption = React.forwardRef<HTMLTableCaptionElement, React.ComponentPropsWithoutRef<"caption">>(
  ({ className, ...props }, ref) => <caption ref={ref} className={cn("mt-4 text-sm text-surface-500 dark:text-surface-400", className)} {...props} />
);
TableCaption.displayName = "TableCaption";

export { Table, TableHeader, TableBody, TableFooter, TableRow, TableHead, TableCell, TableCaption };
