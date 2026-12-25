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
 *   Leaf hook used by public pages under PublicLayout (including NotFoundPage) to write
 *   document.title and <meta name="description">. Authenticated /app/* routes are managed
 *   centrally by useAppRouteTitle in AppLayout.
 * KEY ELEMENTS:
 *   - RouteMeta (interface)
 *   - useRouteMeta (hook)
 * DEPENDENCIES:
 *   - react (useEffect)
 * DATA FLOW:
 *   Input: { title, description? } from the calling page. Output: head mutation only.
 * CHANGE NOTES:
 *   - 2026-12-24: Consolidated authenticated /app/* route titles onto useAppRouteTitle;
 *     removed the legacy layout fallback hook and module-level claim counters.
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
 *   - Use useRouteMeta strictly on public pages; authenticated /app/* routes register titles
 *     in src/config/appRouteTitles.ts (and useAppTitleOverride for dynamic detail pages).
 * ============================================================
 */
import { useEffect } from 'react';

export interface RouteMeta {
  title: string;
  description?: string;
}

function upsertDescription(content: string): void {
  let tag = document.head.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (!tag) {
    tag = document.createElement('meta');
    tag.name = 'description';
    document.head.appendChild(tag);
  }
  tag.content = content;
}

export function useRouteMeta({ title, description }: RouteMeta): void {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = title;
    if (description !== undefined) {
      upsertDescription(description);
    }
  }, [title, description]);
}
