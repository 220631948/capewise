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
 *   Consumed by MapPage.tsx (activity tray) and invoked by
 *   SaveMapDialog.tsx via recordMapActivity to log snapshot saves.
 *   recordMapActivity can be called from anywhere to record an event.
 *
 * KEY ELEMENTS:
 *   - RecentActivity interface (type: 'parcel' | 'annotation' |
 *     'snapshot')
 *   - recordMapActivity(type, title, metadata): writer utility
 *   - RecentActivityPanel (component, prop onRestoreActivity)
 *
 * DEPENDENCIES:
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
import React, { useState, useEffect } from 'react';
import { Clock, Home, Pencil, Map, Navigation, Trash2, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface RecentActivity {
  id: string;
  type: 'parcel' | 'annotation' | 'snapshot';
  title: string;
  timestamp: string;
  metadata: {
    id: string;
    latitude: number;
    longitude: number;
    suburb?: string;
    zoning?: string;
    body?: string;
    zoom?: number;
    viewport?: any;
    [key: string]: any;
  };
}

// Global recording utility that updates localStorage and dispatches a window event
export function recordMapActivity(
  type: 'parcel' | 'annotation' | 'snapshot',
  title: string,
  metadata: any
) {
  const activity: RecentActivity = {
    id: `act_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    type,
    title,
    timestamp: new Date().toISOString(),
    metadata,
  };

  try {
    const raw = localStorage.getItem('capewise_recent_activities');
    const existing: RecentActivity[] = raw ? JSON.parse(raw) : [];

    // Deduplicate similar activities
    const updated = [
      activity,
      ...existing.filter((a) => {
        if (type === 'parcel' && a.type === 'parcel' && a.metadata.id === metadata.id) return false;
        if (type === 'snapshot' && a.type === 'snapshot' && a.title === title) return false;
        return true;
      }),
    ].slice(0, 15); // limit to 15 items in history

    localStorage.setItem('capewise_recent_activities', JSON.stringify(updated));
    window.dispatchEvent(new CustomEvent('capewise-activity-updated'));
  } catch (err) {
    console.error('Failed to record map activity:', err);
  }
}

interface RecentActivityPanelProps {
  onRestoreActivity: (activity: RecentActivity) => void;
  className?: string;
  style?: React.CSSProperties;
}

export const RecentActivityPanel: React.FC<RecentActivityPanelProps> = ({
  onRestoreActivity,
  className,
  style,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [activities, setActivities] = useState<RecentActivity[]>([]);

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

    window.addEventListener('capewise-activity-updated', handleUpdate);
    return () => window.removeEventListener('capewise-activity-updated', handleUpdate);
  }, []);

  const clearHistory = (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      localStorage.removeItem('capewise_recent_activities');
      setActivities([]);
    } catch {
      // Ignore
    }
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
          'flex items-center gap-1.5 px-3 py-1 rounded-lg bg-surface-50/90 dark:bg-surface-100/90 hover:bg-surface-50 dark:hover:bg-surface-100 border border-surface-200/80 dark:border-surface-300/80 text-xs font-semibold text-surface-600 hover:text-surface-900 shadow-xl cursor-pointer transition-[color,background-color,border-color,opacity,transform] active:scale-95 duration-200 backdrop-blur-md font-mono pointer-events-auto',
          className ? className : 'absolute bottom-1 left-44 z-[var(--z-dock,40)]'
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
        'w-80 max-w-[calc(100vw-2rem)] max-h-[460px] flex flex-col rounded-2xl bg-surface-50/95 dark:bg-surface-100/95 border border-surface-200/80 dark:border-surface-300/80 shadow-2xl p-4 overflow-hidden text-xs text-surface-600 backdrop-blur-md animate-fade-in pointer-events-auto',
        className ? className : 'absolute bottom-10 left-44 z-[var(--z-drawer,50)]'
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between pb-2.5 border-b border-surface-200 dark:border-surface-300 shrink-0">
        <div className="flex items-center gap-1.5 font-bold tracking-tight text-white">
          <Clock className="w-4 h-4 text-primary-400" />
          <h4 className="text-sm font-mono">Recent Interactions</h4>
        </div>
        <div className="flex items-center gap-2">
          {activities.length > 0 && (
            <button
              onClick={clearHistory}
              title="Clear Interaction Vault"
              aria-label="Clear interaction history"
              className="p-1 hover:bg-state-error/40 border border-surface-800 rounded text-surface-400 hover:text-state-error cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            onClick={() => setIsOpen(false)}
            aria-label="Close recent activity"
            className="text-surface-400 hover:text-white cursor-pointer p-1 rounded hover:bg-surface-900"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Activities List */}
      <div className="flex-1 overflow-y-auto pt-2.5 space-y-2 pr-0.5 custom-scrollbar">
        {activities.length === 0 ? (
          <div className="text-center py-10 text-surface-500 italic flex flex-col items-center justify-center gap-2">
            <Clock className="w-8 h-8 text-surface-800" />
            <span>
              Telemetry ledger empty. Browse the GIS Map viewport to log active interactions.
            </span>
          </div>
        ) : (
          <div className="space-y-1.5">
            {activities.map((act) => (
              <button
                key={act.id}
                type="button"
                onClick={() => onRestoreActivity(act)}
                className="group w-full p-2.5 rounded-xl border border-surface-900/60 bg-surface-900/40 hover:bg-surface-900 hover:border-surface-800 cursor-pointer flex items-start gap-2.5 text-left transition-[color,background-color,border-color,opacity,transform] text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <div className="mt-0.5 p-1 rounded-md bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-300 shadow-inner">
                  {getActivityIcon(act.type)}
                </div>
                <div className="flex-1 min-w-0 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[9px] font-mono text-surface-500 uppercase tracking-widest font-bold">
                      {act.type}
                    </span>
                    <span className="text-[9px] font-mono text-surface-500 shrink-0">
                      {formatTime(act.timestamp)}
                    </span>
                  </div>
                  <p className="font-semibold text-white truncate group-hover:text-primary-400 transition-colors font-mono">
                    {act.title}
                  </p>
                  {act.type === 'parcel' && act.metadata?.suburb && (
                    <p className="text-[10px] text-surface-400 truncate">
                      {act.metadata.suburb}{' '}
                      {act.metadata.zoning ? `• Zoning: ${act.metadata.zoning}` : ''}
                    </p>
                  )}
                  {act.type === 'annotation' && act.metadata?.body && (
                    <p className="text-[10px] text-surface-400 line-clamp-1 italic">
                      "{act.metadata.body}"
                    </p>
                  )}
                  {act.type === 'snapshot' && act.metadata?.zoom && (
                    <p className="text-[10px] text-surface-400 font-mono">
                      Zoom: {Math.round(act.metadata.zoom)} • [{act.metadata.latitude.toFixed(4)},{' '}
                      {act.metadata.longitude.toFixed(4)}]
                    </p>
                  )}
                </div>
                <Navigation
                  className="w-3.5 h-3.5 text-surface-600 group-hover:text-primary-400 shrink-0 self-center transition-colors"
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
