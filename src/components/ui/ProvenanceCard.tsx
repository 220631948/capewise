/**
 * ============================================================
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
 *
 * AI AGENT NOTES:
 *   - Sync integration labels with SourceBadge/DataStatusBanner semantics
 * ============================================================
 */
import React from 'react';
import { ExternalLink, ShieldCheck, Database, Calendar } from 'lucide-react';
import { Card } from './Card';
import { SourceRecord } from '@/hooks/useSourceCatalog';
import { SourceBadge } from './SourceBadge';
import { DataStatusBanner } from './DataStatusBanner';

interface ProvenanceCardProps {
  source: SourceRecord;
  className?: string;
  isLive?: boolean;
}

export const ProvenanceCard: React.FC<ProvenanceCardProps> = ({ source, className, isLive = false }) => {
  const getIntegrationLabel = () => {
    if (isLive) return 'Currently Active';
    if (source.verificationStatus === 'verified-integration') return 'Verified System Integration';
    if (source.verificationStatus === 'pending-integration') return 'Pending System Integration';
    if (source.verificationStatus === 'metadata-only') return 'Metadata Only / Registry';
    return 'Pending System Integration';
  };

  const getStatusBanner = () => {
    if (isLive) return <DataStatusBanner variant="success" />;
    if (source.verificationStatus === 'verified-integration') return <DataStatusBanner variant="info" title="System Status" description="Verified sources are live. Application is performing normally." />;
    return <DataStatusBanner variant="warning" />;
  };

  return (
    <Card className={`overflow-hidden border border-surface-800/80 bg-surface-900/40 hover:bg-surface-900/75 hover:border-rose-500/40 transition-all duration-300 backdrop-blur-md shadow-[0_4px_25px_rgba(0,0,0,0.35)] ${className}`}>
      <div className="p-5 bg-surface-900/80 border-b border-surface-800/60 flex items-start justify-between">
        <div>
          <h3 className="font-semibold text-white text-base flex items-center gap-2">
             {source.name}
             <SourceBadge source={source} showIcon={false} />
          </h3>
          <a 
            href={source.websiteUrl} 
            target="_blank" 
            rel="noopener noreferrer" 
            onClick={(e) => e.stopPropagation()} 
            className="text-xs text-rose-300 hover:text-rose-200 font-medium inline-flex min-h-[28px] items-center gap-1.5 mt-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] rounded"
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
             <ShieldCheck className="h-4 w-4 text-emerald-400 mt-0.5 shrink-0" />
             <div>
                 <p className="text-[10px] font-bold text-surface-300 uppercase tracking-wider mb-0.5 font-mono">Quality / License</p>
                 <p className="text-sm text-surface-100 font-light">{source.qualityBadge} &middot; {source.licenseNote}</p>
             </div>
          </div>
          
          <div className="flex items-start gap-3">
             <Database className="h-4 w-4 text-cyan-400 mt-0.5 shrink-0" />
             <div>
                 <p className="text-[10px] font-bold text-surface-300 uppercase tracking-wider mb-0.5 font-mono">Coverage / Category</p>
                 <p className="text-sm text-surface-100 font-light truncate">{source.coverage} &middot; {source.category}</p>
             </div>
          </div>
          
          <div className="flex items-start gap-3">
             <Calendar className="h-4 w-4 text-purple-400 mt-0.5 shrink-0" />
             <div>
                 <p className="text-[10px] font-bold text-surface-300 uppercase tracking-wider mb-0.5 font-mono">Verification Status</p>
                 <p className="text-sm text-surface-100 font-light">{getIntegrationLabel()}</p>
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
