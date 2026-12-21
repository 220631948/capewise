/**
 * ============================================================
 * FILE: src/components/map/RecentActivityUtils.ts
 * PURPOSE:
 *   Shared utilities and types for the recent activity tracking system.
 *   Separated from the component to allow static imports without
 *   pulling in the React component (which is lazy-loaded).
 *
 * RESPONSIBILITIES:
 *   - Define RecentActivity type
 *   - Provide recordMapActivity utility function
 *   - Define the CustomEvent name constant
 *
 * ARCHITECTURE ROLE:
 *   Consumed by MapPage.tsx (activity tray) and SaveMapDialog.tsx
 *   via recordMapActivity to log snapshot saves. Can be imported
 *   statically without triggering component chunk loading.
 *
 * KEY ELEMENTS:
 *   - RecentActivity interface (type: 'parcel' | 'annotation' | 'snapshot')
 *   - recordMapActivity(type, title, metadata): writer utility
 *   - ACTIVITY_EVENT_NAME: CustomEvent name for cross-component sync
 *
 * DEPENDENCIES:
 *   - localStorage (activity persistence)
 *
 * DATA FLOW:
 *   Input: type, title, metadata
 *   Output: Writes localStorage, dispatches a CustomEvent
 *
 * CHANGE NOTES:
 *   - 2026-11-09: Extracted from RecentActivityPanel.tsx to resolve
 *     INEFFECTIVE_DYNAMIC_IMPORT warning (component is lazy-loaded but
 *     utility was statically imported).
 * ============================================================
 */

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

export const ACTIVITY_EVENT_NAME = 'capewise-activity-updated';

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
    window.dispatchEvent(new CustomEvent(ACTIVITY_EVENT_NAME));
  } catch (err) {
    console.error('Failed to record map activity:', err);
  }
}
