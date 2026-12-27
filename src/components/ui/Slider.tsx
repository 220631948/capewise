/**
 * ============================================================
 * FILE: src/components/ui/Slider.tsx
 * PURPOSE:
 *   Accessible range slider primitive wrapping native `<input type="range">`
 *   with compile-time enforcement of programmatic naming and domain-formatted
 *   `aria-valuetext`, standardized `--focus-ring` focus styling, and a 44px
 *   minimum touch-target container.
 *
 * RESPONSIBILITIES:
 *   - Wrap native `<input type="range">` (WCAG 2.2 SC 4.1.2 Technique G108)
 *   - Require either `label`, `aria-label` (ARIA14), or `aria-labelledby` (ARIA16)
 *   - Require either `formatValueText` or explicit `aria-valuetext`
 *   - Bind visible `label` via `<label htmlFor>` using `React.useId()` when `id` is omitted
 *   - Apply consistent `--focus-ring` focus styling and `min-h-[44px]` touch target
 *
 * ARCHITECTURE ROLE:
 *   Standard single-value range slider primitive of the UI kit.
 *   Enforced repo-wide by `src/components/ui/__tests__/sliderAccessibilityDiscipline.test.ts`.
 *
 * KEY ELEMENTS:
 *   - Slider component
 *   - SliderProps type (enforces accessible name and value text in TypeScript)
 *
 * DEPENDENCIES:
 *   - react
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     Standard range input attributes + accessible name + `formatValueText`/`aria-valuetext`
 *   Output:
 *     Accessible native `<input type="range">` with optional `<label>` and `aria-valuetext`
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created shared Slider primitive to resolve WCAG 2.2 SC 4.1.2
 *     F68/F111 labeling failures and missing aria-valuetext across all 37 sliders.
 *
 * AI AGENT NOTES:
 *   - Do not render raw `<input type="range">` outside this module.
 *   - Keep `min-h-[44px]` touch-target container and `focus-visible:ring-focus-ring` token.
 * ============================================================
 */
import * as React from 'react';
import { cn } from '@/lib/utils';

type NativeRangeInputProps = Omit<
  React.ComponentProps<'input'>,
  'type' | 'aria-label' | 'aria-labelledby' | 'aria-valuetext'
>;

type SliderAccessibleNameProps =
  | {
      /** Visible label text bound via `<label htmlFor>` using `React.useId()` (or `id`). */
      label: React.ReactNode;
      'aria-label'?: string;
      'aria-labelledby'?: string;
    }
  | {
      label?: undefined;
      /** Programmatic accessible name when no visible `<label>` is rendered by Slider (ARIA14). */
      'aria-label': string;
      'aria-labelledby'?: string;
    }
  | {
      label?: undefined;
      'aria-label'?: string;
      /** ID reference to an external visible label element (ARIA16). */
      'aria-labelledby': string;
    };

type SliderValueTextProps =
  | {
      /** Formatter converting the current numeric slider value into a domain-formatted `aria-valuetext`. */
      formatValueText: (value: number) => string;
      'aria-valuetext'?: string;
    }
  | {
      formatValueText?: undefined;
      /** Explicit domain-formatted `aria-valuetext` synchronized with the visual readout. */
      'aria-valuetext': string;
    };

export type SliderProps = NativeRangeInputProps &
  SliderAccessibleNameProps &
  SliderValueTextProps & {
    /** Optional numeric change convenience callback invoked alongside `onChange`. */
    onValueChange?: (value: number) => void;
    /** Optional right-aligned value readout rendered opposite `label` when `label` is provided. */
    valueDisplay?: React.ReactNode;
    /** Extra classes for the outer wrapper container. */
    containerClassName?: string;
    /** Extra classes for the `<label>` element when `label` is provided. */
    labelClassName?: string;
    /** Extra classes for the `min-h-[44px]` touch-target wrapper around `<input type="range">`. */
    trackContainerClassName?: string;
  };

function resolveNumericValue(
  value: SliderProps['value'],
  defaultValue: SliderProps['defaultValue'],
  min: SliderProps['min'],
): number {
  const candidate = value ?? defaultValue ?? min ?? 0;
  if (typeof candidate === 'number') {
    return Number.isFinite(candidate) ? candidate : 0;
  }
  if (typeof candidate === 'string') {
    const parsed = Number(candidate);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (Array.isArray(candidate) && candidate.length > 0) {
    const parsed = Number(candidate[0]);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

const Slider = ({
  id,
  label,
  valueDisplay,
  formatValueText,
  onValueChange,
  onChange,
  className,
  containerClassName,
  labelClassName,
  trackContainerClassName,
  value,
  defaultValue,
  min,
  max,
  step,
  ref,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-valuetext': ariaValueText,
  ...props
}: SliderProps) => {
  const generatedId = React.useId();
  const inputId = id ?? (label !== undefined ? generatedId : undefined);

  const resolvedValueText =
    ariaValueText !== undefined
      ? ariaValueText
      : formatValueText
        ? formatValueText(resolveNumericValue(value, defaultValue, min))
        : undefined;

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    onChange?.(event);
    if (onValueChange) {
      const nextValue = parseFloat(event.target.value);
      if (Number.isFinite(nextValue)) {
        onValueChange(nextValue);
      }
    }
  };

  const rangeInput = (
    <input
      ref={ref}
      id={inputId}
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      defaultValue={defaultValue}
      onChange={handleChange}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-valuetext={resolvedValueText}
      className={cn(
        'w-full h-1.5 rounded-lg bg-surface-200 dark:bg-surface-700 accent-primary-500 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50',
        className,
      )}
      {...props}
    />
  );

  if (label !== undefined) {
    return (
      <div className={cn('w-full', containerClassName)}>
        <div className="flex items-center justify-between gap-2 mb-1">
          <label
            htmlFor={inputId}
            className={cn(
              'text-xs font-medium text-surface-700 dark:text-surface-300',
              labelClassName,
            )}
          >
            {label}
          </label>
          {valueDisplay}
        </div>
        <div className={cn('flex min-h-[44px] w-full items-center', trackContainerClassName)}>
          {rangeInput}
        </div>
      </div>
    );
  }

  return (
    <span
      className={cn(
        'flex min-h-[44px] w-full items-center',
        containerClassName,
        trackContainerClassName,
      )}
    >
      {rangeInput}
    </span>
  );
};

Slider.displayName = 'Slider';

export { Slider };
