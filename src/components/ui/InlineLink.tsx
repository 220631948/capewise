/**
 * ============================================================
 * FILE: src/components/ui/InlineLink.tsx
 * PURPOSE:
 *   Shared link primitive supporting both React Router Link navigation
 *   and native HTML anchors. Enforces resting underlines on inline prose
 *   links (WCAG 2.2 SC 1.4.1 / Technique G183 / Failure F73), automatic
 *   screen-reader new-tab cues and rel="noopener noreferrer" on external
 *   links (WCAG 2.2 Technique G201), decorative external icon hiding
 *   (WCAG 2.2 SC 1.1.1), and prefix-preserving item context via
 *   ActionItemContext (WCAG 2.2 SC 2.4.4 / SC 2.5.3 / Technique G208).
 *
 * RESPONSIBILITIES:
 *   - Render React Router <Link> when `to` is provided
 *   - Render native <a> when `href` is provided (or `to` is omitted)
 *   - Enforce resting `underline underline-offset-4` on `variant="inline"` (default)
 *     and minimal focus-visible styling on `variant="plain"` for card/chip/toolbar links
 *   - Enforce `target="_blank"`, `rel="noopener noreferrer"`, and an accessible
 *     `(opens in new tab)` cue whenever `external` is true or `target="_blank"`
 *   - Render `ActionItemContext` after visible children when `itemContext` is provided
 *   - Render `ExternalLink` with `aria-hidden="true"` when `showExternalIcon` is true
 *   - Safeguard `aria-label` callers by appending the new-tab cue to `aria-label`
 *     rather than relying on overridden `sr-only` child spans
 *
 * ARCHITECTURE ROLE:
 *   Reusable UI kit primitive; re-exported through src/components/ui/index.ts.
 *
 * KEY ELEMENTS:
 *   - InlineLink component (named export)
 *   - InlineLinkProps, InlineLinkTone, InlineLinkVariant types
 *
 * DEPENDENCIES:
 *   - react-router (Link, LinkProps)
 *   - lucide-react (ExternalLink)
 *   - @/lib/utils (cn)
 *   - ./ActionItemContext (ActionItemContext)
 *
 * DATA FLOW:
 *   Input: Router LinkProps (`to`) or AnchorHTMLAttributes (`href`), optional
 *     `tone`, `variant`, `external`, `showExternalIcon`, `externalIconClassName`,
 *     `itemContext`, `className`
 *   Output: Styled accessible link element
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created InlineLink primitive aligned with SupportPage and
 *     PrivacyPage link styling to replace non-underlined inline prose links.
 *   - 2026-12-29: Extended with `external`, `showExternalIcon`, `itemContext`,
 *     and `variant` (`'inline' | 'plain'`) props and `ref` forwarding for
 *     WCAG 2.2 SC 2.4.4, SC 2.5.3, SC 1.1.1, and Technique G201 compliance.
 *
 * AI AGENT NOTES:
 *   - Use `tone="editorial"` on dark `.public-editorial` surfaces (e.g. SignInPage,
 *     SupportPage, PrivacyPage) and default tone on light/dark app surfaces.
 *   - Never remove resting `underline` from inline prose links (`variant="inline"`).
 *   - Use `variant="plain"` for card, badge, button-styled, or flex layout anchors.
 *   - Prefer `itemContext` over `aria-label` for repeated generic links so visible
 *     labels stay synced as the prefix of the accessible name (SC 2.5.3).
 * ============================================================
 */

import * as React from 'react';
import { Link, type LinkProps } from 'react-router';
import { ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ActionItemContext } from './ActionItemContext';

export type InlineLinkTone = 'default' | 'editorial';
export type InlineLinkVariant = 'inline' | 'plain';

const NEW_TAB_CUE_RE = /opens in (?:a )?new (?:tab|window)/i;

const TONE_CLASSES: Record<InlineLinkTone, string> = {
  default:
    'text-primary-600 hover:text-primary-700 dark:text-primary-400 dark:hover:text-primary-300',
  editorial: 'text-primary-400 hover:text-primary-300',
};

const BASE_INLINE_LINK_CLASSES =
  'inline rounded-sm font-medium underline underline-offset-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas';

const BASE_PLAIN_LINK_CLASSES =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring';

interface SharedInlineLinkProps {
  tone?: InlineLinkTone;
  /** Visual variant: `'inline'` (default) enforces resting prose underlines; `'plain'` preserves custom card/badge/flex layouts. */
  variant?: InlineLinkVariant;
  /** Marks the link as opening in a new tab (`target="_blank"`, `rel="noopener noreferrer"`, and screen-reader cue). */
  external?: boolean;
  /** Renders a decorative `ExternalLink` icon with `aria-hidden="true"` after the label. */
  showExternalIcon?: boolean;
  /** Optional class override for the decorative `ExternalLink` icon when `showExternalIcon` is true. */
  externalIconClassName?: string;
  /** Optional visually hidden item context appended via `ActionItemContext` (WCAG 2.2 SC 2.4.4 / SC 2.5.3). */
  itemContext?: string | null;
  ref?: React.Ref<HTMLAnchorElement>;
}

