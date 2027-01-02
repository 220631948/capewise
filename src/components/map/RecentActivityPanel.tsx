/**
 * ============================================================
 * FILE: src/components/map/RecentActivityPanel.tsx
 * PURPOSE:
 *   Tracks and displays a user's recent map interactions (parcel views,
 *   annotation edits, map snapshots) persisted in localStorage, and
 *   offers one-click restoration of a previous activity via the
 *   onRestoreActivity callback.
 *
 * RESPONSIBILITIES:
 *   - Persist activity entries under the 'capewise_recent_activities'
 *     localStorage key (capped at 15, deduped by title+type)
 *   - Dispatch the 'capewise-activity-updated' CustomEvent so open
 *     panels refresh without a page reload
 *   - Render the recent activity list with type icons and a restore
 *     affordance
 *
 * ARCHITECTURE ROLE:
 *   Consumed by MapPage.tsx (activity tray, lazy-loaded). Activity writes are
 *   handled by RecentActivityUtils.ts (recordMapActivity) so callers never
 *   statically import this component chunk.
 *
 * KEY ELEMENTS:
 *   - RecentActivityPanel (component, prop onRestoreActivity)
 *
 * DEPENDENCIES:
 *   - ./RecentActivityUtils (RecentActivity type, ACTIVITY_EVENT_NAME)
 *   - localStorage (activity persistence)
 *   - lucide-react icons (Clock, Home, Pencil, Map, Navigation, Trash2,
 *     X)
 *
 * DATA FLOW:
 *   Input:
 *     onRestoreActivity receives a stored activity for restoration.
 *   Output:
 *     Writes localStorage, dispatches a CustomEvent, renders the list,
 *     and can clear all history.
 *
 * CHANGE NOTES:
 *   - Deduplication is by title+type; identical entries collapse.
 *   - Records are plain JSON; geometry metadata must stay small.
 *   - 2026-09-05 responsive/a11y: panel capped to 100vw-2rem; chip exposes
 *     aria-expanded/controls; clear + close buttons labelled.
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-26: Normalized trigger button, panel container, and icon boxes to neutral-900/950 to prevent dark-mode white inversion.
 *
 * AI AGENT NOTES:
 *   - Keep the CustomEvent name stable; other components listen for it.
 *   - Do not move storage to Firestore without a migration plan.
 * ============================================================
 */
import React, { useState, useEffect, useRef } from 'react';
import { Clock, Home, Pencil, Map, Navigation, Trash2, X } from 'lucide-react';
import { IconButton } from '@/components/ui/IconButton';
import { SectionHeading } from '@/components/ui/SectionHeading';
import { useDestructiveAction } from '@/contexts/DestructiveActionContext';
import { cn } from '@/lib/utils';
import { ACTIVITY_EVENT_NAME, type RecentActivity } from './RecentActivityUtils';

interface RecentActivityPanelProps {
  onRestoreActivity: (activity: RecentActivity) => void;
  className?: string;
  style?: React.CSSProperties;
}

