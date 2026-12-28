/**
 * ============================================================
 * FILE: src/utils/publicShareLinks.ts
 * PURPOSE:
 *   Pure URL and embed snippet builders for public parcel scorecards
 *   (/p/:sg26), read-only comparison snapshots (/share/compare/:token),
 *   and estate agency badge embeds (/embed/parcel/:sg26).
 *
 * RESPONSIBILITIES:
 *   - Sanitize SG26 / parcel identifiers and snapshot tokens for URL paths
 *   - Build canonical public scorecard, compare snapshot, and embed URLs
 *   - Generate safe, copy-ready <iframe> and <script> embed snippets
 *
 * ARCHITECTURE ROLE:
 *   Shared client/server utility consumed by ParcelDetailPage, ComparePage,
 *   PublicParcelScorecardPage, EmbedParcelBadgePage, and unit tests.
 *
 * KEY ELEMENTS:
 *   - sanitizePublicParcelId
 *   - buildPublicParcelScorecardUrl
 *   - buildPublicCompareSnapshotUrl
 *   - buildEmbedParcelBadgeUrl
 *   - buildEmbedIframeSnippet
 *   - buildEmbedScriptSnippet
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript utility)
 *
 * DATA FLOW:
 *   Input: origin URL, parcel SG26 / erf identifier, or snapshot token
 *   Output: normalized URLs and HTML embed snippets
 * ============================================================
 */

const SAFE_SEGMENT_RE = /[^A-Za-z0-9_-]/g;

function normalizeOrigin(origin: string): string {
  const trimmed = String(origin || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
  } catch {
    // Fall through to empty origin when invalid
  }
  return '';
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function sanitizePublicParcelId(rawId: string): string {
  return String(rawId || '')
    .trim()
    .replace(SAFE_SEGMENT_RE, '')
    .slice(0, 40);
}

export function sanitizeShareToken(rawToken: string): string {
  return String(rawToken || '')
    .trim()
    .replace(SAFE_SEGMENT_RE, '')
    .slice(0, 64);
}

export function buildPublicParcelScorecardUrl(origin: string, sg26: string): string {
  const safeId = sanitizePublicParcelId(sg26);
  const path = `/p/${encodeURIComponent(safeId)}`;
  const normalizedOrigin = normalizeOrigin(origin);
  return normalizedOrigin ? `${normalizedOrigin}${path}` : path;
}

export function buildPublicCompareSnapshotUrl(origin: string, token: string): string {
  const safeToken = sanitizeShareToken(token);
  const path = `/share/compare/${encodeURIComponent(safeToken)}`;
  const normalizedOrigin = normalizeOrigin(origin);
  return normalizedOrigin ? `${normalizedOrigin}${path}` : path;
}

export function buildEmbedParcelBadgeUrl(origin: string, sg26: string): string {
  const safeId = sanitizePublicParcelId(sg26);
  const path = `/embed/parcel/${encodeURIComponent(safeId)}`;
  const normalizedOrigin = normalizeOrigin(origin);
  return normalizedOrigin ? `${normalizedOrigin}${path}` : path;
}

export function buildEmbedIframeSnippet(
  origin: string,
  sg26: string,
  options?: { width?: string; height?: number; title?: string },
): string {
  const embedUrl = buildEmbedParcelBadgeUrl(origin, sg26);
  const width = options?.width ?? '100%';
  const height = Number.isFinite(options?.height) ? Math.max(200, Math.min(640, Math.round(options!.height!))) : 280;
  const title = escapeHtmlAttr(options?.title || 'CapeWise Erf & Rates Badge');
  return `<iframe src="${escapeHtmlAttr(embedUrl)}" title="${title}" width="${escapeHtmlAttr(width)}" height="${height}" style="border:0;max-width:440px;border-radius:12px;overflow:hidden;" loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
}

const EMBED_BADGE_BOOTSTRAP_SCRIPT =
  '<script>(function(){var s=document.currentScript;var d=s&&s.previousElementSibling;if(!d||!d.dataset||!d.dataset.capewiseSrc)return;var f=document.createElement("iframe");f.src=d.dataset.capewiseSrc;f.title="CapeWise Erf & Rates Badge";f.width="100%";f.height="280";f.loading="lazy";f.referrerPolicy="strict-origin-when-cross-origin";f.style.border="0";f.style.maxWidth="440px";f.style.borderRadius="12px";d.appendChild(f);})();</script>';

export function buildEmbedScriptSnippet(origin: string, sg26: string): string {
  const safeId = sanitizePublicParcelId(sg26);
  const embedUrl = buildEmbedParcelBadgeUrl(origin, safeId);
  const containerId = `capewise-badge-${safeId.toLowerCase() || 'parcel'}`;
  return [
    `<div id="${escapeHtmlAttr(containerId)}" data-capewise-parcel="${escapeHtmlAttr(safeId)}" data-capewise-src="${escapeHtmlAttr(embedUrl)}"></div>`,
    EMBED_BADGE_BOOTSTRAP_SCRIPT,
  ].join('\n');
}
