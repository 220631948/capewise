/**
 * ============================================================
 * FILE: src/components/ui/Spinner.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/components/ui/Spinner.tsx
 * PURPOSE:
 *   Loading spinner indicator built on the lucide Loader2 icon with
 *   configurable size.
 *
 * RESPONSIBILITIES:
 *   - Render an animated spinner with sm/default/lg sizes
 *
 * ARCHITECTURE ROLE:
 *   Standard loading indicator primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - Spinner component
 *   - SpinnerProps interface (className, size)
 *
 * DEPENDENCIES:
 *   - lucide-react (Loader2)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     size + className
 *   Output:
 *     Themed spinning icon
 *
 * CHANGE NOTES:
 *   - Uses primary-600 token for spinner color
 *
 * AI AGENT NOTES:
 *   - Add aria-label/title when used standalone for a11y
 * ============================================================
 */
import { cn } from "@/lib/utils";
import { Loader2 } from "lucide-react";

interface SpinnerProps {
  className?: string;
  size?: "sm" | "default" | "lg";
}

const sizeMap = {
  sm: "h-4 w-4",
  default: "h-6 w-6",
  lg: "h-8 w-8",
};

export function Spinner({ className, size = "default" }: SpinnerProps) {
  return <Loader2 className={cn("animate-spin text-primary-600", sizeMap[size], className)} />;
}
