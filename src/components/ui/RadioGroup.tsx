/**
 * ============================================================
 * FILE: src/components/ui/RadioGroup.tsx
 * PURPOSE:
 *   Zero-dependency accessible radio group primitive built on native
 *   HTML `<input type="radio" className="sr-only">` wrapped inside a
 *   `relative` `<label>`. Inherits native browser arrow-key cycling,
 *   single Tab stop, screen reader semantics, and form submission.
 *
 * RESPONSIBILITIES:
 *   - Generate a unique HTML `name` per group via React `useId()`
 *   - Share `name`, `value`, `disabled`, and `onChange` via React context
 *   - Render each option as a `relative` `<label>` with visible
 *     `focus-within:ring-2 focus-within:ring-focus-ring` focus indicator
 *     wrapping a visually hidden native radio input to prevent scroll jumps
 *
 * ARCHITECTURE ROLE:
 *   Shared form-control primitive in `src/components/ui/` replacing
 *   hand-rolled `role="radio"` button widgets across the application.
 *
 * KEY ELEMENTS:
 *   - RadioGroup — context provider and `role="radiogroup"` container
 *   - RadioGroupOption — `relative` `<label>` + `sr-only` `<input type="radio">`
 *   - RadioGroupProps, RadioGroupOptionProps — typed generic prop interfaces
 *
 * DEPENDENCIES:
 *   - react (createContext, useContext, useId, useMemo)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Controlled `value`, `onChange`, optional `name`, `disabled`, and children
 *   Output:
 *     Native `<input type="radio">` DOM controls synchronized with `value`
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created zero-dependency native radio wrapper satisfying
 *     WCAG 2.2 SC 2.1.1 (Keyboard) and SC 4.1.2 (Name, Role, Value).
 *
 * AI AGENT NOTES:
 *   - Never use `React.forwardRef` (deprecated in React 19); accept `ref` as a prop.
 *   - Always keep `relative` on `<label>` so the `sr-only` input does not
 *     trigger viewport scroll jumps when focused.
 *   - Use semantic `focus-ring` token only; never raw hex or bare `outline-none`.
 * ============================================================
 */

import * as React from 'react';
import { cn } from '@/lib/utils';

interface RadioGroupContextValue {
  name: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}

const RadioGroupContext = React.createContext<RadioGroupContextValue | null>(null);

export interface RadioGroupProps<T extends string = string>
  extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onChange'> {
  value: T;
  onChange: (value: NoInfer<T>) => void;
  name?: string;
  disabled?: boolean;
  ref?: React.Ref<HTMLDivElement>;
}

export function RadioGroup<T extends string = string>({
  value,
  onChange,
  name,
  disabled = false,
  className,
  children,
  ref,
  ...props
}: RadioGroupProps<T>): React.ReactElement {
  const generatedName = React.useId();
  const groupName = name ?? `radio-group-${generatedName}`;

  const contextValue = React.useMemo<RadioGroupContextValue>(
    () => ({
      name: groupName,
      value,
      disabled,
      onChange: (nextValue: string) => onChange(nextValue as T),
    }),
    [groupName, value, disabled, onChange]
  );

  return (
    <RadioGroupContext.Provider value={contextValue}>
      <div ref={ref} role="radiogroup" className={className} {...props}>
        {children}
      </div>
    </RadioGroupContext.Provider>
  );
}

export interface RadioGroupOptionProps<T extends string = string>
  extends Omit<React.LabelHTMLAttributes<HTMLLabelElement>, 'children'> {
  value: T;
  disabled?: boolean;
  'aria-label'?: string;
  'aria-describedby'?: string;
  inputRef?: React.Ref<HTMLInputElement>;
  ref?: React.Ref<HTMLLabelElement>;
  children?: React.ReactNode;
}

export function RadioGroupOption<T extends string = string>({
  value,
  disabled = false,
  className,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  inputRef,
  ref,
  children,
  ...labelProps
}: RadioGroupOptionProps<T>): React.ReactElement {
  const ctx = React.useContext(RadioGroupContext);
  if (!ctx) {
    throw new Error('RadioGroupOption must be rendered inside a RadioGroup.');
  }

  const checked = ctx.value === value;
  const isDisabled = ctx.disabled || disabled;

  return (
    <label
      ref={ref}
      data-state={checked ? 'checked' : 'unchecked'}
      data-disabled={isDisabled ? '' : undefined}
      className={cn(
        'relative focus-within:ring-2 focus-within:ring-focus-ring',
        isDisabled ? 'cursor-not-allowed' : 'cursor-pointer',
        className
      )}
      {...labelProps}
    >
      <input
        ref={inputRef}
        type="radio"
        name={ctx.name}
        value={value}
        checked={checked}
        disabled={isDisabled}
        onChange={() => {
          if (!isDisabled) {
            ctx.onChange(value);
          }
        }}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        className="sr-only"
      />
      {children}
    </label>
  );
}