type RouterInlineLinkProps = LinkProps &
  SharedInlineLinkProps & {
    href?: never;
  };

type AnchorInlineLinkProps = React.AnchorHTMLAttributes<HTMLAnchorElement> &
  SharedInlineLinkProps & {
    href?: string;
    to?: never;
  };

export type InlineLinkProps = RouterInlineLinkProps | AnchorInlineLinkProps;

function isRouterInlineLinkProps(props: InlineLinkProps): props is RouterInlineLinkProps {
  return 'to' in props && props.to !== undefined;
}

function ensureSafeExternalRel(rel?: string): string {
  const tokens = new Set(
    (rel || '')
      .split(/\s+/)
      .map((token) => token.trim())
      .filter(Boolean)
  );
  tokens.add('noopener');
  tokens.add('noreferrer');
  return Array.from(tokens).join(' ');
}

function resolveAccessibleAriaLabel(
  ariaLabel: string | undefined,
  isExternal: boolean,
  itemContext?: string | null
): string | undefined {
  if (!ariaLabel) return ariaLabel;

  const trimmedLabel = ariaLabel.trim();
  if (!trimmedLabel) return ariaLabel;

  if (
    itemContext &&
    itemContext.trim() &&
    typeof process !== 'undefined' &&
    process.env?.NODE_ENV !== 'production'
  ) {
    console.warn(
      'InlineLink: Do not combine `aria-label` with `itemContext`, because `aria-label` overrides child text in the ARIA accessible name computation.'
    );
  }

  if (isExternal && !NEW_TAB_CUE_RE.test(trimmedLabel)) {
    return `${trimmedLabel} (opens in new tab)`;
  }

  return trimmedLabel;
}

export function InlineLink(props: InlineLinkProps) {
  const {
    className,
    tone = 'default',
    variant = 'inline',
    external = false,
    showExternalIcon = false,
    externalIconClassName,
    itemContext,
    children,
    target,
    rel,
    'aria-label': ariaLabel,
  } = props;

  const isExternal = Boolean(external || target === '_blank');
  const resolvedTarget = isExternal ? '_blank' : target;
  const resolvedRel = isExternal ? ensureSafeExternalRel(rel) : rel;
  const resolvedAriaLabel = resolveAccessibleAriaLabel(ariaLabel, isExternal, itemContext);
  const hasExplicitAriaLabel = Boolean(resolvedAriaLabel);

  const resolvedClassName =
    variant === 'plain'
      ? cn(BASE_PLAIN_LINK_CLASSES, className)
      : cn(BASE_INLINE_LINK_CLASSES, TONE_CLASSES[tone], className);

  const content = (
    <>
      {children}
      {!hasExplicitAriaLabel && itemContext ? <ActionItemContext itemName={itemContext} /> : null}
      {showExternalIcon ? (
        <ExternalLink
          className={cn('h-3.5 w-3.5 shrink-0', externalIconClassName)}
          aria-hidden="true"
        />
      ) : null}
      {!hasExplicitAriaLabel && isExternal ? (
        <span className="sr-only"> (opens in new tab)</span>
      ) : null}
    </>
  );

  if (isRouterInlineLinkProps(props)) {
    const {
      className: _className,
      tone: _tone,
      variant: _variant,
      external: _external,
      showExternalIcon: _showExternalIcon,
      externalIconClassName: _externalIconClassName,
      itemContext: _itemContext,
      children: _children,
      target: _target,
      rel: _rel,
      'aria-label': _ariaLabel,
      ...linkProps
    } = props;

    return (
      <Link
        className={resolvedClassName}
        target={resolvedTarget}
        rel={resolvedRel}
        aria-label={resolvedAriaLabel}
        {...linkProps}
      >
        {content}
      </Link>
    );
  }

  const {
    className: _className,
    tone: _tone,
    variant: _variant,
    external: _external,
    showExternalIcon: _showExternalIcon,
    externalIconClassName: _externalIconClassName,
    itemContext: _itemContext,
    children: _children,
    target: _target,
    rel: _rel,
    'aria-label': _ariaLabel,
    ...anchorProps
  } = props;

  return (
    <a
      className={resolvedClassName}
      target={resolvedTarget}
      rel={resolvedRel}
      aria-label={resolvedAriaLabel}
      {...anchorProps}
    >
      {content}
    </a>
  );
}
InlineLink.displayName = 'InlineLink';
