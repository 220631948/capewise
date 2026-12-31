/**
 * ============================================================
 * FILE: src/components/map/openData/CustomFeedTab.tsx
 * PURPOSE:
 *   The custom GeoJSON / OGC feed ingester tab for the Open Data
 *   Explorer modal. Validates remote feeds and adds them to the map.
 *
 * RESPONSIBILITIES:
 *   - Render URL and title input fields
 *   - Validate and parse the remote GeoJSON feed
 *   - Show validation results and add-to-map / spreadsheet actions
 *
 * ARCHITECTURE ROLE:
 *   Presentational tab component. All feed state and handlers live in
 *   the modal shell; this component only renders.
 *
 * KEY ELEMENTS:
 *   - CustomFeedTab
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (DiscoveredGeospatialLayer)
 *   - @/types/openData (OpenDatasetFeaturePayload)
 *   - lucide-react icons (FileCode, Loader2, ShieldCheck, CheckCircle2, Layers, TableIcon)
 *   - motion/react (motion)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: feed URL/title state, validation results, handlers
 *   Output: custom feed ingester markup
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Migrated GeoJSON Endpoint URL to FormField with required,
 *     aria-required="true", and aria-hidden asterisk.
 *   - 2026-11-17: Extracted verbatim from OpenDataPortalExplorerModal.
 *     Markup and classes unchanged; receives shared state as flat props.
 *
 * AI AGENT NOTES:
 *   - onOpenInSpreadsheet + onClose are wired together in the inline
 *     spreadsheet button; keep them as separate flat props
 * ============================================================
 */
import React from 'react';
import { motion } from 'motion/react';
import {
  FileCode,
  Loader2,
  ShieldCheck,
  CheckCircle2,
  Layers,
  TableIcon,
} from 'lucide-react';
import type { DiscoveredGeospatialLayer } from '@/types/geospatialProvider';
import type { OpenDatasetFeaturePayload } from '@/types/openData';
import { FormField } from '@/components/ui/FormField';

export interface CustomFeedTabProps {
  customFeedUrl: string;
  setCustomFeedUrl: (value: string) => void;
  customFeedTitle: string;
  setCustomFeedTitle: (value: string) => void;
  isValidatingCustomFeed: boolean;
  handleValidateCustomFeed: () => void | Promise<void>;
  validatedCustomLayer: DiscoveredGeospatialLayer | null;
  validatedCustomPayload: OpenDatasetFeaturePayload | null;
  handleAddCustomLayerToMap: () => void;
  onOpenInSpreadsheet: (layer: DiscoveredGeospatialLayer, payload: OpenDatasetFeaturePayload) => void;
  onClose: () => void;
}

