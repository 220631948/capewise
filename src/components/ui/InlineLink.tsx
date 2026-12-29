/**
 * ============================================================
 * FILE: src/components/ui/InlineLink.tsx
 * PURPOSE:
 *   Shared inline prose link primitive supporting both React Router
 *   Link navigation and native HTML anchors. Enforces resting
 *   underlines with offset and visible focus-visible rings so inline
 *   links are perceivable without relying on color contrast alone
 *   (WCAG 2.2 SC 1.4.1 / Technique G183 / Failure F73).
 *
 * RESPONSIBILITIES:
 *   - Render React Router <Link> when `to` is provided
 *   - Render native <a> when `href` is provided
 *   - Enforce resting `underline underline-offset-4` and hover styling
 *   - Provide visible `focus-visible` ring using sanctioned `focus-ring` token
 *   - Support `default` (light/dark adaptive) and `editorial` (.public-editorial dark) tones
 *
 * ARCHITECTURE ROLE:
 *   Reusable UI kit primitive; re-exported through src/components/ui/index.ts.
 *
 * KEY ELEMENTS:
 *   - InlineLink component (named export)
 *   - InlineLinkProps, InlineLinkTone types
 *
 * DEPENDENCIES:
 *   - react-router (Link, LinkProps)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: Router LinkProps (`to`) or AnchorHTMLAttributes (`href`), optional `tone`, `className`
 *   Output: Styled underlined inline link element
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created InlineLink primitive aligned with SupportPage and
 *     PrivacyPage link styling to replace non-underlined inline prose links.
 *
 * AI AGENT NOTES:
 *   - Use `tone="editorial"` on dark `.public-editorial` surfaces (e.g. SignInPage,
 *     SupportPage, PrivacyPage) and default tone on light/dark app surfaces.
 *   - Never remove resting `underline` from inline prose links.
 * ============================================================
 */

import * as React from 'react';
import { Link, type LinkProps } from 'react-router';
import { cn } from '@/lib/utils';
import { NewTabCue } from './ActionItemContext';

export type InlineLinkTone = 'default' | 'editorial';

const TONE_CLASSES: Record<InlineLinkTone, string> = {
  default:
    'text-primary-600 hover:text-primary-700 dark:text-primary-400 dark:hover:text-primary-300',
  editorial: 'text-primary-400 hover:text-primary-300',
};

const BASE_INLINE_LINK_CLASSES =
  'inline rounded-sm font-medium underline underline-offset-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas';

type RouterInlineLinkProps = LinkProps & {
  href?: never;
  tone?: InlineLinkTone;
};

type AnchorInlineLinkProps = React.AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  to?: never;
  tone?: InlineLinkTone;
};

export type InlineLinkProps = RouterInlineLinkProps | AnchorInlineLinkProps;

function isRouterInlineLinkProps(props: InlineLinkProps): props is RouterInlineLinkProps {
  return 'to' in props && props.to !== undefined;
}

function ensureNewTabRel(rel?: string): string {
  const existing = (rel ?? '').split(/\s+/).filter(Boolean);
  return Array.from(new Set(['noopener', 'noreferrer', ...existing])).join(' ');
}

export function InlineLink(props: InlineLinkProps) {
  if (isRouterInlineLinkProps(props)) {
    const { className, tone = 'default', children, target, rel, ...linkProps } = props;
    const isNewTab = target === '_blank';
    return (
      <Link
        className={cn(BASE_INLINE_LINK_CLASSES, TONE_CLASSES[tone], className)}
        target={target}
        rel={isNewTab ? ensureNewTabRel(rel) : rel}
        {...linkProps}
      >
        {children}
        {isNewTab ? <NewTabCue /> : null}
      </Link>
    );
  }

  const { className, tone = 'default', children, target, rel, ...anchorProps } = props;
  const isNewTab = target === '_blank';
  return (
    <a
      className={cn(BASE_INLINE_LINK_CLASSES, TONE_CLASSES[tone], className)}
      target={target}
      rel={isNewTab ? ensureNewTabRel(rel) : rel}
      {...anchorProps}
    >
      {children}
      {isNewTab ? <NewTabCue /> : null}
    </a>
  );
}
InlineLink.displayName = 'InlineLink';
