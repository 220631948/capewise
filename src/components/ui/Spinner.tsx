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
