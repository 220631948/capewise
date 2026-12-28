/**
 * ============================================================
 * FILE: src/server/publicShare/socialMetaHtml.ts
 * PURPOSE:
 *   Server-side OpenGraph and Twitter Card meta tag injector for public
 *   scorecard (/p/:sg26) and shared compare snapshot (/share/compare/:token)
 *   HTML responses so WhatsApp, LinkedIn, and email clients display rich,
 *   POPIA-redacted link previews.
 *
 * RESPONSIBILITIES:
 *   - Build safe, HTML-escaped OpenGraph and Twitter meta blocks
 *   - Replace default landing <title>, description, canonical, og:*, and
 *     twitter:* tags in index.html without introducing inline scripts/styles
 *   - Enforce POPIA and commercial-clearance text redaction on all meta fields
 *
 * ARCHITECTURE ROLE:
 *   Used by server.ts for GET /p/:sg26 and GET /share/compare/:token in both
 *   production and development modes.
 *
 * KEY ELEMENTS:
 *   - SocialMetaPayload
 *   - buildParcelSocialMeta
 *   - buildCompareSnapshotSocialMeta
 *   - injectSocialMetaIntoHtml
 *
 * DEPENDENCIES:
 *   - ./redaction
 *   - ./compareSnapshotStore (PublicCompareSnapshot)
 *   - ./parcelTeaserService (PublicParcelTeaser)
 *
 * DATA FLOW:
 *   Input: Base HTML template + PublicParcelTeaser or PublicCompareSnapshot
 *   Output: HTML document with route-specific OpenGraph & Twitter meta tags
 * ============================================================
 */

import { redactPublicText } from './redaction.js';
import type { PublicCompareSnapshot } from './compareSnapshotStore.js';
import type { PublicParcelTeaser } from './parcelTeaserService.js';

export interface SocialMetaPayload {
  title: string;
  description: string;
  canonicalUrl: string;
  imageUrl: string;
  ogType?: string;
}

const DEFAULT_ORIGIN = 'https://capewise.co.za';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function resolveOrigin(origin?: string): string {
  const trimmed = String(origin || '').trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_ORIGIN;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
  } catch {
    // fallback to canonical origin
  }
  return DEFAULT_ORIGIN;
}

export function buildParcelSocialMeta(
  sg26: string,
  teaser: PublicParcelTeaser | null,
  origin?: string,
): SocialMetaPayload {
  const base = resolveOrigin(origin);
  const safeId = encodeURIComponent(String(sg26 || '').trim());
  const canonicalUrl = `${base}/p/${safeId}`;
  const imageUrl = `${base}/capewise-banner.png`;

  if (!teaser) {
    const fallbackTitle = redactPublicText(`Parcel Scorecard (${sg26}) — CapeWise GIS`, 110);
    return {
      title: fallbackTitle,
      description:
        'Public read-only Cape Town parcel scorecard with verified cadastral zoning, extent, and indicative FY2025 municipal rates context.',
      canonicalUrl,
      imageUrl,
      ogType: 'article',
    };
  }

  const erfLabel = teaser.erfNumber ? `Erf ${teaser.erfNumber}` : teaser.sg26Code;
  const suburbLabel = teaser.suburb || 'Cape Town';
  const title = redactPublicText(`${erfLabel}, ${suburbLabel} — CapeWise Parcel Scorecard`, 110);

  const facts: string[] = [];
  if (teaser.extentM2 !== null) {
    facts.push(`${teaser.extentM2.toLocaleString('en-ZA')} m²`);
  }
  if (teaser.zoning) {
    facts.push(`Zoning: ${teaser.zoning}`);
  }
  if (teaser.indicativeRates?.summaryLine) {
    facts.push(teaser.indicativeRates.summaryLine);
  }
  const summary = facts.length > 0 ? `${facts.join(' · ')}. ` : '';
  const description = redactPublicText(
    `${summary}Public read-only Cape Town property scorecard on CapeWise. Order a sealed R199 Factual Snapshot or R450 Feasibility Dossier.`,
    220,
  );

  return {
    title,
    description,
    canonicalUrl,
    imageUrl,
    ogType: 'article',
  };
}

export function buildCompareSnapshotSocialMeta(
  token: string,
  snapshot: PublicCompareSnapshot | null,
  origin?: string,
): SocialMetaPayload {
  const base = resolveOrigin(origin);
  const safeToken = encodeURIComponent(String(token || '').trim());
  const canonicalUrl = `${base}/share/compare/${safeToken}`;
  const imageUrl = `${base}/capewise-banner.png`;

  if (!snapshot) {
    return {
      title: 'Shared Property Comparison — CapeWise GIS',
      description:
        'Read-only Cape Town property comparison snapshot with scenario weights, zoning rules, and verified public cadastral context.',
      canonicalUrl,
      imageUrl,
      ogType: 'article',
    };
  }

  const count = snapshot.items.length;
  const suburbs = Array.from(new Set(snapshot.items.map((item) => item.suburb).filter(Boolean))).slice(0, 3);
  const suburbContext = suburbs.length > 0 ? ` across ${suburbs.join(', ')}` : '';
  const title = redactPublicText(`${snapshot.title} — CapeWise Comparison Snapshot`, 110);
  const description = redactPublicText(
    `Compare ${count} Cape Town ${count === 1 ? 'site' : 'sites'}${suburbContext} with frozen scenario weights (Extent ${snapshot.weights.extent}, Affordability ${snapshot.weights.affordability}, Evidence ${snapshot.weights.evidence}).`,
    220,
  );

  return {
    title,
    description,
    canonicalUrl,
    imageUrl,
    ogType: 'article',
  };
}

/**
 * Replaces default landing title, description, canonical, OpenGraph, and
 * Twitter tags in index.html with route-specific, HTML-escaped metadata.
 */
export function injectSocialMetaIntoHtml(html: string, meta: SocialMetaPayload): string {
  const safeTitle = escapeHtml(redactPublicText(meta.title, 120));
  const safeDescription = escapeHtml(redactPublicText(meta.description, 240));
  const safeUrl = escapeHtml(meta.canonicalUrl);
  const safeImage = escapeHtml(meta.imageUrl);
  const safeType = escapeHtml(meta.ogType || 'article');

  let out = html;
  out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);
  out = out.replace(
    /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="description" content="${safeDescription}" />`,
  );
  out = out.replace(
    /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i,
    `<link rel="canonical" href="${safeUrl}" />`,
  );
  out = out.replace(
    /<meta\s+property="og:type"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:type" content="${safeType}" />`,
  );
  out = out.replace(
    /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:url" content="${safeUrl}" />`,
  );
  out = out.replace(
    /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:title" content="${safeTitle}" />`,
  );
  out = out.replace(
    /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:description" content="${safeDescription}" />`,
  );
  out = out.replace(
    /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:image" content="${safeImage}" />`,
  );
  out = out.replace(
    /<meta\s+name="twitter:url"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="twitter:url" content="${safeUrl}" />`,
  );
  out = out.replace(
    /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="twitter:title" content="${safeTitle}" />`,
  );
  out = out.replace(
    /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="twitter:description" content="${safeDescription}" />`,
  );
  out = out.replace(
    /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="twitter:image" content="${safeImage}" />`,
  );

  return out;
}
