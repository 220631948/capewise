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
 *   - React (forwardRef only)
 *
 * DATA FLOW:
 *   Input:
 *     React HTML attributes + className per subcomponent
 *   Output:
 *     Themed div/h3/p sections
 *
 * CHANGE NOTES:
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

const Card = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className = "", ...props }, ref) => (
    <div
      ref={ref}
      className={`rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-50 shadow-sm transition-colors focus-within:ring-2 focus-within:ring-focus-ring focus-within:ring-offset-0 ${className}`}
      {...props}
    />
  )
);
Card.displayName = "Card";

const CardHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className = "", ...props }, ref) => (
    <div
      ref={ref}
      className={`flex flex-col space-y-1.5 p-5 sm:p-6 ${className}`}
      {...props}
    />
  )
);
CardHeader.displayName = "CardHeader";

const CardTitle = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLHeadingElement>>(
  ({ className = "", ...props }, ref) => (
    <h2
      ref={ref}
      className={`font-semibold leading-none tracking-tight text-surface-900 dark:text-surface-50 ${className}`}
      {...props}
    />
  )
);
CardTitle.displayName = "CardTitle";

const CardDescription = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(
  ({ className = "", ...props }, ref) => (
    <p
      ref={ref}
      className={`text-sm text-surface-600 dark:text-surface-300 ${className}`}
      {...props}
    />
  )
);
CardDescription.displayName = "CardDescription";

const CardContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className = "", ...props }, ref) => (
    <div ref={ref} className={`p-5 pt-0 sm:p-6 sm:pt-0 ${className}`} {...props} />
  )
);
CardContent.displayName = "CardContent";

const CardFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className = "", ...props }, ref) => (
    <div
      ref={ref}
      className={`flex items-center p-5 pt-0 sm:p-6 sm:pt-0 ${className}`}
      {...props}
    />
  )
);
CardFooter.displayName = "CardFooter";

export { Card, CardHeader, CardFooter, CardTitle, CardDescription, CardContent };
