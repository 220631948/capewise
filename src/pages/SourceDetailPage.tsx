/**
 * ============================================================
 * FILE: src/pages/SourceDetailPage.tsx
 * PURPOSE:
 *   Detail view for a single spatial data source in the CapeWise catalog.
 *   Resolves the sourceId route param, loads the source record via
 *   getSourceById, and renders its metadata with a back link to /sources.
 *
 * RESPONSIBILITIES:
 *   - Parse sourceId from the route and load the source record
 *   - Render source metadata (title, description, layer info)
 *   - Provide navigation back to the source catalog
 *
 * ARCHITECTURE ROLE:
 *   Catalog detail route ('/sources/:sourceId'); read-only presentation of a
 *   single source entry.
 *
 * KEY ELEMENTS:
 *   - SourceDetailPage (exported component)
 *   - getSourceById helper, loading and empty states
 *
 * DEPENDENCIES:
 *   - react, react-router (useParams, useNavigate, Link)
 *   - @/hooks/useSourceCatalog or @/lib/sourceCatalog (getSourceById)
 *
 * DATA FLOW:
 *   Input:
 *     sourceId route param
 *   Output:
 *     rendered source detail; back navigation to /sources
 *
 * CHANGE NOTES:
 *   - 2026-10-09 (OPT-056 / PERF-026, CLS on /sources/:id — closes the branch the 2026-10-08 fix below
 *     left open): the in-flight placeholder and the settled not-found state now render into ONE reserved
 *     shell (the `min-h-screen` box the not-found branch already owned), so the placeholder can no longer
 *     change `<main>`'s height. Measured on the docs fixture `/sources/C0160000000000` (an id NOT in the
 *     synchronous seed; pristine-HEAD build on :4221 vs patched build on :4222, same Playwright/Chrome
 *     harness, 16 s settle, `.qa/opt056/before-docsfixture-settle16.json` / `after-docsfixture-final.json`):
 *     BEFORE session CLS **0.19352 mobile / 0.05937 desktop**, made of two `footer` entries of 0.0964 each —
 *     (a) +308 ms the not-found shell (main 915, footer top 1,057) was replaced by the 116 px `div.p-12`
 *     (main 551.4, footer top 693.4) = footer up 363.6 px into the viewport, and (b) +7,284 ms the failed
 *     catalogue read ("[SafeFirestore] Unauthenticated. Blocked getDocs") flipped it back = footer down
 *     363.6 px out again. AFTER (3 agreeing runs, `.qa/opt056/after-docsfixture-run{1,2,3}.json`):
 *     **0.00476-0.00485 mobile / 0.00116-0.00124 desktop** and `footer` appears in NO shift source; what
 *     remains is the inner block re-centring inside the unchanged shell (0.00225 / 0.00193).
 *     Same protocol on the seeded fixture `/sources/cct_open_data_portal`: 0.00052/0.00036 before →
 *     0.00052/0.00032 after (detail content byte-identical: h1 "City of Cape Town Open Data Portal",
 *     innerText 1,028, 11 links), i.e. the 2026-10-08 branch is not regressed. The claim in the note below
 *     that "no min-h reservation can help" was true of the DETAIL branch (content-driven 1,723.5 px) and is
 *     superseded for this branch, whose settled height is exactly 100 vh. The 0.243 headline was also
 *     re-derived locally: rebuilding `b5691cd^` and probing the seeded fixture yields TWO `footer` entries of
 *     0.24262 = session CLS 0.48582 mobile / 0.15026 desktop (`.qa/opt056/before-prefix-seeded-settle16.json`),
 *     so the 0.24319 in `.qa/ab42-attrib.json` was a 6 s window that closed before the read settled; that build
 *     is what the `!source` gate below removed, and it measures 0.00052 on HEAD.
 *   - 2026-10-09 (same change, a11y found by the gate, not by inspection): the placeholder's
 *     `text-surface-500` measured 4.24:1 against the shell's `bg-surface-950` (rgb(2,6,23)) at 14 px — under
 *     AA 1.4.3 — so it is now `text-surface-400` (7.87:1); both themes resolve identically here because
 *     `.public-editorial` re-pins the scale. The not-found heading moved h2 → h1: the route had no level-one
 *     heading in its empty state (`page-has-heading-one`, axe best-practice, A11Y-012 class). `a11y-assert
 *     --forbid all` at the settled state now exits 0 (0 nodes, both viewports, both fixtures); at the default
 *     2500 ms settle it still exits 1 on `page-has-heading-one` only, because no heading exists while the
 *     record name is unknown — that node is unchanged from HEAD (which failed 2 rules there).
 *   - 2026-10-08 (OPT-056 / PERF-026, CLS on /sources/:id): the loading branch is now gated on
 *     `isLoading && !source`. Measured cause (node-identity rAF attribution, .qa/ab42-attrib.json): this page
 *     paints the FULL detail view first (`useSourceCatalog` seeds `sources` with VERIFIED_SOURCES synchronously
 *     and `isLoading` starts false), then a post-paint effect flips `isLoading` true and this 116px box
 *     (`div.p-12`, the only rendered `<main>` child) replaced the already-painted page for ~30 ms. On
 *     412x915 `<main>` (PublicLayout.tsx:138 `flex-1 flex flex-col`) collapsed 1,723.5 -> 551.4 px and the
 *     footer (PublicLayout.tsx:142) jumped 1,865.5 -> 693.4 px; on 1440x900, 1,261.3 -> 666 px and
 *     1,342.3 -> 747 px. Chrome scores that because the footer crosses from below-the-fold (unpainted) into
 *     view: one entry of 0.24262 (mobile) / 0.07028 (desktop) = the whole page CLS 0.24319 / 0.07057.
 *     There is no inner scroll container (footer scrollable-ancestor chain = []), so no `min-h` reservation
 *     on this box can help — the loaded height is content-driven (1,723.5 px mobile vs 1,261.3 px desktop).
 *     Nothing is removed or hidden: an unresolved record during an in-flight fetch still renders this
 *     `role="status"` box, and the not-found state is unchanged.
 *   - No leading directive; header inserted at top of file
 *   - 2026-09-04 UI/UX: loading state exposes role=status for assistive tech.
 *   - 2026-12-28: Aligned non-verified DataStatusBanner copy, gated non-ingestion
 *     limitation bullet by verificationStatus, and added Open on Map CTA for
 *     verified-integration sources linking to /app/map?layers=... (or /app/map).
 *
 * AI AGENT NOTES:
 *   - Handles the not-found case with a graceful empty state
 *   - Any transient state on this route must render INSIDE the reserved `min-h-screen` shell above:
 *     a placeholder outside it re-creates the measured 363.6 px footer shift (PERF-026).
 *   - Do not hoist `isLoading` into a full-page skeleton: the not-found terminal is 100 vh while the
 *     detail terminal is content-driven (1,723.5 px mobile / 1,261.3 px desktop), so reserving the
 *     detail height would move the footer on the anonymous path instead.
 * ============================================================
 */
