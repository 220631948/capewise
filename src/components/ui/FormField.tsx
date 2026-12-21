/**
 * ============================================================
 * FILE: src/components/ui/FormField.tsx
 * PURPOSE:
 *   Shared accessible form field wrapper that automatically wires
 *   Label htmlFor, control id, helper text, and validation errors
 *   (aria-invalid, aria-describedby, aria-required, role="alert").
 *
 * RESPONSIBILITIES:
 *   - Generate stable unique IDs with React 19 useId() (or honour explicit id)
 *   - Render Label bound to the control ID, supporting compact/sr-only modes
 *   - Propagate id, aria-invalid, aria-describedby, and aria-required via
 *     FormFieldContext (for Input, Textarea, SelectTrigger, FormFieldControl)
 *     and Radix Slot (for direct native input, select, textarea children)
 *   - Render inline validation errors with role="alert" and support external
 *     shared form-level error banner IDs via errorId
 *
 * ARCHITECTURE ROLE:
 *   Standard form-field composition primitive in src/components/ui.
 *
 * KEY ELEMENTS:
 *   - FormField, FormFieldControl, useFormField, mergeAriaDescribedBy
 *   - FormFieldProps, FormFieldContextValue
 *
 * DEPENDENCIES:
 *   - react (useId, createContext, useContext)
 *   - @radix-ui/react-slot
 *   - ./Label
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     label, helperText, error, errorId, invalid, required, hideLabel, children
 *   Output:
 *     Accessible labeled form field with auto-wired ARIA attributes
 *
 * CHANGE NOTES:
 *   - Created to eliminate unlabeled form controls and standardize WCAG 2.2
 *     SC 1.3.1, 3.3.1, 3.3.2, and 4.1.2 wiring across all forms.
 *
 * AI AGENT NOTES:
 *   - Use labelClassName and className overrides for compact side panels.
 *   - Wrap nested native controls (e.g. inside relative icon divs) with
 *     FormFieldControl so they inherit id and ARIA attributes from context.
 * ============================================================
 */
import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { Label } from './Label';
import { cn } from '@/lib/utils';

export interface FormFieldContextValue {
  controlId: string;
  helperId?: string;
  errorId?: string;
  describedBy?: string;
  invalid: boolean;
  required: boolean;
}

const FormFieldContext = React.createContext<FormFieldContextValue | null>(null);

export function useFormField(): FormFieldContextValue | null {
  return React.useContext(FormFieldContext);
}

export function mergeAriaDescribedBy(
  ...values: Array<string | undefined | null | false>
): string | undefined {
  const tokens: string[] = [];
  for (const value of values) {
    if (!value) continue;
    for (const token of value.split(/\s+/)) {
      if (token && !tokens.includes(token)) {
        tokens.push(token);
      }
    }
  }
  return tokens.length > 0 ? tokens.join(' ') : undefined;
}

const NATIVE_CONTROL_TAGS = new Set(['input', 'select', 'textarea']);

export interface FormFieldProps {
  /** Visible (or screen-reader-only when hideLabel is true) field label. */
  label: React.ReactNode;
  /** Optional explicit control ID; defaults to a React useId() value. */
  id?: string;
  /** Optional helper or instructional text linked via aria-describedby. */
  helperText?: React.ReactNode;
  /** Inline validation error message rendered with role="alert" and linked via aria-describedby. */
  error?: React.ReactNode;
  /** External/shared form-level error banner ID linked via aria-describedby when invalid. */
  errorId?: string;
  /** Marks the control aria-invalid="true" even when using an external errorId banner. */
  invalid?: boolean;
  /** Marks the control aria-required="true". */
  required?: boolean;
  /** Visually hides the label using sr-only while keeping it accessible to screen readers. */
  hideLabel?: boolean;
  /** Additional external element ID(s) to merge into aria-describedby. */
  describedBy?: string;
  /** Optional className on the outer field wrapper. */
  className?: string;
  /** Optional className override on the rendered Label. */
  labelClassName?: string;
  /** Optional className override on the helper text paragraph. */
  helperClassName?: string;
  /** Optional className override on the inline error paragraph. */
  errorClassName?: string;
  /** Form control child (Input, Textarea, Select, native control, or wrapper). */
  children: React.ReactNode;
}

