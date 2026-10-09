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
 *
 * AI AGENT NOTES:
 *   - Handles the not-found case with a graceful empty state
 * ============================================================
 */
import React from 'react';
import { useParams, useNavigate } from 'react-router';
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

   if (isLoading && !source) return <div className="p-12 text-center text-surface-500 font-mono" role="status" aria-label="Loading source metadata">Loading source metadata…</div>;

   if (!source) {
      return (
         <div className="bg-surface-950 min-h-screen pt-20 pb-12 flex items-center justify-center text-surface-100">
            <div className="text-center space-y-4">
               <h2 className="text-2xl font-semibold text-white">Source not found</h2>
               <Button variant="secondary" onClick={() => navigate('/sources')}>Return to Catalog</Button>
            </div>
         </div>
      );
   }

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
                     
                     <div className="pt-2 flex items-center gap-4">
                        <DataFreshnessPill isLive={source.verificationStatus === 'verified-integration'} status={source.verificationStatus} />
                        <a href={source.websiteUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-rose-400 hover:text-rose-300 font-medium flex items-center gap-1.5 transition-colors">
                           Official Documentation <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                     </div>
                  </div>
               </div>
            </div>
         </div>

         <div className="max-w-4xl mx-auto px-8 py-12 space-y-10">
            {source.verificationStatus === 'verified-integration' ? (
              <DataStatusBanner 
                variant="success" 
                title="System Status" 
                description="Verified sources are live. Application is performing normally." 
              />
            ) : (
              <DataStatusBanner variant="warning" />
            )}
            
            <section className="bg-surface-900/40 p-8 rounded-2xl border border-surface-800/80 backdrop-blur-md">
               <h2 className="text-lg font-semibold text-white mb-6">Source Metadata Overview</h2>
               <div className="grid grid-cols-1 md:grid-cols-2 gap-y-8 gap-x-12">
                  <div className="space-y-1.5">
                     <div className="text-xs font-bold uppercase tracking-widest text-surface-300 flex items-center gap-1.5 font-mono"><Database className="h-3.5 w-3.5 text-rose-500" /> Category</div>
                     <div className="font-medium text-surface-100 capitalize">{source.category}</div>
                  </div>
                  <div className="space-y-1.5">
                     <div className="text-xs font-bold uppercase tracking-widest text-surface-300 flex items-center gap-1.5 font-mono"><Map className="h-3.5 w-3.5 text-cyan-400" /> Coverage</div>
                     <div className="font-medium text-surface-100">{source.coverage}</div>
                  </div>
                  <div className="space-y-1.5">
                     <div className="text-xs font-bold uppercase tracking-widest text-surface-300 flex items-center gap-1.5 font-mono"><ShieldCheck className="h-3.5 w-3.5 text-emerald-400" /> Quality Assurance</div>
                     <div className="font-medium text-surface-100">{source.qualityBadge}</div>
                  </div>
                  <div className="space-y-1.5">
                     <div className="text-xs font-bold uppercase tracking-widest text-surface-300 flex items-center gap-1.5 font-mono"><Calendar className="h-3.5 w-3.5 text-purple-400" /> Licensing</div>
                     <div className="font-medium text-surface-100 leading-relaxed font-light">{source.licenseNote}</div>
                  </div>
                  <div className="space-y-1.5">
                     <div className="text-xs font-bold uppercase tracking-widest text-surface-300 flex items-center gap-1.5 font-mono"><ShieldCheck className="h-3.5 w-3.5 text-rose-500" /> Verification Status</div>
                     <div className="font-medium text-surface-100">
                        {source.verificationStatus === 'verified-integration' ? 'Live System Integration' : 
                         source.verificationStatus === 'pending-integration' ? 'Pending System Integration' : 'Metadata Only'}
                     </div>
                  </div>
               </div>
            </section>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
               <section className="p-8 bg-emerald-950/20 border border-emerald-500/20 rounded-2xl space-y-4">
                  <h3 className="font-semibold text-emerald-300 flex items-center gap-2">
                     <div className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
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

               <section className="p-8 bg-amber-950/20 border border-amber-500/20 rounded-2xl space-y-4">
                  <h3 className="font-semibold text-amber-300 flex items-center gap-2">
                     <div className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                     What it does NOT provide
                  </h3>
                  <ul className="text-sm text-surface-200 space-y-3 list-disc list-inside leading-relaxed font-light">
                     <li>Currently ingests 0 live records.</li>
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