import React from 'react';
import { Link, useParams, useNavigate } from 'react-router';
import { ArrowLeft, ExternalLink, ShieldCheck, Database, Calendar, Map } from 'lucide-react';
import { useSourceCatalog } from '@/hooks/useSourceCatalog';
import { Button, SourceBadge, DataFreshnessPill } from '@/components/ui';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';

import { useRouteMeta } from '@/hooks/useRouteMeta';
export const SourceDetailPage = () => {
   const { sourceId } = useParams<{ sourceId: string }>();
   const navigate = useNavigate();
   const { getSourceById, isLoading } = useSourceCatalog();

   const source = sourceId ? getSourceById(sourceId) : null;
   useRouteMeta({
      title: source ? `${source.name} — CapeWise spatial data source` : 'Spatial data source — CapeWise GIS',
      description:
         source?.purposeDesc ??
         'Provenance, refresh status and metadata for a Cape Town spatial dataset in the CapeWise catalogue.',
   });

   // OPT-056: the in-flight placeholder and the settled not-found state render into ONE reserved
   // shell, so <main> keeps its height across the swap and the footer never moves. See CHANGE NOTES.
   if (!source) {
      return (
         <div className="bg-surface-950 min-h-screen pt-20 pb-12 flex items-center justify-center text-surface-100">
            {isLoading ? (
               <div className="text-center text-surface-400 font-mono" role="status" aria-label="Loading source metadata">Loading source metadata…</div>
            ) : (
               <div className="text-center space-y-4">
                  <h1 className="text-2xl font-semibold text-white">Source not found</h1>
                  <Button variant="secondary" onClick={() => navigate('/sources')}>Return to Catalog</Button>
               </div>
            )}
         </div>
      );
   }

   const isVerified = source.verificationStatus === 'verified-integration';
   const isPending = source.verificationStatus === 'pending-integration';
   const validLayerIds = Array.isArray(source.mapLayerIds)
      ? source.mapLayerIds.map((id) => id.trim()).filter(Boolean)
      : [];
   const mapHref =
      validLayerIds.length > 0
         ? `/app/map?layers=${validLayerIds.map((id) => encodeURIComponent(id)).join(',')}`
         : '/app/map';

   return (
      <div className="bg-surface-950 min-h-full text-surface-100 pb-24">
         <div className="bg-surface-900/60 border-b border-surface-800/80 py-12 px-8 backdrop-blur-xl">
            <div className="max-w-4xl mx-auto">
               <Button variant="ghost" size="sm" onClick={() => navigate('/sources')} className="mb-6 -ml-3 text-surface-400 hover:text-white">
                  <ArrowLeft className="h-4 w-4 mr-1.5" /> Back to Catalog
               </Button>
               
               <div className="flex flex-col md:flex-row gap-6 justify-between items-start">
                  <div className="space-y-4 flex-1">
                     <SourceBadge source={source} className="mb-2" />
                     <h1 className="text-3xl md:text-4xl font-bold text-white tracking-tight">{source.name}</h1>
                     <p className="text-surface-300 text-lg font-light leading-relaxed">{source.purposeDesc}</p>
                     
                     <div className="pt-2 flex flex-wrap items-center gap-4">
                        <DataFreshnessPill isLive={isVerified} status={source.verificationStatus} />
                        {isVerified && (
                           <Link
                              to={mapHref}
                              className="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-lg bg-primary-600 hover:bg-primary-500 text-surface-50 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                           >
                              <Map className="h-4 w-4" aria-hidden="true" />
                              Open on Map
                           </Link>
                        )}
                        <a href={source.websiteUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-state-error hover:text-state-error font-medium flex items-center gap-1.5 transition-colors">
                           Official Documentation <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                     </div>
                  </div>
               </div>
            </div>
         </div>

         <div className="max-w-4xl mx-auto px-8 py-12 space-y-10">
            {isVerified ? (
              <DataStatusBanner 
                variant="success" 
                title="System Status" 
                description="Verified sources are live. Application is performing normally." 
              />
            ) : isPending ? (
              <DataStatusBanner
                variant="warning"
                title="Pending Integration"
                description="This source is pending commercial or technical integration and does not currently stream live records to the map."
              />
            ) : (
              <DataStatusBanner
                variant="warning"
                title="Metadata Only"
                description="This entry is tracked for provenance and reference only. Live records are not ingested into the interactive map."
              />
            )}
            
            <section className="bg-surface-900/40 p-8 rounded-2xl border border-surface-800/80 backdrop-blur-md">
               <h2 className="text-lg font-semibold text-white mb-6">Source Metadata Overview</h2>
               <div className="grid grid-cols-1 md:grid-cols-2 gap-y-8 gap-x-12">
                  <div className="space-y-1.5">
                     <div className="text-xs font-bold uppercase tracking-widest text-surface-300 flex items-center gap-1.5 font-mono"><Database className="h-3.5 w-3.5 text-state-error" /> Category</div>
                     <div className="font-medium text-surface-100 capitalize">{source.category}</div>
                  </div>
                  <div className="space-y-1.5">
                     <div className="text-xs font-bold uppercase tracking-widest text-surface-300 flex items-center gap-1.5 font-mono"><Map className="h-3.5 w-3.5 text-primary-400" /> Coverage</div>
                     <div className="font-medium text-surface-100">{source.coverage}</div>
                  </div>
                  <div className="space-y-1.5">
                     <div className="text-xs font-bold uppercase tracking-widest text-surface-300 flex items-center gap-1.5 font-mono"><ShieldCheck className="h-3.5 w-3.5 text-state-success" /> Quality Assurance</div>
                     <div className="font-medium text-surface-100">{source.qualityBadge}</div>
                  </div>
                  <div className="space-y-1.5">
                     <div className="text-xs font-bold uppercase tracking-widest text-surface-300 flex items-center gap-1.5 font-mono"><Calendar className="h-3.5 w-3.5 text-primary-400" /> Licensing</div>
                     <div className="font-medium text-surface-100 leading-relaxed font-light">{source.licenseNote}</div>
                  </div>
                  <div className="space-y-1.5">
                     <div className="text-xs font-bold uppercase tracking-widest text-surface-300 flex items-center gap-1.5 font-mono"><ShieldCheck className="h-3.5 w-3.5 text-state-error" /> Verification Status</div>
                     <div className="font-medium text-surface-100">
                        {source.verificationStatus === 'verified-integration' ? 'Live System Integration' : 
                         source.verificationStatus === 'pending-integration' ? 'Pending System Integration' : 'Metadata Only'}
                     </div>
                  </div>
               </div>
            </section>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
               <section className="p-8 bg-state-success/20 border border-state-success/20 rounded-2xl space-y-4">
                  <h3 className="font-semibold text-state-success flex items-center gap-2">
                     <div className="w-1.5 h-1.5 rounded-full bg-state-success" />
                     What this source powers
                  </h3>
                  <ul className="text-sm text-surface-200 space-y-3 list-disc list-inside leading-relaxed font-light">
                     {source.category === 'zoning' && <li>Determine zoning restrictions (e.g. SR1, GR2)</li>}
                     {source.category === 'cadastre' && <li>Verify exact property bounding coordinates</li>}
                     {source.category === 'cadastre' && <li>Link Allotment Areas to ERF Numbers</li>}
                     {source.category === 'registry' && <li>Identify historical ownership trails</li>}
                     {source.category === 'market' && <li>Baseline property valuations for the area</li>}
                     {source.category === 'contextual' && <li>Overlay topographic maps and roads</li>}
                     <li>Provide verifiable IDs for workspace references</li>
                  </ul>
               </section>

               <section className="p-8 bg-state-warning/20 border border-state-warning/20 rounded-2xl space-y-4">
                  <h3 className="font-semibold text-state-warning flex items-center gap-2">
                     <div className="w-1.5 h-1.5 rounded-full bg-state-warning" />
                     What it does NOT provide
                  </h3>
                  <ul className="text-sm text-surface-200 space-y-3 list-disc list-inside leading-relaxed font-light">
                     {!isVerified && (
                        <li>
                           {isPending
                              ? 'Pending integration — live records are not yet ingested into the map workspace.'
                              : 'Metadata-only catalog entry — live records are not ingested into the map workspace.'}
                        </li>
                     )}
                     <li>We do not estimate boundaries that are missing here.</li>
                     <li>We do not clean dirty official title deeds dynamically.</li>
                     <li>All analytical outputs require final legal cross-checking.</li>
                  </ul>
               </section>
            </div>
         </div>
      </div>
   );
};
