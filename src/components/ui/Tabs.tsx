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
 *
 * AI AGENT NOTES:
 *   - Keep all named exports; value/onValueChange controlled by consumers
 * ============================================================
 */
import * as React from "react"
import * as TabsPrimitive from "@radix-ui/react-tabs"
import { cn } from "@/lib/utils"

const Tabs = TabsPrimitive.Root

const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.List
    ref={ref}
    className={cn(
      "inline-flex min-h-[44px] items-center justify-center rounded-xl bg-surface-100 dark:bg-surface-800/80 p-1 text-surface-500 dark:text-surface-400 border border-surface-200/60 dark:border-surface-700/40",
      className
    )}
    {...props}
  />
))
TabsList.displayName = TabsPrimitive.List.displayName

const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      "inline-flex items-center justify-center whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-surface-50 dark:data-[state=active]:bg-surface-900 data-[state=active]:text-surface-900 dark:data-[state=active]:text-surface-50 data-[state=active]:shadow-sm text-surface-600 dark:text-surface-300",
      className
    )}
    {...props}
  />
))
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn(
      "mt-2",
      className
    )}
    {...props}
  />
))
TabsContent.displayName = TabsPrimitive.Content.displayName

export { Tabs, TabsList, TabsTrigger, TabsContent }
