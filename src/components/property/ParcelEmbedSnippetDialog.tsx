/**
 * ============================================================
 * FILE: src/components/property/ParcelEmbedSnippetDialog.tsx
 * PURPOSE:
 *   Modal dialog allowing estate agencies and analysts on ParcelDetailPage
 *   to copy the public /p/:sg26 scorecard link or an embeddable <iframe> /
 *   <script> badge snippet for /embed/parcel/:sg26.
 *
 * RESPONSIBILITIES:
 *   - Display copyable public scorecard URL (/p/:sg26)
 *   - Toggle between <iframe> and <script> embed snippets for /embed/parcel/:sg26
 *   - Copy snippets to clipboard with toast confirmation and graceful fallback
 *   - Link to a live preview of /embed/parcel/:sg26
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded dialog invoked from the Share & Embed control group in
 *   src/pages/app/ParcelDetailPage.tsx.
 *
 * KEY ELEMENTS:
 *   - ParcelEmbedSnippetDialog
 *   - ParcelEmbedSnippetDialogProps
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react
 *   - @/components/ui/Dialog
 *   - @/components/ui/Button
 *   - @/components/ui/useToast
 *   - @/utils/publicShareLinks
 *
 * DATA FLOW:
 *   Input: isOpen, onClose, sg26, parcelLabel
 *   Output: Clipboard copy of public URL or embed HTML/JS snippet
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import { Code2, Copy, ExternalLink, Link2, ShieldCheck } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import {
  buildEmbedIframeSnippet,
  buildEmbedParcelBadgeUrl,
  buildEmbedScriptSnippet,
  buildPublicParcelScorecardUrl,
} from '@/utils/publicShareLinks';

export interface ParcelEmbedSnippetDialogProps {
  isOpen: boolean;
  onClose: () => void;
  sg26: string;
  parcelLabel: string;
}

type SnippetMode = 'iframe' | 'script';

export const ParcelEmbedSnippetDialog: React.FC<ParcelEmbedSnippetDialogProps> = ({
  isOpen,
  onClose,
  sg26,
  parcelLabel,
}) => {
  const { toast } = useToast();
  const [mode, setMode] = useState<SnippetMode>('iframe');

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://capewise.co.za';

  const scorecardUrl = useMemo(
    () => buildPublicParcelScorecardUrl(origin, sg26),
    [origin, sg26],
  );
  const embedUrl = useMemo(
    () => buildEmbedParcelBadgeUrl(origin, sg26),
    [origin, sg26],
  );
  const snippet = useMemo(
    () =>
      mode === 'iframe'
        ? buildEmbedIframeSnippet(origin, sg26, { title: `${parcelLabel} — CapeWise Erf & Rates Badge` })
        : buildEmbedScriptSnippet(origin, sg26),
    [mode, origin, sg26, parcelLabel],
  );

  const handleCopyText = async (text: string, label: string) => {
    try {
      if (!navigator?.clipboard?.writeText) {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(text);
      toast({
        title: `${label} copied`,
        description: 'Ready to paste into WhatsApp, email, or your listing page.',
        variant: 'success',
      });
    } catch {
      toast({
        title: `Could not copy ${label.toLowerCase()}`,
        description: text,
        variant: 'destructive',
      });
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-xl bg-elevated border-border-default text-fg-primary">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold text-fg-primary flex items-center gap-2">
            <Code2 className="w-5 h-5 text-primary-500" aria-hidden="true" />
            Share &amp; Embed — {parcelLabel}
          </DialogTitle>
          <DialogDescription className="text-sm text-fg-secondary">
            Share a POPIA-redacted public scorecard or embed the CapeWise Erf &amp; Rates Badge on an external listing page.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 pt-2">
          {/* Public Scorecard URL */}
          <div className="space-y-2">
            <label htmlFor="public-scorecard-url" className="text-xs font-semibold uppercase tracking-wider text-fg-secondary">
              Public Scorecard Link (No Login Required)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="public-scorecard-url"
                type="text"
                readOnly
                value={scorecardUrl}
                className="flex-1 min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 font-mono text-xs text-fg-primary placeholder:text-fg-placeholder focus-ring"
              />
              <Button
                type="button"
                variant="outline"
                className="min-h-[44px] shrink-0"
                onClick={() => { void handleCopyText(scorecardUrl, 'Public scorecard link'); }}
              >
                <Link2 className="w-4 h-4 mr-1.5" aria-hidden="true" />
                Copy Link
              </Button>
            </div>
          </div>

          {/* Embed Snippet */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-fg-secondary">
                Agency Badge Embed Snippet
              </span>
              <div className="inline-flex rounded-lg border border-border-default bg-muted p-0.5" role="group" aria-label="Embed snippet format">
                <button
                  type="button"
                  onClick={() => setMode('iframe')}
                  className={`min-h-[32px] px-3 rounded-md text-xs font-semibold transition-colors focus-ring ${
                    mode === 'iframe'
                      ? 'bg-primary-600 text-fg-on-primary'
                      : 'text-fg-secondary hover:text-fg-primary'
                  }`}
                >
                  iframe
                </button>
                <button
                  type="button"
                  onClick={() => setMode('script')}
                  className={`min-h-[32px] px-3 rounded-md text-xs font-semibold transition-colors focus-ring ${
                    mode === 'script'
                      ? 'bg-primary-600 text-fg-on-primary'
                      : 'text-fg-secondary hover:text-fg-primary'
                  }`}
                >
                  script
                </button>
              </div>
            </div>

            <textarea
              aria-label="Embed code snippet"
              readOnly
              rows={mode === 'iframe' ? 4 : 5}
              value={snippet}
              className="w-full rounded-lg border border-border-control bg-muted p-3 font-mono text-xs text-fg-primary placeholder:text-fg-placeholder focus-ring resize-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <a
                href={embedUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-semibold text-primary-500 hover:underline focus-ring rounded px-1"
              >
                Preview Badge
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
              <Button
                type="button"
                className="min-h-[44px]"
                onClick={() => { void handleCopyText(snippet, `${mode.toUpperCase()} embed snippet`); }}
              >
                <Copy className="w-4 h-4 mr-1.5" aria-hidden="true" />
                Copy {mode === 'iframe' ? 'Iframe' : 'Script'} Snippet
              </Button>
            </div>
          </div>

          <div className="rounded-lg border border-state-success-border bg-state-success-bg p-3 flex items-start gap-2 text-xs text-state-success">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Public scorecards and agency embeds automatically strip owner PII, private workspace notes, and restricted municipal valuation fields.
            </span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
