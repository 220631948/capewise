import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { Loader2 } from "lucide-react";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "outline" | "default" | "destructive" | "link";
  size?: "default" | "sm" | "lg" | "icon";
  asChild?: boolean;
  loading?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className = "", variant = "primary", size = "default", asChild = false, loading = false, children, disabled, ...props }, ref) => {
    const baseStyles = "inline-flex items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:pointer-events-none disabled:opacity-50 active:scale-[0.98]";
    
    const variants = {
      primary: "bg-primary-600 text-white hover:bg-primary-500 shadow-md transition-colors",
      secondary: "bg-surface-100 dark:bg-surface-800 text-surface-800 dark:text-surface-100 hover:bg-surface-200 dark:hover:bg-surface-700 border border-surface-200 dark:border-surface-700/50 transition-colors",
      ghost: "text-surface-600 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-white transition-colors",
      outline: "border border-surface-200 dark:border-surface-700 bg-transparent hover:bg-surface-100 dark:hover:bg-surface-800 text-surface-700 dark:text-surface-200 hover:text-surface-900 dark:hover:text-white transition-colors",
      default: "bg-primary-600 text-white hover:bg-primary-500 shadow-md transition-colors",
      destructive: "bg-red-600 dark:bg-red-700 text-white hover:bg-red-500 dark:hover:bg-red-600 shadow-sm transition-colors",
      link: "text-primary-600 dark:text-primary-400 underline-offset-4 hover:underline transition-colors",
    };
    
    const sizes = {
      default: "min-h-[44px] px-4 py-2",
      sm: "h-9 rounded-md px-3",     // Used in tight UI areas (desktop), can override when needed
      lg: "min-h-[48px] rounded-2xl px-8",
      icon: "min-h-[44px] min-w-[44px]",
    };

    const Comp = asChild ? Slot : "button";

    return (
      <Comp
        className={`${baseStyles} ${variants[variant]} ${sizes[size]} ${loading ? "opacity-70 cursor-wait pointer-events-none" : ""} ${className}`}
        ref={ref}
        disabled={disabled || loading}
        {...props}
      >
        {asChild ? children : (
          <>
            {loading && <Loader2 className="h-4 w-4 animate-spin shrink-0" />}
            {children}
          </>
        )}
      </Comp>
    );
  }
);
Button.displayName = "Button";

export { Button };