export const RecentActivityPanel: React.FC<RecentActivityPanelProps> = ({ onRestoreActivity, className, style }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [activities, setActivities] = useState<RecentActivity[]>([]);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const { deferDelete } = useDestructiveAction();

  const loadActivities = () => {
    try {
      const raw = localStorage.getItem('capewise_recent_activities');
      setActivities(raw ? JSON.parse(raw) : []);
    } catch {
      setActivities([]);
    }
  };

  useEffect(() => {
    loadActivities();

    const handleUpdate = () => {
      loadActivities();
    };

    window.addEventListener(ACTIVITY_EVENT_NAME, handleUpdate);
    return () => window.removeEventListener(ACTIVITY_EVENT_NAME, handleUpdate);
  }, []);

  const clearHistory = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (activities.length === 0) return;
    const snapshot = [...activities];
    deferDelete({
      key: 'recent-activity:clear-history',
      title: 'Interaction history cleared',
      description: `Removed ${snapshot.length} recent ${snapshot.length === 1 ? 'interaction' : 'interactions'}.`,
      undoAltText: 'Undo clearing interaction history',
      onOptimisticHide: () => {
        setActivities([]);
      },
      onFocusAfterHide: () => {
        closeButtonRef.current?.focus({ preventScroll: true });
      },
      onUndo: () => {
        setActivities(snapshot);
        try {
          localStorage.setItem('capewise_recent_activities', JSON.stringify(snapshot));
        } catch {
          // Ignore
        }
      },
      onCommit: () => {
        try {
          localStorage.removeItem('capewise_recent_activities');
        } catch {
          // Ignore
        }
      },
    });
  };

  const formatTime = (isoString: string) => {
    try {
      const date = new Date(isoString);
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  const getActivityIcon = (type: RecentActivity['type']) => {
    switch (type) {
      case 'parcel':
        return <Home className="w-3.5 h-3.5 text-state-success shrink-0" />;
      case 'annotation':
        return <Pencil className="w-3.5 h-3.5 text-primary-500 shrink-0" />;
      case 'snapshot':
        return <Map className="w-3.5 h-3.5 text-state-warning shrink-0" />;
    }
  };

  if (!isOpen) {
    return (
      <button
        id="open-recent-activities-btn"
        aria-expanded="false"
        aria-controls="recent-activities-side-panel"
        onClick={() => setIsOpen(true)}
        style={style}
        className={cn(
          "flex min-h-[44px] min-w-[44px] items-center gap-1.5 px-3 py-1 rounded-lg bg-surface-50/90 dark:bg-surface-100/90 hover:bg-surface-50 dark:hover:bg-surface-100 border border-surface-200/80 dark:border-surface-300/80 text-xs font-semibold text-surface-600 hover:text-surface-900 shadow-xl cursor-pointer transition-[color,background-color,border-color,opacity,transform] active:scale-95 duration-200 backdrop-blur-md font-mono pointer-events-auto",
          className ? className : "absolute bottom-1 left-44 z-[var(--z-dock,40)]"
        )}
        title="View Recent Map Interaction History"
      >
        <Clock className="w-3.5 h-3.5 shrink-0 text-primary-400" />
        <span className="text-[11px] whitespace-nowrap">History ({activities.length})</span>
      </button>
    );
  }

  return (
    <div
      id="recent-activities-side-panel"
      style={style}
      className={cn(
        // max-w cap: fixed w-80 panel must not overflow 320px viewports.
        "w-80 max-w-[calc(100vw-2rem)] max-h-[460px] flex flex-col rounded-2xl bg-elevated/95 border border-border-default shadow-2xl p-4 overflow-hidden text-xs text-fg-secondary backdrop-blur-md motion-enter-fade pointer-events-auto",
        className ? className : "absolute bottom-10 left-44 z-[var(--z-drawer,50)]"
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between pb-2.5 border-b border-border-subtle shrink-0">
        <div className="flex items-center gap-1.5 font-bold tracking-tight text-fg-primary">
          <Clock className="w-4 h-4 text-primary-600 dark:text-primary-400" />
          <SectionHeading className="text-sm font-mono">Recent Interactions</SectionHeading>
        </div>
        <div className="flex items-center gap-2">
          {activities.length > 0 && (
            <IconButton
              type="button"
              size="compact"
              icon={Trash2}
              label="Clear interaction history"
              title="Clear Interaction Vault"
              onClick={clearHistory}
              className="hover:bg-state-error-bg border border-border-control rounded text-fg-secondary hover:text-state-error"
            />
          )}
          <IconButton
            ref={closeButtonRef}
            type="button"
            size="compact"
            icon={X}
            label="Close recent activity"
            onClick={() => setIsOpen(false)}
            className="text-fg-secondary hover:text-fg-primary rounded hover:bg-muted"
          />
        </div>
      </div>

      {/* Activities List */}
      <div className="flex-1 overflow-y-auto pt-2.5 space-y-2 pr-0.5 custom-scrollbar">
        {activities.length === 0 ? (
          <div className="text-center py-10 text-fg-muted italic flex flex-col items-center justify-center gap-2">
            <Clock className="w-8 h-8 text-fg-muted" />
            <span>Telemetry ledger empty. Browse the GIS Map viewport to log active interactions.</span>
          </div>
        ) : (
          <div className="space-y-1.5">
            {activities.map((act) => (
              <button
                key={act.id}
                type="button"
                onClick={() => onRestoreActivity(act)}
                className="group w-full p-2.5 rounded-xl border border-border-subtle bg-muted/60 hover:bg-muted hover:border-border-default cursor-pointer flex items-start gap-2.5 text-left transition-[color,background-color,border-color,opacity,transform] text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <div className="mt-0.5 p-1 rounded-md bg-elevated border border-border-default shadow-inner">
                  {getActivityIcon(act.type)}
                </div>
                <div className="flex-1 min-w-0 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-caption font-mono text-fg-muted uppercase tracking-widest font-bold">
                      {act.type}
                    </span>
                    <span className="text-caption font-mono text-fg-muted shrink-0">
                      {formatTime(act.timestamp)}
                    </span>
                  </div>
                  <p className="font-semibold text-fg-primary truncate group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors font-mono">
                    {act.title}
                  </p>
                  {act.type === 'parcel' && act.metadata?.suburb && (
                    <p className="text-[10px] text-fg-secondary truncate">
                      {act.metadata.suburb} {act.metadata.zoning ? `• Zoning: ${act.metadata.zoning}` : ''}
                    </p>
                  )}
                  {act.type === 'annotation' && act.metadata?.body && (
                    <p className="text-[10px] text-fg-secondary line-clamp-1 italic">
                      "{act.metadata.body}"
                    </p>
                  )}
                  {act.type === 'snapshot' && act.metadata?.zoom && (
                    <p className="text-[10px] text-fg-secondary font-mono">
                      Zoom: {Math.round(act.metadata.zoom)} • [{act.metadata.latitude.toFixed(4)}, {act.metadata.longitude.toFixed(4)}]
                    </p>
                  )}
                </div>
                <Navigation className="w-3.5 h-3.5 text-fg-muted group-hover:text-primary-600 dark:group-hover:text-primary-400 shrink-0 self-center transition-colors" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
