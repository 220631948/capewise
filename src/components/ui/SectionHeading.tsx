/**
 * ============================================================
 * FILE: src/components/ui/SectionHeading.tsx
 * PURPOSE:
 *   Context-driven semantic heading primitives (`HeadingLevelContext`,
 *   `HeadingSection`, and `SectionHeading`) that compute native HTML
 *   heading ranks (`h1` through `h6`) automatically from nesting depth
 *   so reusable components and conditional views cannot skip levels.
 *
 * RESPONSIBILITIES:
 *   - Track active heading depth in `HeadingLevelContext` starting at 1
 *   - Increment heading depth per nested `HeadingSection` and clamp at 6
 *   - Allow explicit root depth resets via optional `level` prop on `HeadingSection`
 *   - Render native `<h1>`–`<h6>` elements in `SectionHeading` with visual
 *     styling decoupled via standard `className` props
 *
 * ARCHITECTURE ROLE:
 *   Shared UI accessibility primitive supporting WCAG 2.2 SC 1.3.1
 *   (Info and Relationships, Technique G141) and SC 2.4.6 (Headings
 *   and Labels) across pages and reusable banners such as `InlineAlert`.
 *
 * KEY ELEMENTS:
 *   - HeadingLevelContext
 *   - HeadingSection
 *   - SectionHeading
 *   - useHeadingLevel
 *   - clampHeadingLevel
 *
 * DEPENDENCIES:
 *   - react
 *
 * DATA FLOW:
 *   Input: Nested `HeadingSection` boundaries and `SectionHeading` props
 *   Output: Native HTML `<h1>`–`<h6>` heading elements matching active depth
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Apply `font-display` by default for heading levels 1–3 via `cn`
 *     so callers inherit Space Grotesk while retaining `className` font overrides.
 *   - 2026-12-27: Created context-driven SectionHeading primitive.
 * ============================================================
 */

import * as React from 'react';
import { cn } from '@/lib/utils';

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

type HeadingTag = `h${HeadingLevel}`;

/**
 * Clamps any numeric heading depth into the valid HTML heading range `[1, 6]`.
 */
export function clampHeadingLevel(level: number): HeadingLevel {
  if (!Number.isFinite(level) || level <= 1) return 1;
  if (level >= 6) return 6;
  return Math.floor(level) as HeadingLevel;
}

/**
 * React context storing the active semantic heading rank (`1` through `6`).
 * Defaults to `1` at the document root.
 */
export const HeadingLevelContext = React.createContext<HeadingLevel>(1);

/**
 * Returns the active semantic heading depth clamped to `[1, 6]`.
 */
export function useHeadingLevel(): HeadingLevel {
  return clampHeadingLevel(React.useContext(HeadingLevelContext));
}

export interface HeadingSectionProps {
  /**
   * Optional explicit heading depth override (for example `level={1}` on a
   * standalone early-return barrier view). When omitted, increments the
   * enclosing `HeadingLevelContext` depth by 1 and clamps at 6.
   */
  level?: HeadingLevel;
  children?: React.ReactNode;
}

/**
 * Defines a nested heading boundary that advances the active heading rank by
 * one level (clamped at `h6`) without introducing extra wrapper DOM nodes.
 */
export const HeadingSection = ({ level, children }: HeadingSectionProps) => {
  const parentLevel = React.useContext(HeadingLevelContext);
  const nextLevel = level !== undefined
    ? clampHeadingLevel(level)
    : clampHeadingLevel(parentLevel + 1);

  return (
    <HeadingLevelContext.Provider value={nextLevel}>
      {children}
    </HeadingLevelContext.Provider>
  );
};
HeadingSection.displayName = 'HeadingSection';

export interface SectionHeadingProps
  extends React.HTMLAttributes<HTMLHeadingElement> {
  ref?: React.Ref<HTMLHeadingElement>;
}

/**
 * Renders a native HTML heading (`h1`–`h6`) corresponding to the active
 * `HeadingLevelContext` depth. Applies `font-display` by default for levels
 * 1 through 3 while allowing callers to override font family via `className`.
 */
export const SectionHeading = ({
  className,
  children,
  ref,
  ...props
}: SectionHeadingProps) => {
  const level = useHeadingLevel();
  const Tag: HeadingTag = `h${level}`;
  const resolvedClassName = cn(level <= 3 ? 'font-display' : undefined, className) || undefined;

  return (
    <Tag ref={ref} className={resolvedClassName} {...props}>
      {children}
    </Tag>
  );
};
SectionHeading.displayName = 'SectionHeading';
