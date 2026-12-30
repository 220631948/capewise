/**
 * ============================================================
 * FILE: src/components/ui/Card.tsx
 * PURPOSE:
 *   Card container primitives (container, header, title, description,
 *   content, footer) for grouping related UI content.
 *
 * RESPONSIBILITIES:
 *   - Provide surface-styled container with border and shadow
 *   - Compose header/title/description/content/footer sections
 *
 * ARCHITECTURE ROLE:
 *   Reusable UI kit primitives; used across pages for panels and lists.
 *
 * KEY ELEMENTS:
 *   - Card, CardHeader, CardFooter
 *   - CardTitle, CardDescription, CardContent
 *
 * DEPENDENCIES:
 *   - React
 *
 * DATA FLOW:
 *   Input:
 *     React HTML attributes + className per subcomponent
 *   Output:
 *     Themed div/h3/p sections
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added `font-display` by default on `CardTitle` via `cn` so card
 *     headings render in Space Grotesk while remaining overridable via `className`.
 *   - Uses surface-* tokens so it flips correctly in dark mode
 *   - CardDescription AA surface-600; focus-within ring for composite cards
 *   - 2026-09-07: Removed conflicting dark: overrides (dark:bg-surface-900,
 *     dark:text-surface-50) so surface-* flips cleanly as designed in index.css.
 *
 * AI AGENT NOTES:
 *   - All parts must be exported together in the named export block
 *   - Focus ring uses --focus-ring for composite interactive cards
 * ============================================================
 */
import * as React from "react";
import { cn } from "@/lib/utils";

const Card = ({ className = "", ref, ...props }: React.ComponentProps<"div">) => (
  <div
    ref={ref}
    className={`rounded-xl border border-border-default bg-elevated text-fg-primary shadow-sm transition-colors focus-within:ring-2 focus-within:ring-focus-ring focus-within:ring-offset-0 ${className}`}
    {...props}
  />
);
Card.displayName = "Card";

const CardHeader = ({ className = "", ref, ...props }: React.ComponentProps<"div">) => (
  <div
    ref={ref}
    className={`flex flex-col space-y-1.5 p-5 sm:p-6 ${className}`}
    {...props}
  />
);
CardHeader.displayName = "CardHeader";

const CardTitle = ({ className = "", ref, ...props }: React.ComponentProps<"h2">) => (
  <h2
    ref={ref}
    className={cn("font-display font-semibold leading-none tracking-tight text-fg-primary", className)}
    {...props}
  />
);
CardTitle.displayName = "CardTitle";

const CardDescription = ({ className = "", ref, ...props }: React.ComponentProps<"p">) => (
  <p
    ref={ref}
    className={`text-sm text-fg-secondary ${className}`}
    {...props}
  />
);
CardDescription.displayName = "CardDescription";

const CardContent = ({ className = "", ref, ...props }: React.ComponentProps<"div">) => (
  <div ref={ref} className={`p-5 pt-0 sm:p-6 sm:pt-0 ${className}`} {...props} />
);
CardContent.displayName = "CardContent";

const CardFooter = ({ className = "", ref, ...props }: React.ComponentProps<"div">) => (
  <div
    ref={ref}
    className={`flex items-center p-5 pt-0 sm:p-6 sm:pt-0 ${className}`}
    {...props}
  />
);
CardFooter.displayName = "CardFooter";

export { Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent };
