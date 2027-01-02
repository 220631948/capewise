/**
 * ============================================================
 * FILE: src/components/ui/Switch.tsx
 * PURPOSE:
 *   Accessible toggle switch primitive implementing WAI-ARIA role="switch"
 *   with a sliding thumb and theme-aware states.
 *
 * RESPONSIBILITIES:
 *   - Render a styled button[role="switch"] root + sliding thumb
 *   - Support controlled and uncontrolled checked state with onCheckedChange
 *   - Apply checked/unchecked and focus-ring styling
 *
 * ARCHITECTURE ROLE:
 *   Standard boolean-toggle primitive of the UI kit.
 *
 * KEY ELEMENTS:
 *   - SwitchProps
 *   - Switch component
 *
 * DEPENDENCIES:
 *   - react
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Standard button props + checked, defaultChecked, onCheckedChange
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
 *   - 2027-01-02: Implemented directly with a native WAI-ARIA button[role="switch"]
 *     so SSR-first imports of pages containing Switch do not eagerly evaluate
 *     @radix-ui/utils canUseDOM before DOM globals are initialized.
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
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  ...props
}: SwitchProps) => {
  const [uncontrolledChecked, setUncontrolledChecked] = React.useState(defaultChecked);
  const isControlled = checked !== undefined;
  const isChecked = isControlled ? checked : uncontrolledChecked;
  const state = isChecked ? "checked" : "unchecked";

  const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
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
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      data-state={state}
      data-disabled={disabled ? "" : undefined}
      disabled={disabled}
      value={value}
      className={cn(
        "peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary-600 data-[state=unchecked]:bg-surface-300 dark:data-[state=unchecked]:bg-surface-600",
        className
      )}
      onClick={handleClick}
      {...props}
      ref={ref}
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
