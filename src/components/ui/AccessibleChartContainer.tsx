/**
 * ============================================================
 * FILE: src/components/ui/AccessibleChartContainer.tsx
 * PURPOSE:
 *   Accessible wrapper for Recharts data visualizations. Exposes a
 *   programmatic image role and descriptive aria-label on the visual
 *   chart canvas while rendering an optional visually hidden semantic
 *   data table as a sibling so VoiceOver and NVDA preserve table
 *   navigation semantics.
 *
 * RESPONSIBILITIES:
 *   - Wrap the visual chart canvas in a role="img" container with a
 *     descriptive aria-label (WCAG 2.2 SC 1.1.1, ARIA6, G94).
 *   - Hide the visual chart SVG subtree from assistive technology via
 *     aria-hidden="true" when a structured summary table is supplied.
 *   - Render an sr-only semantic <table> with <caption>, <th scope="col">,
 *     and <th scope="row"> as a sibling to the role="img" container (G92).
 *   - Preserve parent dimensions (w-full h-full) so Recharts
 *     ResponsiveContainer sizing and tooltips remain unchanged.
 *
 * ARCHITECTURE ROLE:
 *   Shared UI-kit primitive under src/components/ui/ consumed by
 *   Recharts chart components across admin, analytics, forecast,
 *   history, and map views.
 *
 * KEY ELEMENTS:
 *   - AccessibleChartTableData interface
 *   - AccessibleChartContainerProps interface
 *   - AccessibleChartContainer functional component
 *
 * DEPENDENCIES:
 *   - react
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:  label, optional summary, optional tableData, children, className, style
 *   Output: Accessible chart wrapper + optional sr-only summary table
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to resolve WCAG 2.2 SC 1.1.1 unlabeled chart findings.
 *
 * AI AGENT NOTES:
 *   - Never nest the sr-only <table> inside the role="img" element; VoiceOver
 *     and NVDA suppress child table semantics inside role="img".
 *   - Keep w-full h-full on inner wrappers so Recharts ResponsiveContainer
 *     inherits explicit parent height.
 * ============================================================
 */
import * as React from "react";
import { cn } from "@/lib/utils";

export interface AccessibleChartTableData {
  /** Optional table caption; defaults to the chart `label`. */
  caption?: string;
  /** Column headers rendered as <th scope="col">. */
  headers: string[];
  /** Data rows; the first cell of each row renders as <th scope="row">. */
  rows: Array<Array<string | number>>;
}

export interface AccessibleChartContainerProps {
  /** Accessible name describing the chart (e.g. "Property valuation trend chart"). */
  label: string;
  /** Optional concise summary appended to the aria-label (e.g. range or key takeaway). */
  summary?: string;
  /** Optional structured data rendered as a sibling sr-only semantic table. */
  tableData?: AccessibleChartTableData;
  /** Visual chart content (typically a Recharts ResponsiveContainer). */
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

export const AccessibleChartContainer: React.FC<AccessibleChartContainerProps> = ({
  label,
  summary,
  tableData,
  children,
  className,
  style,
}) => {
  const accessibleLabel = summary ? `${label}. ${summary}` : label;
  const hasTable = Boolean(tableData && tableData.headers.length > 0 && tableData.rows.length > 0);

  return (
    <div className={cn("relative w-full h-full", className)} style={style}>
      <div
        role="img"
        aria-label={accessibleLabel}
        className="w-full h-full"
      >
        <div
          aria-hidden={hasTable ? "true" : undefined}
          className="w-full h-full"
        >
          {children}
        </div>
      </div>

      {hasTable && tableData && (
        <table className="sr-only">
          <caption>{tableData.caption ?? label}</caption>
          <thead>
            <tr>
              {tableData.headers.map((header, idx) => (
                <th key={idx} scope="col">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tableData.rows.map((row, rowIdx) => (
              <tr key={rowIdx}>
                {row.map((cell, cellIdx) =>
                  cellIdx === 0 ? (
                    <th key={cellIdx} scope="row">
                      {cell}
                    </th>
                  ) : (
                    <td key={cellIdx}>{cell}</td>
                  )
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
};
