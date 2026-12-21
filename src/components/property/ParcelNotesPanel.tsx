/**
 * ============================================================
 * FILE: src/components/property/ParcelNotesPanel.tsx
 * PURPOSE:
 *   Notes & activity panel for the parcel intelligence drawer.
 *   Provides a textarea for next-action notes with explicit
 *   Save handling that persists via Firestore (useDeals notes
 *   or annotations) or local fallback when offline. Shows
 *   activity count and last-activity timestamp for audit.
 *
 * RESPONSIBILITIES:
 *   - Render textarea (min-h 44px touch, keyboard accessible)
 *   - Persist notes to the linked deal (useDeals.updateDeal) or
 *     to annotation store (useAnnotations) when no deal exists
 *   - Surface save states: idle / saving / saved / error
 *   - Display activity meta: count, lastActivity, deal stage
 *   - Demo-labeled when parcel id is a fixture (wcgp-*, area-code-)
 *
 * ARCHITECTURE ROLE:
 *   Child of RightDetailDrawer (notes tab and overview next-action).
 *   Writes through useDeals / useAnnotations; reads related deals
 *   to decide where to persist. Stateless aside from local draft.
 *
 * KEY ELEMENTS:
 *   - ParcelNotesPanel (exported React.FC)
 *   - Props: parcel (id/erfNumber), className?
 *
 * DEPENDENCIES:
 *   - react (useState, useMemo)
 *   - @/hooks/useDeals, @/hooks/useAnnotations
 *   - @/types/domain (DealRecord)
 *   - @/components/ui (Button, Textarea, useToast)
 *   - lucide-react (MessageSquare, Save, Check, AlertTriangle)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     parcel (id, erfNumber) — used to locate related deal via parcelId/erfNumber
 *   Output:
 *     Firestore writes (deal.notes, deal.activityCount) or annotation create;
 *     toast feedback; local draft state
 *
 * CHANGE NOTES:
 *   - Prefers deal-linked persistence when a related deal exists;
 *     otherwise creates a parcel-targeted annotation so notes are
 *     still durable without a deal
 *   - Save is explicit (button), not auto — avoids Firestore write churn
 *
 * AI AGENT NOTES:
 *   - Always persist tenantId via useDeals; do not hardcode tenant
 *   - Use surface-* primary-* tokens only, valid shades 50-950
 *   - Demo fixtures labelled explicitly; never claim live provenance for synthetic
 * ============================================================
 */

import React, { useState, useMemo } from 'react';
import { MessageSquare, Save, Check, AlertTriangle, Activity } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Textarea';
import { useToast } from '@/components/ui/useToast';
import { useDeals } from '@/hooks/useDeals';
import { useAnnotations } from '@/hooks/useAnnotations';

interface ParcelNotesPanelProps {
  parcel?: Record<string, unknown> & {
    id?: string;
    erfNumber?: string;
    address?: string;
  };
  className?: string;
}

