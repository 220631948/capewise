/**
 * ============================================================
 * FILE: src/components/ui/Tabs.tsx
 * PURPOSE:
 *   Accessible tab primitives built on Radix UI's tabs, providing
 *   list, trigger, and content pieces with theme-aware styling.
 *
 * RESPONSIBILITIES:
 *   - Re-export Radix Tabs Root
 *   - Style TabsList, TabsTrigger, TabsContent
 *
 * ARCHITECTURE ROLE:
 *   Standard tabbed-navigation primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - Tabs, TabsList, TabsTrigger, TabsContent
 *
 * DEPENDENCIES:
 *   - @radix-ui/react-tabs
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Standard Radix tabs props + className
 *   Output:
 *     Themed tab list/trigger/content markup
 *
 * CHANGE NOTES:
 *   - Active trigger styled with elevated background/shadow
 *   - Trigger: min-h 44px + focus-visible:ring-2 focus-ring; List min-h 44px
 *   - 2026-09-07: Removed conflicting dark: overrides so surface tokens
 *     automatically flip for active/inactive tabs in dark mode.
 *   - 2026-12-21: Added visual variants (default, drawer, underline, segmented)
 *     to TabsList and TabsTrigger via cva so all tabbed UIs share @radix-ui/react-tabs.
 *   - 2026-12-22: Migrated drawer variant in TabsList/TabsTrigger to semantic tokens
 *     (bg-elevated/95, border-border-default, text-fg-secondary, text-fg-primary, bg-muted)
 *     to prevent dark-mode double-inversion.
 *
 * AI AGENT NOTES:
 *   - Keep all named exports; value/onValueChange controlled by consumers
 *   - Touch target 44px enforced; contrast AA via surface tokens
 * ============================================================
 */
import * as React from "react"
import * as TabsPrimitive from "@radix-ui/react-tabs"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

const Tabs = TabsPrimitive.Root

const tabsListVariants = cva(
  "min-h-[44px] min-w-0",
  {
    variants: {
      variant: {
        default:
          "inline-flex items-center justify-center rounded-xl bg-surface-100 p-1 text-surface-600 border border-surface-200/60",
        drawer:
          "flex px-2 py-1.5 gap-1.5 border-b border-border-default bg-elevated/95 backdrop-blur-md overflow-x-auto rounded-none",
        underline:
          "flex items-center gap-1 border-b border-surface-200 dark:border-surface-800 bg-transparent p-0 rounded-none overflow-x-auto",
        segmented:
          "flex items-center gap-1 p-1 bg-surface-100/80 dark:bg-surface-800/80 rounded-xl border border-surface-200/60 dark:border-surface-700/60 overflow-x-auto",
        pill:
          "flex flex-wrap items-center gap-2 bg-transparent p-0 rounded-none",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

const tabsTriggerVariants = cva(
  "inline-flex min-h-[44px] items-center justify-center whitespace-nowrap transition-colors cursor-pointer select-none disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-0",
  {
    variants: {
      variant: {
        default:
          "rounded-lg px-3 py-2 text-sm font-semibold text-surface-600 hover:text-surface-900 data-[state=active]:bg-surface-50 data-[state=active]:text-surface-900 data-[state=active]:shadow-sm",
        drawer:
          "group flex-1 min-w-0 px-1 py-1.5 shrink-0 text-xs font-semibold rounded-lg flex-col gap-0.5 border border-transparent text-fg-secondary hover:text-fg-primary hover:bg-muted data-[state=active]:bg-primary-500/15 data-[state=active]:text-primary-600 dark:data-[state=active]:text-primary-400 data-[state=active]:border-primary-500/30 data-[state=active]:shadow-2xs",
        underline:
          "shrink-0 gap-1.5 rounded-none border-b-2 border-transparent px-3 py-2 text-sm font-medium text-surface-500 hover:text-surface-800 dark:hover:text-surface-200 hover:border-surface-300 dark:hover:border-surface-600 data-[state=active]:border-primary-600 data-[state=active]:text-primary-600 dark:data-[state=active]:border-primary-400 dark:data-[state=active]:text-primary-400",
        segmented:
          "flex-1 shrink-0 gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold border border-transparent text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100 hover:bg-surface-200/50 dark:hover:bg-surface-700/50 data-[state=active]:bg-surface-50 dark:data-[state=active]:bg-surface-900 data-[state=active]:text-primary-600 dark:data-[state=active]:text-primary-400 data-[state=active]:shadow-sm data-[state=active]:border-surface-200/80 dark:data-[state=active]:border-surface-700",
        pill:
          "shrink-0 gap-2 rounded-xl border border-surface-50/10 bg-surface-900/60 px-4 py-2 text-xs font-semibold tracking-wide text-surface-300 hover:bg-surface-800 hover:text-surface-50 data-[state=active]:border-primary-500/60 data-[state=active]:bg-primary-600 data-[state=active]:text-surface-50 data-[state=active]:shadow-md data-[state=active]:shadow-primary-600/30 data-[state=active]:font-bold",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

export interface TabsListProps
  extends React.ComponentProps<typeof TabsPrimitive.List>,
    VariantProps<typeof tabsListVariants> {}

const TabsList = ({ className, variant, ref, ...props }: TabsListProps) => (
  <TabsPrimitive.List
    ref={ref}
    className={cn(tabsListVariants({ variant }), className)}
    {...props}
  />
)
TabsList.displayName = TabsPrimitive.List.displayName

export interface TabsTriggerProps
  extends React.ComponentProps<typeof TabsPrimitive.Trigger>,
    VariantProps<typeof tabsTriggerVariants> {}

const TabsTrigger = ({ className, variant, ref, ...props }: TabsTriggerProps) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(tabsTriggerVariants({ variant }), className)}
    {...props}
  />
)
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName

const TabsContent = ({
  className,
  ref,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn(
      "mt-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
      className
    )}
    {...props}
  />
)
TabsContent.displayName = TabsPrimitive.Content.displayName

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants, tabsTriggerVariants }
