import React, { useState, useEffect } from 'react';
import { Clock, Home, Pencil, Map, Navigation, Trash2, X } from 'lucide-react';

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
export function recordMapActivity(type: 'parcel' | 'annotation' | 'snapshot', title: string, metadata: any) {
  const activity: RecentActivity = {
    id: `act_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    type,
    title,
    timestamp: new Date().toISOString(),
    metadata
  };

  try {
    const raw = localStorage.getItem('capewise_recent_activities');
    const existing: RecentActivity[] = raw ? JSON.parse(raw) : [];
    
    // Deduplicate similar activities
    const updated = [
      activity,
      ...existing.filter(a => {
        if (type === 'parcel' && a.type === 'parcel' && a.metadata.id === metadata.id) return false;
        if (type === 'snapshot' && a.type === 'snapshot' && a.title === title) return false;
        return true;
      })
    ].slice(0, 15); // limit to 15 items in history

    localStorage.setItem('capewise_recent_activities', JSON.stringify(updated));
    window.dispatchEvent(new CustomEvent('capewise-activity-updated'));
  } catch (err) {
    console.error('Failed to record map activity:', err);
  }
}

interface RecentActivityPanelProps {
  onRestoreActivity: (activity: RecentActivity) => void;
}

export const RecentActivityPanel: React.FC<RecentActivityPanelProps> = ({ onRestoreActivity }) => {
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
        return <Home className="w-3.5 h-3.5 text-emerald-500 shrink-0" />;
      case 'annotation':
        return <Pencil className="w-3.5 h-3.5 text-indigo-500 shrink-0" />;
      case 'snapshot':
        return <Map className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
    }
  };

  if (!isOpen) {
    return (
      <button
        id="open-recent-activities-btn"
        onClick={() => setIsOpen(true)}
        className="fixed bottom-4 right-4 z-40 flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/95 dark:bg-zinc-950/95 border border-surface-250 dark:border-zinc-800 text-xs font-semibold text-surface-700 dark:text-zinc-350 hover:text-indigo-600 dark:hover:text-[#42f59e] shadow-lg cursor-pointer transition-colors active:scale-95 duration-200"
      >
        <Clock className="w-3.5 h-3.5 shrink-0 animate-spin-slow text-indigo-505 dark:text-emerald-400" />
        <span className="font-mono text-[10px] tracking-wide">Recent History ({activities.length})</span>
      </button>
    );
  }

  return (
    <div
      id="recent-activities-side-panel"
      className="fixed bottom-4 right-4 z-40 w-80 max-h-[460px] flex flex-col rounded-xl bg-white/95 dark:bg-zinc-950/95 border border-surface-250 dark:border-zinc-805 shadow-2xl p-4 overflow-hidden text-xs text-surface-700 dark:text-zinc-350 animate-fade-in"
    >
      {/* Header */}
      <div className="flex items-center justify-between pb-2.5 border-b border-surface-150 dark:border-zinc-900 shrink-0">
        <div className="flex items-center gap-1.5 font-bold tracking-tight text-surface-900 dark:text-white">
          <Clock className="w-4 h-4 text-indigo-500 dark:text-emerald-400" />
          <h4 className="text-sm">Recent Interactions</h4>
        </div>
        <div className="flex items-center gap-2">
          {activities.length > 0 && (
            <button
              onClick={clearHistory}
              title="Clear Interaction Vault"
              className="p-1 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-surface-200 dark:border-zinc-800 rounded text-surface-500 dark:text-zinc-400 hover:text-rose-600 dark:hover:text-[#ff3e3e]"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            onClick={() => setIsOpen(false)}
            className="text-surface-400 dark:text-zinc-500 hover:text-surface-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Activities List */}
      <div className="flex-1 overflow-y-auto pt-2.5 space-y-2 pr-0.5">
        {activities.length === 0 ? (
          <div className="text-center py-10 text-surface-450 dark:text-zinc-600 italic flex flex-col items-center justify-center gap-2">
            <Clock className="w-8 h-8 text-surface-250 dark:text-zinc-850" />
            <span>Telemetry ledger empty. Browse the GIS Map viewport to log active interactions.</span>
          </div>
        ) : (
          <div className="space-y-1.5">
            {activities.map((act) => (
              <div
                key={act.id}
                onClick={() => onRestoreActivity(act)}
                className="group p-2.5 rounded-lg border border-surface-150 dark:border-zinc-900/60 bg-surface-50/60 dark:bg-zinc-900/10 hover:bg-surface-50 dark:hover:bg-zinc-900/40 hover:border-surface-250 dark:hover:border-zinc-800 cursor-pointer flex items-start gap-2.5 transition-all text-[11px]"
              >
                <div className="mt-0.5 p-1 rounded-md bg-white dark:bg-zinc-950 border border-surface-200 dark:border-zinc-900/80 shade-inner">
                  {getActivityIcon(act.type)}
                </div>
                <div className="flex-1 min-w-0 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[9px] font-mono text-surface-400 dark:text-zinc-500 uppercase tracking-widest font-bold">
                      {act.type}
                    </span>
                    <span className="text-[9px] font-mono text-surface-400 dark:text-zinc-500 shrink-0">
                      {formatTime(act.timestamp)}
                    </span>
                  </div>
                  <p className="font-semibold text-surface-900 dark:text-white truncate group-hover:text-indigo-600 dark:group-hover:text-emerald-400 transition-colors">
                    {act.title}
                  </p>
                  {act.type === 'parcel' && act.metadata?.suburb && (
                    <p className="text-[10px] text-surface-500 dark:text-zinc-500 truncate">
                      {act.metadata.suburb} {act.metadata.zoning ? `• Zoning: ${act.metadata.zoning}` : ''}
                    </p>
                  )}
                  {act.type === 'annotation' && act.metadata?.body && (
                    <p className="text-[10px] text-surface-500 dark:text-zinc-500 line-clamp-1 italic">
                      "{act.metadata.body}"
                    </p>
                  )}
                  {act.type === 'snapshot' && act.metadata?.zoom && (
                    <p className="text-[10px] text-surface-500 dark:text-zinc-500">
                      Zoom: {Math.round(act.metadata.zoom)} • [Lat: {act.metadata.latitude.toFixed(4)}, Lng: {act.metadata.longitude.toFixed(4)}]
                    </p>
                  )}
                </div>
                <Navigation className="w-3.5 h-3.5 text-surface-300 dark:text-zinc-700 group-hover:text-indigo-500 dark:group-hover:text-emerald-400 shrink-0 self-center transition-colors" />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
