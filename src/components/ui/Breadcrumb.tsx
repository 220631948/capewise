/**
 * ============================================================
 * FILE: src/components/ui/Breadcrumb.tsx
 * PURPOSE:
 *   Breadcrumb navigation primitives for showing the current page
 *   location within the app hierarchy.
 *
 * RESPONSIBILITIES:
 *   - Compose semantic <nav>/<ol>/<li> breadcrumb structure
 *   - Provide link, current-page, separator, and ellipsis pieces
 *   - Support asChild rendering via Radix Slot
 *
 * ARCHITECTURE ROLE:
 *   Reusable UI kit primitives; used by app-level page headers.
 *
 * KEY ELEMENTS:
 *   - Breadcrumb, BreadcrumbList, BreadcrumbItem
 *   - BreadcrumbLink, BreadcrumbPage, BreadcrumbSeparator, BreadcrumbEllipsis
 *
 * DEPENDENCIES:
 *   - @radix-ui/react-slot
 *   - lucide-react (ChevronRight, MoreHorizontal)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     React nav/ol/li/a children and className props
 *   Output:
 *     Accessible breadcrumb markup with chevron separators
 *
 * CHANGE NOTES:
 *   - BreadcrumbPage is aria-current="page"; separators are aria-hidden
 *   - BreadcrumbLink: min-h 44px + focus-visible:ring-2 focus-ring (2026-09)
 *
 * AI AGENT NOTES:
 *   - All subcomponents must be exported together in the named export block
 *   - Ensure 44px touch target for links; focus ring uses --focus-ring
 * ============================================================
 */
import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { ChevronRight, MoreHorizontal } from 'lucide-react';
import { cn } from '@/lib/utils';

const Breadcrumb = React.forwardRef<
  HTMLElement,
  React.ComponentPropsWithoutRef<'nav'> & { separator?: React.ReactNode }
>(({ ...props }, ref) => <nav ref={ref} aria-label="breadcrumb" {...props} />);
Breadcrumb.displayName = 'Breadcrumb';

const BreadcrumbList = React.forwardRef<HTMLOListElement, React.ComponentPropsWithoutRef<'ol'>>(
  ({ className, ...props }, ref) => (
    <ol
      ref={ref}
      className={cn(
        'flex flex-wrap items-center gap-1.5 break-words text-sm text-surface-600 dark:text-surface-300 sm:gap-2.5',
        className
      )}
      {...props}
    />
  )
);
BreadcrumbList.displayName = 'BreadcrumbList';

const BreadcrumbItem = React.forwardRef<HTMLLIElement, React.ComponentPropsWithoutRef<'li'>>(
  ({ className, ...props }, ref) => (
    <li ref={ref} className={cn('inline-flex items-center gap-1.5', className)} {...props} />
  )
);
BreadcrumbItem.displayName = 'BreadcrumbItem';

const BreadcrumbLink = React.forwardRef<
  HTMLAnchorElement,
  React.ComponentPropsWithoutRef<'a'> & { asChild?: boolean }
>(({ asChild, className, ...props }, ref) => {
  const Comp = asChild ? Slot : 'a';
  return (
    <Comp
      ref={ref}
      className={cn(
        'inline-flex min-h-[44px] items-center transition-colors hover:text-surface-900 dark:hover:text-surface-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:rounded-sm',
        className
      )}
      {...props}
    />
  );
});
BreadcrumbLink.displayName = 'BreadcrumbLink';

const BreadcrumbPage = React.forwardRef<HTMLSpanElement, React.ComponentPropsWithoutRef<'span'>>(
  ({ className, ...props }, ref) => (
    <span
      ref={ref}
      role="link"
      aria-disabled="true"
      aria-current="page"
      className={cn('font-medium text-surface-900 dark:text-surface-50', className)}
      {...props}
    />
  )
);
BreadcrumbPage.displayName = 'BreadcrumbPage';

const BreadcrumbSeparator = ({ children, className, ...props }: React.ComponentProps<'li'>) => (
  <li
    role="presentation"
    aria-hidden="true"
    className={cn('[&>svg]:h-3.5 [&>svg]:w-3.5', className)}
    {...props}
  >
    {children ?? <ChevronRight />}
  </li>
);
BreadcrumbSeparator.displayName = 'BreadcrumbSeparator';

const BreadcrumbEllipsis = ({ className, ...props }: React.ComponentProps<'span'>) => (
  <span
    role="presentation"
    aria-hidden="true"
    className={cn('flex h-9 w-9 items-center justify-center', className)}
    {...props}
  >
    <MoreHorizontal className="h-4 w-4" />
    <span className="sr-only">More</span>
  </span>
);
BreadcrumbEllipsis.displayName = 'BreadcrumbEllipsis';

export {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbPage,
  BreadcrumbSeparator,
  BreadcrumbEllipsis,
};
