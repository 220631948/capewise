/** * ============================================================
 * FILE: src/components/ui/ProvenanceCard.tsx
 * PURPOSE:
 *   Card that presents a data source's provenance: quality/license,
 *   coverage/category, verification status, and purpose description,
 *   with a live-status banner and link to the source website.
 *
 * RESPONSIBILITIES:
 *   - Render source metadata (name, website link, quality, coverage, status)
 *   - Derive integration labels from verificationStatus / isLive
 *   - Embed a DataStatusBanner appropriate to the source state
 *
 * ARCHITECTURE ROLE:
 *   Source-registry UI surface; displays SourceRecord data.
 *
 * KEY ELEMENTS:
 *   - ProvenanceCard component
 *   - ProvenanceCardProps interface (source: SourceRecord, className, isLive)
 *
 * DEPENDENCIES:
 *   - @/hooks/useSourceCatalog (SourceRecord type)
 *   - ./Card, ./SourceBadge, ./DataStatusBanner
 *   - lucide-react (ExternalLink, ShieldCheck, Database, Calendar)
 *
 * DATA FLOW:
 *   Input:
 *     SourceRecord + isLive flag
 *   Output:
 *     Rendered provenance card with status banner
 *
 * CHANGE NOTES:
 *   - Website link opens in a new tab with rel noopener
 *   - 2026-11-07: Replaced raw colors with sanctioned design tokens:
 *     text-white → text-surface-50, text-rose-300/rose-200 →
 *     text-primary-600/dark:text-primary-400 with hover:underline,
 *     text-emerald-400 → text-state-success, text-cyan-400 →
 *     text-state-info, text-purple-400 → text-state-info,
 *     hover:border-rose-500/40 → hover:border-primary-400/40,
 *     shadow-[...rgba(0,0,0,0.35)] → shadow-elevation-3. All colors now
 *     come from primary-*, surface-*, and state-* tokens only.
 *   - 2026-12-26 WCAG 1.4.10: Added min-w-0 flex-1 to header and metadata flex
 *     children, flex-wrap on heading, and replaced truncate with break-words on
 *     Coverage / Category so metadata reflows cleanly at 320px and 1280px.
 *   - 2026-12-28: Aligned getStatusBanner and getIntegrationLabel with explicit
 *     status-specific title/description props for verified-integration,
 *     pending-integration, and metadata-only records.
 *
 * AI AGENT NOTES:
 *   - Sync integration labels with SourceBadge/DataStatusBanner semantics
 * ============================================================
 */
import React from 'react';
import { Link } from 'react-router';
import { ExternalLink, ShieldCheck, Database, Calendar } from 'lucide-react';
import { Card } from './Card';
import { SourceRecord } from '@/hooks/useSourceCatalog';
import { SourceBadge } from './SourceBadge';
import { DataStatusBanner } from './DataStatusBanner';

interface ProvenanceCardProps {
  source: SourceRecord;
  className?: string;
  isLive?: boolean;
  detailTo?: string;
}

export const ProvenanceCard: React.FC<ProvenanceCardProps> = ({ source, className, isLive = false, detailTo }) => {
  const getIntegrationLabel = () => {
    if (isLive) return 'Currently Active';
    if (source.verificationStatus === 'verified-integration') return 'Verified System Integration';
    if (source.verificationStatus === 'pending-integration') return 'Pending System Integration';
    return 'Metadata Only / Registry';
  };

  const getStatusBanner = () => {
    if (isLive) {
      return (
        <DataStatusBanner
          variant="success"
          title="Live Integration"
          description="Verified live source connected to the interactive map."
        />
      );
    }
    if (source.verificationStatus === 'verified-integration') {
      return (
        <DataStatusBanner
          variant="info"
          title="Verified Integration"
          description="Verified source available for live map queries."
        />
      );
    }
    if (source.verificationStatus === 'pending-integration') {
      return (
        <DataStatusBanner
          variant="warning"
          title="Pending Integration"
          description="Integration is pending commercial or technical onboarding. Live map records are not yet ingested."
        />
      );
    }
    return (
      <DataStatusBanner
        variant="warning"
        title="Metadata Only"
        description="Catalog reference only. Live records are not ingested into the interactive map."
      />
    );
  };

  return (
    <Card className={`relative overflow-hidden border border-surface-800/80 bg-surface-900/40 hover:bg-surface-900/75 hover:border-primary-400/40 transition-all duration-300 backdrop-blur-md shadow-elevation-3 focus-within:ring-2 focus-within:ring-focus-ring ${className}`}>
      <div className="p-5 bg-surface-900/80 border-b border-surface-800/60 flex items-start justify-between">
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-surface-50 text-base flex flex-wrap items-center gap-2">
             {detailTo ? (
               <Link
                 to={detailTo}
                 className="after:absolute after:inset-0 focus-visible:outline-none hover:underline"
               >
                 {source.name}
               </Link>
             ) : (
               source.name
             )}
             <SourceBadge source={source} showIcon={false} />
          </h3>
          <a 
            href={source.websiteUrl} 
            target="_blank" 
            rel="noopener noreferrer" 
            className="relative z-10 text-xs text-primary-600 dark:text-primary-400 hover:underline font-medium inline-flex min-h-[28px] items-center gap-1.5 mt-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] rounded"
          >
             <ExternalLink className="h-3.5 w-3.5" />
             Visit Source Website
          </a>
        </div>
      </div>
      
      <div className="p-5 space-y-5">
        {getStatusBanner()}
  
        <div className="space-y-4">
          <div className="flex items-start gap-3">
             <ShieldCheck className="h-4 w-4 text-state-success mt-0.5 shrink-0" />
             <div className="min-w-0 flex-1">
                 <p className="text-[10px] font-bold text-surface-300 uppercase tracking-wider mb-0.5 font-mono">Quality / License</p>
                 <p className="text-sm text-surface-100 font-light break-words">{source.qualityBadge} &middot; {source.licenseNote}</p>
             </div>
          </div>
          
          <div className="flex items-start gap-3">
             <Database className="h-4 w-4 text-state-info mt-0.5 shrink-0" />
             <div className="min-w-0 flex-1">
                 <p className="text-[10px] font-bold text-surface-300 uppercase tracking-wider mb-0.5 font-mono">Coverage / Category</p>
                 <p className="text-sm text-surface-100 font-light break-words">{source.coverage} &middot; {source.category}</p>
             </div>
          </div>
          
          <div className="flex items-start gap-3">
             <Calendar className="h-4 w-4 text-state-info mt-0.5 shrink-0" />
             <div className="min-w-0 flex-1">
                 <p className="text-[10px] font-bold text-surface-300 uppercase tracking-wider mb-0.5 font-mono">Verification Status</p>
                 <p className="text-sm text-surface-100 font-light break-words">{getIntegrationLabel()}</p>
             </div>
          </div>
        </div>
        
        <div className="pt-4 border-t border-surface-800/80">
            <p className="text-xs text-surface-200 leading-relaxed italic font-light">{source.purposeDesc}</p>
        </div>
      </div>
    </Card>
  );
};
