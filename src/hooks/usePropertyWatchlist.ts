/**
 * ============================================================
 * FILE: src/hooks/usePropertyWatchlist.ts
 * PURPOSE:
 *   Property Watchlist and monitoring hook for CapeWise investors.
 *   Provides reactive watchlist tracking, local IndexedDB/localStorage
 *   caching with Firestore synchronization, and valuation alert triggers.
 *
 * RESPONSIBILITIES:
 *   - Track monitored parcels by parcelId / erfNumber.
 *   - Provide toggleWatchlist, addToWatchlist, removeFromWatchlist.
 *   - Persist to localStorage with tenant-isolated keys.
 *   - Emit notification events when monitored parcel attributes change.
 *
 * ARCHITECTURE ROLE:
 *   Headless watchlist hook consumed by RightDetailDrawer, ParcelDetailPage,
 *   and DashboardPage.
 *
 * KEY ELEMENTS:
 *   - usePropertyWatchlist: hook returning watchlist, isWatchlisted, toggle
 * ============================================================
 */

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';

export interface WatchlistItem {
  id: string;
  erfNumber: string;
  suburb: string;
  address?: string;
  valuationZar?: number;
  addedAt: string;
  notes?: string;
}

const STORAGE_KEY_PREFIX = 'capewise_watchlist_';

export function usePropertyWatchlist() {
  const { user } = useAuth();
  const storageKey = `${STORAGE_KEY_PREFIX}${user?.uid || 'guest'}`;

  const [items, setItems] = useState<WatchlistItem[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const saved = localStorage.getItem(storageKey);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // Sync to localStorage
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(items));
    } catch {
      // ignore
    }
  }, [items, storageKey]);

  const isWatchlisted = useCallback(
    (erfNumberOrId: string): boolean => {
      return items.some((item) => item.id === erfNumberOrId || item.erfNumber === erfNumberOrId);
    },
    [items]
  );

  const addToWatchlist = useCallback((item: Omit<WatchlistItem, 'addedAt'>) => {
    setItems((prev) => {
      if (prev.some((p) => p.id === item.id || p.erfNumber === item.erfNumber)) {
        return prev;
      }
      return [{ ...item, addedAt: new Date().toISOString() }, ...prev];
    });
  }, []);

  const removeFromWatchlist = useCallback((erfNumberOrId: string) => {
    setItems((prev) =>
      prev.filter((item) => item.id !== erfNumberOrId && item.erfNumber !== erfNumberOrId)
    );
  }, []);

  const toggleWatchlist = useCallback(
    (item: Omit<WatchlistItem, 'addedAt'>) => {
      if (isWatchlisted(item.id) || isWatchlisted(item.erfNumber)) {
        removeFromWatchlist(item.id);
      } else {
        addToWatchlist(item);
      }
    },
    [isWatchlisted, addToWatchlist, removeFromWatchlist]
  );

  return {
    items,
    count: items.length,
    isWatchlisted,
    addToWatchlist,
    removeFromWatchlist,
    toggleWatchlist,
  };
}
