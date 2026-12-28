/**
 * ============================================================
 * FILE: src/components/ui/MetricValue.tsx
 * PURPOSE:
 *   Semantic monospace numeric readout primitive enforcing `font-mono`,
 *   `tabular-nums`, native `JetBrains Mono` variable weights (`400`–`800`),
 *   and the 9 @theme typography scale tokens in src/index.css.
 *
 * RESPONSIBILITIES:
 *   - Always apply `font-mono` and `tabular-nums` for aligned KPIs,
 *     Erf identifiers, coordinates, currency values, and area figures
 *   - Map `variant` directly to the 9 @theme typography scale tokens
 *   - Support native variable font weights (`normal`..`extrabold`)
 *   - Support polymorphic `as` element rendering (`span`, `div`, `p`,
 *     `dd`, `td`, `strong`, `code`)
 *
 * ARCHITECTURE ROLE:
 *   Core design-system typography primitive for numeric/tabular readouts;
 *   re-exported through src/components/ui/index.ts with zero map or
 *   data-fetching imports.
 *
 * KEY ELEMENTS:
 *   - MetricValue component (named export)
 *   - metricValueVariants cva helper
 *   - MetricValueProps, MetricValueVariant, MetricValueWeight,
 *     MetricValueTone, MetricValueElement types
 *
 * DEPENDENCIES:
 *   - react
 *   - class-variance-authority (cva, VariantProps)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: variant, weight, tone, polymorphic `as`, native element props
 *   Output: Styled monospace tabular-nums HTML element
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created MetricValue primitive enforcing font-mono + tabular-nums.
 *
 * AI AGENT NOTES:
 *   - Use for all numeric KPIs, Erf numbers, valuations, areas, and coordinates.
 *   - JetBrains Mono supports native wght 400..800 (no browser faux-bolding).
 * ============================================================
 */

import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

export const metricValueVariants = cva('font-mono tabular-nums', {
  variants: {
    variant: {
      'display-xl': 'text-display-xl',
      'display-lg': 'text-display-lg',
      'display-md': 'text-display-md',
      h1: 'text-h1',
      h2: 'text-h2',
      h3: 'text-h3',
      body: 'text-body',
      small: 'text-small',
      meta: 'text-meta',
    },
    weight: {
      normal: 'font-normal',
      medium: 'font-medium',
      semibold: 'font-semibold',
      bold: 'font-bold',
      extrabold: 'font-extrabold',
    },
    tone: {
      default: '',
      primary: 'text-fg-primary',
      secondary: 'text-fg-secondary',
      muted: 'text-fg-muted',
      accent: 'text-primary-600 dark:text-primary-400',
      success: 'text-state-success',
      warning: 'text-state-warning',
      error: 'text-state-error',
      info: 'text-state-info',
    },
  },
  defaultVariants: {
    variant: 'body',
    weight: 'semibold',
    tone: 'default',
  },
});

export type MetricValueVariant = NonNullable<
  VariantProps<typeof metricValueVariants>['variant']
>;
export type MetricValueWeight = NonNullable<
  VariantProps<typeof metricValueVariants>['weight']
>;
export type MetricValueTone = NonNullable<
  VariantProps<typeof metricValueVariants>['tone']
>;

export type MetricValueElement =
  | 'span'
  | 'div'
  | 'p'
  | 'dd'
  | 'td'
  | 'strong'
  | 'code';

export type MetricValueProps<T extends MetricValueElement = 'span'> = {
  as?: T;
  variant?: MetricValueVariant;
  weight?: MetricValueWeight;
  tone?: MetricValueTone;
  ref?: React.Ref<React.ComponentRef<T>>;
} & Omit<React.ComponentPropsWithoutRef<T>, 'as' | 'color'>;

export function MetricValue<T extends MetricValueElement = 'span'>({
  as,
  variant = 'body',
  weight = 'semibold',
  tone = 'default',
  className,
  children,
  ...props
}: MetricValueProps<T>) {
  const Component = (as ?? 'span') as React.ElementType;
  return (
    <Component
      className={cn(metricValueVariants({ variant, weight, tone }), className)}
      {...props}
    >
      {children}
    </Component>
  );
}
MetricValue.displayName = 'MetricValue';
