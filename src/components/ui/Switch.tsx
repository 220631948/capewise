/**
 * ============================================================
 * FILE: src/components/ui/Switch.tsx
 * PURPOSE:
 *   Accessible toggle switch primitive with a sliding thumb and
 *   theme-aware states, supporting controlled and uncontrolled usage.
 *
 * RESPONSIBILITIES:
 *   - Render a styled ARIA role="switch" button + sliding thumb
 *   - Apply checked/unchecked (data-state) and focus-ring styling
 *   - Avoid eager @radix-ui/utils canUseDOM evaluation at module load time
 *
 * ARCHITECTURE ROLE:
 *   Standard boolean-toggle primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - Switch component (accessible role="switch" button primitive)
 *   - SwitchProps interface
 *
 * DEPENDENCIES:
 *   - react
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Standard switch props (checked, defaultChecked, onCheckedChange, etc.) + className
 *   Output:
 *     Themed toggle switch
 *
 * CHANGE NOTES:
 *   - Checked state uses primary-600 token
 *   - Focus ring统一 to focus-ring token; with:ring-offset handling for AA (2026-09)
 *   - 2026-10-13 (S3): `ring-offset-white` + `dark:...ring-offset-surface-900` replaced by
 *     the surface-50 token. Under .dark the old pair painted a near-white halo (#f8f6f0)
 *     around the focused switch. Root stays h-6 w-11: 24x44 meets WCAG 2.5.8, and the
 *     44x44 (2.5.5 AAA) target is provided by the paired Label wrapper.
 *   - 2027-01-01: Replaced @radix-ui/react-switch backing with a native accessible
 *     role="switch" button preserving full controlled/uncontrolled API and data-state
 *     attributes so static SSR/Node imports do not freeze @radix-ui/utils canUseDOM=false
 *     before lazy Radix dialogs mount.
 *
 * AI AGENT NOTES:
 *   - Pair with Label for accessible forms; ensure label provides 44px hit area
 *   - Focus ring uses --focus-ring for light/dark intentional contrast
 * ============================================================
 */
import * as React from "react";
import { cn } from "@/lib/utils";

export interface SwitchProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  checked?: boolean;
  defaultChecked?: boolean;
  required?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  ref?: React.Ref<HTMLButtonElement>;
}

const Switch = ({
  className,
  checked,
  defaultChecked = false,
  disabled,
  required,
  onCheckedChange,
  onClick,
  ref,
  value = "on",
  ...props
}: SwitchProps) => {
  const [uncontrolledChecked, setUncontrolledChecked] = React.useState(defaultChecked);
  const isControlled = checked !== undefined;
  const isChecked = isControlled ? checked : uncontrolledChecked;
  const state = isChecked ? "checked" : "unchecked";

  const handleClick: React.MouseEventHandler<HTMLButtonElement> = (event) => {
    onClick?.(event);
    if (event.defaultPrevented || disabled) {
      return;
    }
    const nextChecked = !isChecked;
    if (!isControlled) {
      setUncontrolledChecked(nextChecked);
    }
    onCheckedChange?.(nextChecked);
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isChecked}
      aria-required={required}
      data-state={state}
      data-disabled={disabled ? "" : undefined}
      disabled={disabled}
      value={value}
      className={cn(
        "peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary-600 data-[state=unchecked]:bg-surface-300 dark:data-[state=unchecked]:bg-surface-600",
        className
      )}
      onClick={handleClick}
      ref={ref}
      {...props}
    >
      <span
        data-state={state}
        data-disabled={disabled ? "" : undefined}
        className={cn(
          "pointer-events-none block h-5 w-5 rounded-full bg-surface-50 shadow-lg ring-0 transition-transform data-[state=checked]:translate-x-5 data-[state=unchecked]:translate-x-0"
        )}
      />
    </button>
  );
};
Switch.displayName = "Switch";

export { Switch };
