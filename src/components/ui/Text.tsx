/**
 * ============================================================
 * FILE: src/components/ui/Text.tsx
 * PURPOSE:
 *   Semantic typography primitive mapped directly to the 9 @theme
 *   typography tokens in src/index.css (`display-xl`, `display-lg`,
 *   `display-md`, `h1`, `h2`, `h3`, `body`, `small`, `meta`).
 *
 * RESPONSIBILITIES:
 *   - Provide type-safe `variant`, `tone`, `weight`, `uppercase`, and
 *     `truncate` props via class-variance-authority (`cva`)
 *   - Support polymorphic `as` rendering (`span`, `p`, `div`, `label`,
 *     `dt`, `dd`, headings, inline text elements) while preserving
 *     native HTML attributes and JSX accessibility contracts
 *   - Eliminate arbitrary `text-[...px]` utilities across UI surfaces
 *
 * ARCHITECTURE ROLE:
 *   Core design-system typography primitive; re-exported through
 *   src/components/ui/index.ts with zero map or data-fetching imports.
 *
 * KEY ELEMENTS:
 *   - Text component (named export)
 *   - textVariants cva helper
 *   - TextProps, TextVariant, TextTone, TextWeight, TextElement types
 *
 * DEPENDENCIES:
 *   - react
 *   - class-variance-authority (cva, VariantProps)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: variant, tone, weight, uppercase, truncate, polymorphic `as`, native element props
 *   Output: Styled semantic HTML text element
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created Text primitive mapped to @theme typography tokens.
 *
 * AI AGENT NOTES:
 *   - Always prefer semantic `variant` tokens over arbitrary `text-[...px]` classes.
 *   - Use `as="label"` with `htmlFor`, or `as="dt"`/`as="dd"` inside `<dl>`, to preserve HTML semantics.
 * ============================================================
 */

import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

export const textVariants = cva('', {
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
    weight: {
      default: '',
      normal: 'font-normal',
      medium: 'font-medium',
      semibold: 'font-semibold',
      bold: 'font-bold',
    },
    uppercase: {
      true: 'uppercase tracking-wider',
      false: '',
    },
    truncate: {
      true: 'truncate',
      false: '',
    },
  },
  defaultVariants: {
    variant: 'body',
    tone: 'default',
    weight: 'default',
    uppercase: false,
    truncate: false,
  },
});

export type TextVariant = NonNullable<VariantProps<typeof textVariants>['variant']>;
export type TextTone = NonNullable<VariantProps<typeof textVariants>['tone']>;
export type TextWeight = NonNullable<VariantProps<typeof textVariants>['weight']>;

export type TextElement =
  | 'span'
  | 'p'
  | 'div'
  | 'label'
  | 'dt'
  | 'dd'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'h5'
  | 'h6'
  | 'strong'
  | 'em'
  | 'small'
  | 'figcaption'
  | 'li';

export type TextProps<T extends TextElement = 'span'> = {
  as?: T;
  variant?: TextVariant;
  tone?: TextTone;
  weight?: TextWeight;
  uppercase?: boolean;
  truncate?: boolean;
  ref?: React.Ref<React.ComponentRef<T>>;
} & Omit<React.ComponentPropsWithoutRef<T>, 'as' | 'color'>;

export function Text<T extends TextElement = 'span'>({
  as,
  variant = 'body',
  tone = 'default',
  weight = 'default',
  uppercase = false,
  truncate = false,
  className,
  children,
  ...props
}: TextProps<T>) {
  const Component = (as ?? 'span') as React.ElementType;
  return (
    <Component
      className={cn(
        textVariants({ variant, tone, weight, uppercase, truncate }),
        className
      )}
      {...props}
    >
      {children}
    </Component>
  );
}
Text.displayName = 'Text';