interface ChildControlProps {
  id?: string;
  'aria-invalid'?: React.AriaAttributes['aria-invalid'];
  'aria-describedby'?: string;
  'aria-required'?: React.AriaAttributes['aria-required'];
}

export const FormField: React.FC<FormFieldProps> = ({
  label,
  id,
  helperText,
  error,
  errorId: externalErrorId,
  invalid,
  required = false,
  hideLabel = false,
  describedBy: externalDescribedBy,
  className,
  labelClassName,
  helperClassName,
  errorClassName,
  children,
}) => {
  const generatedId = React.useId();

  const isDirectNativeControl =
    React.isValidElement<ChildControlProps>(children) &&
    typeof children.type === 'string' &&
    NATIVE_CONTROL_TAGS.has(children.type);

  const directChildProps = isDirectNativeControl ? children.props : undefined;
  const controlId = id ?? directChildProps?.id ?? generatedId;
  const helperId = helperText ? `${controlId}-helper` : undefined;
  const inlineErrorId = error ? `${controlId}-error` : undefined;
  const isInvalid = Boolean(invalid ?? error);

  const activeErrorId = inlineErrorId ?? (isInvalid ? externalErrorId : undefined);
  const describedBy = mergeAriaDescribedBy(
    helperId,
    inlineErrorId,
    isInvalid ? externalErrorId : undefined,
    externalDescribedBy
  );

  const contextValue = React.useMemo<FormFieldContextValue>(
    () => ({
      controlId,
      helperId,
      errorId: activeErrorId,
      describedBy,
      invalid: isInvalid,
      required,
    }),
    [controlId, helperId, activeErrorId, describedBy, isInvalid, required]
  );

  const renderedChildren = isDirectNativeControl ? (
    <Slot
      id={directChildProps?.id ?? controlId}
      aria-invalid={directChildProps?.['aria-invalid'] ?? (isInvalid ? true : undefined)}
      aria-describedby={mergeAriaDescribedBy(directChildProps?.['aria-describedby'], describedBy)}
      aria-required={directChildProps?.['aria-required'] ?? (required ? true : undefined)}
    >
      {children}
    </Slot>
  ) : (
    children
  );

  return (
    <FormFieldContext.Provider value={contextValue}>
      <div className={cn(hideLabel ? undefined : 'space-y-1.5', className)}>
        <Label
          htmlFor={controlId}
          className={cn(hideLabel ? 'sr-only' : 'block', labelClassName)}
        >
          {label}
        </Label>
        {renderedChildren}
        {helperText && (
          <p
            id={helperId}
            className={cn('text-xs text-surface-500', helperClassName)}
          >
            {helperText}
          </p>
        )}
        {error && (
          <p
            id={inlineErrorId}
            role="alert"
            className={cn('text-xs text-state-error font-medium', errorClassName)}
          >
            {error}
          </p>
        )}
      </div>
    </FormFieldContext.Provider>
  );
};

FormField.displayName = 'FormField';

export interface FormFieldControlProps extends React.HTMLAttributes<HTMLElement> {
  children: React.ReactElement;
}

/**
 * Slot helper that forwards FormField context attributes (id, aria-invalid,
 * aria-describedby, aria-required) to a nested native control (e.g. an <input>
 * inside a relative-positioned icon wrapper).
 */
export const FormFieldControl = React.forwardRef<HTMLElement, FormFieldControlProps>(
  ({ children, id, 'aria-invalid': ariaInvalid, 'aria-describedby': ariaDescribedBy, 'aria-required': ariaRequired, ...props }, ref) => {
    const field = useFormField();
    const childProps = (React.isValidElement<ChildControlProps>(children) ? children.props : {}) as ChildControlProps;

    return (
      <Slot
        ref={ref}
        id={id ?? childProps.id ?? field?.controlId}
        aria-invalid={ariaInvalid ?? childProps['aria-invalid'] ?? (field?.invalid ? true : undefined)}
        aria-describedby={mergeAriaDescribedBy(
          ariaDescribedBy,
          childProps['aria-describedby'],
          field?.describedBy
        )}
        aria-required={ariaRequired ?? childProps['aria-required'] ?? (field?.required ? true : undefined)}
        {...props}
      >
        {children}
      </Slot>
    );
  }
);

FormFieldControl.displayName = 'FormFieldControl';
