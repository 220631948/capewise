/**
 * ============================================================
 * FILE: src/hooks/useRouteMeta.ts
 * PURPOSE:
 *   Set the document title and meta description for the currently mounted route.
 *   CapeWise is a client-rendered SPA whose served <head> is byte-identical for every
 *   route (SEO-003), so this hook is what makes each public page distinguishable to a
 *   crawler that renders JS and to the browser tab/history UI.
 * RESPONSIBILITIES:
 *   - write document.title for the active route
 *   - create-or-update <meta name="description">
 *   - stay inert during SSR/preview where document is undefined
 * ARCHITECTURE ROLE:
 *   Leaf hook used by both public pages under PublicLayout (passing { title, description })
 *   and authenticated pages under AppLayout (passing { title } only so private views
 *   remain unoptimized for search indexing). Also provides useRouteTitleFallback for
 *   AppLayout to clear stale public titles during auth-gate or Suspense transitions
 *   without overwriting a mounted child page's title.
 * KEY ELEMENTS:
 *   - RouteMeta (interface)
 *   - useRouteMeta (hook)
 *   - useRouteTitleFallback (hook)
 * DEPENDENCIES:
 *   - react (useEffect)
 * DATA FLOW:
 *   Input: { title, description? } from the calling page. Output: head mutation only.
 * CHANGE NOTES:
 *   - 2026-12-21: Extended RouteMeta so description is optional; /app/* routes pass
 *     { title } only so authenticated tabs satisfy WCAG 2.2 SC 2.4.2 without writing
 *     SEO <meta name="description"> tags. Added useRouteTitleFallback with active-claim
 *     tracking so AppLayout never overwrites a child page's title.
 *   - Only title + optional description are written. og:title / og:description / twitter:* stay
 *     static in index.html: the crawlers that read social cards generally do not execute
 *     JS, so per-route social tags set from React would be decorative at best.
 *   - <link rel="canonical"> is deliberately NOT touched. The canonical origin is
 *     unverified (capewise.co.za did not resolve from the audit machine), so shipping a
 *     per-route canonical could point every page at the wrong host. See 09 §OPT-040.
 *   - Values are applied in an effect, so the first paint uses the static index.html
 *     title; the landing route passes the same string to avoid a visible title flip.
 * AI AGENT NOTES:
 *   - Keep copy factual: no ratings, no "approved/compliant", no invented coverage claims.
 *   - Authenticated /app/* routes must pass { title } only (omit description) so private
 *     surfaces remain unoptimized for search indexing.
 * ============================================================
 */
import { useEffect } from 'react';

export interface RouteMeta {
  title: string;
  description?: string;
  robots?: string;
}

let activeRouteMetaCount = 0;
let routeMetaClaimSeq = 0;

function upsertDescription(content: string): void {
  let tag = document.head.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (!tag) {
    tag = document.createElement('meta');
    tag.name = 'description';
    document.head.appendChild(tag);
  }
  tag.content = content;
}

function upsertRobots(content: string): () => void {
  let tag = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
  const created = !tag;
  const previousContent = tag?.content ?? null;
  if (!tag) {
    tag = document.createElement('meta');
    tag.name = 'robots';
    document.head.appendChild(tag);
  }
  tag.content = content;
  return () => {
    const current = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (!current) return;
    if (created) {
      current.remove();
    } else if (previousContent !== null) {
      current.content = previousContent;
    }
  };
}

export function useRouteMeta({ title, description, robots }: RouteMeta): void {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    activeRouteMetaCount += 1;
    return () => {
      activeRouteMetaCount = Math.max(0, activeRouteMetaCount - 1);
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    routeMetaClaimSeq += 1;
    document.title = title;
    if (description !== undefined) {
      upsertDescription(description);
    }
  }, [title, description]);

  useEffect(() => {
    if (typeof document === 'undefined' || !robots) return;
    return upsertRobots(robots);
  }, [robots]);
}

/**
 * Sets a safe fallback document.title in a layout shell (e.g. AppLayout) while a child
 * route is suspended or gated behind auth readiness. Because child useEffect hooks run
 * before parent layout useEffect hooks in React, the fallback only applies when no child
 * page currently holds a useRouteMeta claim.
 */
export function useRouteTitleFallback(fallbackTitle: string, routeKey: string): void {
  const claimSeqAtRender = routeMetaClaimSeq;
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (activeRouteMetaCount === 0 && routeMetaClaimSeq === claimSeqAtRender) {
      document.title = fallbackTitle;
    }
  }, [fallbackTitle, routeKey, claimSeqAtRender]);
}
