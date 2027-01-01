/**
 * ============================================================
 * FILE: src/components/ui/FormField.tsx
 * PURPOSE:
 *   Reusable accessible form field wrapper that pairs a themed Label
 *   with a form control, deterministic ID wiring, decorative required
 *   asterisk hiding, hint text, and alert error linkage.
 *
 * RESPONSIBILITIES:
 *   - Generate a deterministic field ID via useId() when id is omitted
 *   - Render the field label using the shared Label primitive with htmlFor
 *   - Render a decorative aria-hidden="*" indicator when required is true
 *   - Inject required, aria-required="true", aria-invalid, and composed
 *     aria-describedby onto native or UI kit controls (or via render prop)
 *   - Render optional hint (${fieldId}-hint) and role="alert" error (${fieldId}-error)
 *
 * ARCHITECTURE ROLE:
 *   Standard form-field composition primitive in src/components/ui
 *   enforcing WCAG 2.2 SC 1.3.1, SC 3.3.1, SC 3.3.2, and ARIA2.
 *
 * KEY ELEMENTS:
 *   - FormField component (React 19 function component, no forwardRef)
 *   - FormFieldProps, FormFieldControlProps types
 *
 * DEPENDENCIES:
 *   - react (useId, isValidElement, cloneElement)
 *   - ./Label
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     label, optional id/required/hint/error/classNames, and a control
 *     element or render-prop function
 *   Output:
 *     Accessible labelled field wrapper with wired control attributes
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created shared FormField primitive to eliminate
 *     duplicated label/required/error ARIA wiring across forms.
 *
 * AI AGENT NOTES:
 *   - Follow React 19 prop conventions; never wrap in React.forwardRef.
 *   - Keep styling token-based (text-state-error, text-fg-secondary) so
 *     light and dark themes remain consistent.
 * ============================================================
 */

import * as React from 'react';
import { Label } from './Label';
import { cn } from '@/lib/utils';

export interface FormFieldControlProps {
  id: string;
  required?: boolean;
  'aria-required'?: 'true';
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}

export interface FormFieldProps {
  /** Explicit field ID. When omitted, falls back to child id or React useId(). */
  id?: string;
  /** Visible label content rendered inside the shared Label primitive. */
  label: React.ReactNode;
  /** Marks the field visually with an aria-hidden asterisk and programmatically as required. */
  required?: boolean;
  /** Optional helper text linked to the control via aria-describedby. */
  hint?: React.ReactNode;
  /** Optional validation error rendered with role="alert" and linked via aria-describedby and aria-invalid. */
  error?: React.ReactNode;
  /** Optional className for the outer field wrapper div. */
  className?: string;
  /** Optional className forwarded to the Label primitive. */
  labelClassName?: string;
  /** Optional className forwarded to the hint paragraph. */
  hintClassName?: string;
  /** Optional className forwarded to the error alert paragraph. */
  errorClassName?: string;
  /**
   * Form control element (native <input>, <textarea>, <select>, or UI kit Input/Textarea)
   * or a render function receiving the computed accessibility control props.
   */
  children:
    | React.ReactElement<Partial<FormFieldControlProps>>
    | ((controlProps: FormFieldControlProps) => React.ReactNode);
}

function composeDescribedBy(...ids: Array<string | undefined | null | false>): string | undefined {
  const tokens: string[] = [];
  const seen = new Set<string>();

  for (const entry of ids) {
    if (!entry) continue;
    for (const token of entry.split(/\s+/)) {
      if (token && !seen.has(token)) {
        seen.add(token);
        tokens.push(token);
      }
    }
  }

  return tokens.length > 0 ? tokens.join(' ') : undefined;
}

export const FormField = ({
  id,
  label,
  required = false,
  hint,
  error,
  className,
  labelClassName,
  hintClassName,
  errorClassName,
  children,
}: FormFieldProps) => {
  const generatedId = React.useId();
  const childElement = React.isValidElement<Partial<FormFieldControlProps>>(children)
    ? children
    : null;

  const fieldId = id ?? childElement?.props.id ?? generatedId;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const hasHint = hint !== undefined && hint !== null && hint !== false && hint !== '';
  const hasError = error !== undefined && error !== null && error !== false && error !== '';

  const baseControlProps: FormFieldControlProps = {
    id: fieldId,
    ...(required ? { required: true, 'aria-required': 'true' as const } : {}),
    ...(hasError
      ? { 'aria-invalid': true }
      : error !== undefined
        ? { 'aria-invalid': false }
        : {}),
    ...(composeDescribedBy(hasHint ? hintId : undefined, hasError ? errorId : undefined)
      ? {
          'aria-describedby': composeDescribedBy(
            hasHint ? hintId : undefined,
            hasError ? errorId : undefined
          ),
        }
      : {}),
  };

  let renderedControl: React.ReactNode;
  if (typeof children === 'function') {
    renderedControl = children(baseControlProps);
  } else if (childElement) {
    const mergedDescribedBy = composeDescribedBy(
      childElement.props['aria-describedby'],
      hasHint ? hintId : undefined,
      hasError ? errorId : undefined
    );
    const mergedAriaInvalid = hasError
      ? true
      : error !== undefined
        ? false
        : childElement.props['aria-invalid'];

    const injectedProps: Partial<FormFieldControlProps> = {
      id: fieldId,
      ...(required
        ? { required: true, 'aria-required': 'true' as const }
        : {}),
      ...(mergedAriaInvalid !== undefined ? { 'aria-invalid': mergedAriaInvalid } : {}),
      ...(mergedDescribedBy ? { 'aria-describedby': mergedDescribedBy } : {}),
    };

    renderedControl = React.cloneElement(childElement, injectedProps);
  } else {
    renderedControl = children;
  }

  return (
    <div className={cn('space-y-1.5', className)}>
      <Label htmlFor={fieldId} className={labelClassName}>
        {label}
        {required && (
          <>
            {' '}
            <span className="text-state-error" aria-hidden="true">
              *
            </span>
          </>
        )}
      </Label>

      {renderedControl}

      {hasHint && (
        <p id={hintId} className={cn('text-xs text-fg-secondary', hintClassName)}>
          {hint}
        </p>
      )}

      {hasError && (
        <p
          id={errorId}
          role="alert"
          className={cn('text-xs text-state-error', errorClassName)}
        >
          {error}
        </p>
      )}
    </div>
  );
};

FormField.displayName = 'FormField';