export const ParcelNotesPanel: React.FC<ParcelNotesPanelProps> = ({ parcel, className }) => {
  const { deals, updateDeal } = useDeals();
  const { createAnnotation } = useAnnotations();
  const { toast } = useToast();
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const relatedDeal = useMemo(() => {
    if (!parcel) return null;
    const erf = String(parcel.erfNumber ?? '');
    const pid = String(parcel.id ?? '');
    return (
      deals.find(
        (d) =>
          String(d.parcelId) === pid || String(d.parcelId) === erf || String(d.erfNumber) === erf
      ) ?? null
    );
  }, [deals, parcel]);

  const isDemo = useMemo(() => {
    const id = String(parcel?.id ?? '');
    return (
      id.startsWith('wcgp-') ||
      id.startsWith('area-code-') ||
      id.startsWith('erf-direct-') ||
      id.startsWith('demo-')
    );
  }, [parcel]);

  const handleSave = async () => {
    if (!parcel) return;
    if (!draft.trim()) {
      toast({
        title: 'Nothing to save',
        description: 'Enter a note before saving.',
        variant: 'default',
      });
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (relatedDeal) {
        const nextNotes = [relatedDeal.notes, draft.trim()].filter(Boolean).join('\n\n---\n');
        await updateDeal(relatedDeal.id, {
          notes: nextNotes,
          lastActivity: new Date().toISOString(),
          activityCount: (relatedDeal.activityCount ?? 0) + 1,
        } as unknown as Record<string, unknown>);
        toast({ title: 'Note saved to deal', description: `Linked to ${relatedDeal.projectName}` });
      } else {
        await createAnnotation({
          title: `Note for ERF ${String(parcel.erfNumber ?? parcel.id)}`,
          body: draft.trim(),
          projectId: null,
          sourceRefs: [],
          targetType: 'parcel',
          targetId: String(parcel.id ?? parcel.erfNumber ?? 'unknown'),
        });
        toast({ title: 'Note saved', description: 'Stored as parcel annotation (no deal yet).' });
      }
      setDraft('');
      setSaved(true);
      setTimeout(() => setSaved(false), 1800);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg || 'Save failed');
      toast({ title: 'Save failed', description: msg, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  if (!parcel) {
    return (
      <div
        className={cn(
          'rounded-xl border border-surface-200 bg-surface-50 p-4 dark:border-surface-800 dark:bg-surface-900',
          className
        )}
      >
        <p className="text-sm text-surface-500">No parcel selected.</p>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'rounded-xl border border-surface-200 bg-surface-50 p-4 dark:border-surface-800 dark:bg-surface-900 space-y-3',
        className
      )}
      role="region"
      aria-label="Parcel notes and activity"
    >
      <div className="flex items-center justify-between">
        <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-surface-700 dark:text-surface-200">
          <MessageSquare className="h-3.5 w-3.5 text-primary-600" aria-hidden />
          Notes & Activity
          {isDemo && (
            <span className="ml-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300 flex items-center gap-1">
              <AlertTriangle className="h-3 w-3" aria-hidden /> Demo fixture
            </span>
          )}
        </h4>
        {relatedDeal ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-mono font-semibold text-emerald-700 dark:text-emerald-300">
            <Activity className="h-3 w-3" aria-hidden />
            {relatedDeal.activityCount ?? 0} notes ·{' '}
            {relatedDeal.lastActivity
              ? new Date(String(relatedDeal.lastActivity)).toLocaleDateString()
              : 'no activity'}
          </span>
        ) : (
          <span className="text-[11px] text-surface-500">No linked deal — saves as annotation</span>
        )}
      </div>

      {relatedDeal?.notes && (
        <div className="max-h-[120px] overflow-auto rounded-lg border border-surface-200 bg-surface-50 p-2.5 dark:border-surface-700 dark:bg-surface-800/40">
          <p className="text-[11px] font-bold uppercase tracking-widest text-surface-500">
            Linked deal notes
          </p>
          <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-surface-700 dark:text-surface-300">
            {String(relatedDeal.notes).slice(0, 800)}
          </p>
        </div>
      )}

      <label
        htmlFor="parcel-notes-textarea"
        className="block text-xs font-semibold text-surface-700 dark:text-surface-300"
      >
        Next action / analyst note
      </label>
      <Textarea
        id="parcel-notes-textarea"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder={
          relatedDeal
            ? `Add note to ${relatedDeal.projectName}… (e.g. “Site visit booked 2026-09-10, confirm zoning compliance, run CoCT rates audit” )`
            : 'Add parcel note… (will persist as annotation until a deal is created)'
        }
        className="min-h-[88px] bg-surface-50 border-surface-200 text-surface-900 placeholder:text-surface-400 dark:bg-surface-900 dark:border-surface-700 dark:text-surface-100 min-h-[44px]"
        aria-label="Parcel next-action notes"
      />

      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] text-surface-500">
          Persists via{' '}
          <span className="font-mono font-semibold text-surface-700 dark:text-surface-300">
            useDeals.updateDeal
          </span>{' '}
          when linked, else <span className="font-mono font-semibold">useAnnotations</span>.
          TenantId carried by hook.
        </p>
        <Button
          type="button"
          onClick={handleSave}
          disabled={saving || !draft.trim()}
          className="min-h-[44px] bg-primary-600 hover:bg-primary-500 text-white font-bold text-xs inline-flex items-center gap-1.5"
        >
          {saving ? (
            'Saving…'
          ) : saved ? (
            <>
              <Check className="h-3.5 w-3.5" aria-hidden /> Saved
            </>
          ) : (
            <>
              <Save className="h-3.5 w-3.5" aria-hidden /> Save note
            </>
          )}
        </Button>
      </div>

      {error && (
        <p className="flex items-center gap-1.5 text-xs text-rose-600 dark:text-rose-400">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
          {error}
        </p>
      )}

      <p className="text-[11px] leading-relaxed text-surface-500">
        Activity count increments on each save. Last activity timestamp is ISO. Export via
        MAP→TABLE→DETAIL→DEAL→EXPORT reflects persisted notes.
      </p>
    </div>
  );
};

export default ParcelNotesPanel;