export const CustomFeedTab: React.FC<CustomFeedTabProps> = ({
  customFeedUrl,
  setCustomFeedUrl,
  customFeedTitle,
  setCustomFeedTitle,
  isValidatingCustomFeed,
  handleValidateCustomFeed,
  validatedCustomLayer,
  validatedCustomPayload,
  handleAddCustomLayerToMap,
  onOpenInSpreadsheet,
  onClose,
}) => {
  return (
    <div className="col-span-12 p-6 overflow-y-auto max-h-[65vh] space-y-6">
<div className="col-span-12 p-6 overflow-y-auto max-h-[65vh] space-y-6">
  <div className="p-4 rounded-xl border border-border-default bg-elevated max-w-3xl space-y-4">
    <div>
      <h3 className="text-sm font-bold text-fg-primary font-display flex items-center gap-2">
        <FileCode className="w-4 h-4 text-primary-600 dark:text-primary-400" />
        Remote Spatial Feed Ingestion Engine
      </h3>
      <p className="text-xs text-fg-secondary mt-1">
        Provide any public GeoJSON or OGC Feature endpoint. All features are verified for standard EPSG:4326 bounds and checked against Null-Island [0,0] coordinate drift.
      </p>
    </div>

    <div className="space-y-3">
      <FormField
        id="custom-feed-url-input"
        label="GeoJSON Endpoint URL"
        required
        className="space-y-1"
        labelClassName="text-xs font-medium text-fg-secondary block"
      >
        <input
          type="url"
          value={customFeedUrl}
          onChange={(e) => setCustomFeedUrl(e.target.value)}
          placeholder="Paste a GeoJSON URL"
          className="w-full px-3.5 py-2 text-xs font-mono bg-canvas border border-border-control rounded-lg text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus:outline-none focus:ring-2 focus:ring-focus-ring min-h-[40px]"
        />
      </FormField>

      <div>
        <label htmlFor="custom-feed-title-input" className="text-xs font-medium text-fg-secondary block mb-1">
          Custom Layer Title (Optional)
        </label>
        <input
          id="custom-feed-title-input"
          type="text"
          value={customFeedTitle}
          onChange={e => setCustomFeedTitle(e.target.value)}
          placeholder="e.g. Cape Town Sub-Council Planning Boundaries"
          className="w-full px-3.5 py-2 text-xs bg-canvas border border-border-control rounded-lg text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus:outline-none focus:ring-2 focus:ring-focus-ring min-h-[40px]"
        />
      </div>

      <div className="flex items-center gap-2 pt-2">
        <button
          type="button"
          onClick={handleValidateCustomFeed}
          disabled={isValidatingCustomFeed || !customFeedUrl.trim()}
          className="min-h-[40px] px-4 py-2 bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary font-semibold text-xs rounded-xl flex items-center gap-2 cursor-pointer shadow-md disabled:opacity-50 transition-colors"
        >
          {isValidatingCustomFeed ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
          Validate & Parse Feed
        </button>
      </div>
    </div>

    {/* Validation Results Drawer */}
    {validatedCustomLayer && validatedCustomPayload && (
      <motion.div
        initial={{ opacity: 0, y: 5 }}
        animate={{ opacity: 1, y: 0 }}
        className="p-4 rounded-xl border border-state-success-border bg-state-success-bg space-y-3 pt-4"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 text-state-success">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <h4 className="font-bold text-xs font-display text-fg-primary">
              Feed Validated: {validatedCustomPayload.recordCount} Features Ingested
            </h4>
          </div>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-muted text-fg-secondary border border-border-default">
            EPSG:4326 WGS84
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 text-[11px] bg-elevated p-2.5 rounded-lg border border-border-default font-mono">
          <div>
            <span className="text-fg-secondary block text-[10px]">Feature Count</span>
            <span className="text-fg-primary font-bold">{validatedCustomPayload.recordCount}</span>
          </div>
          <div>
            <span className="text-fg-secondary block text-[10px]">Provenance</span>
            <span className="text-primary-600 dark:text-primary-400 font-bold">LIVE EXTERNAL</span>
          </div>
          <div>
            <span className="text-fg-secondary block text-[10px]">Null-Island Rejection</span>
            <span className="text-state-success font-bold">PASSED (0 errors)</span>
          </div>
        </div>

        <div className="flex items-center gap-2 pt-2">
          <button
            type="button"
            onClick={handleAddCustomLayerToMap}
            className="min-h-[38px] px-3.5 py-1.5 bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary font-semibold text-xs rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5" />
            Add to Map Canvas
          </button>
          <button
            type="button"
            onClick={() => {
              if (onOpenInSpreadsheet && validatedCustomPayload) {
                onOpenInSpreadsheet(validatedCustomLayer, validatedCustomPayload);
                onClose();
              }
            }}
            className="min-h-[38px] px-3.5 py-1.5 bg-muted hover:bg-canvas text-fg-primary font-semibold text-xs rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer border border-border-control"
          >
            <TableIcon className="w-3.5 h-3.5 text-state-success" />
            Open in Spreadsheet
          </button>
        </div>
      </motion.div>
    )}
  </div>
</div>
    </div>
  );
};
