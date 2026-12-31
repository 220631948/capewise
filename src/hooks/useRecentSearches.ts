/**
 * ============================================================
 * FILE: src/hooks/useRecentSearches.ts
 * PURPOSE:
 *   Manages a capped, de-duplicated list of recent property search terms
 *   persisted in localStorage.
 *   Provides save, remove, and clear operations for search UI convenience.
 *
 * RESPONSIBILITIES:
 *   - Load stored recent searches on mount
 *   - Save a search term (dedupe, cap at maxItems)
 *   - Remove a single term or clear all
 *
 * ARCHITECTURE ROLE:
 *   Lightweight per-user search history stored locally on the client.
 *
 * KEY ELEMENTS:
 *   - useRecentSearches(maxItems?)
 *   - recentSearches, saveRecentSearch, removeRecentSearch, clearAllRecentSearches, restoreRecentSearches
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect, useCallback)
 *
 * DATA FLOW:
 *   Input:
 *     search terms from the UI
 *   Output:
 *     recentSearches string[]; localStorage writes under 'recentPropertySearches'
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added restoreRecentSearches(terms) helper so deferred undo toasts can restore cleared history.
 *   - Default maxItems is 8
 *   - Invalid or non-string stored entries are filtered out on load
 *
 * AI AGENT NOTES:
 *   - Matching is case-insensitive on save; removal is exact-match.
 * ============================================================
 */
import { useState, useEffect, useCallback } from 'react';

const RECENT_SEARCHES_KEY = 'recentPropertySearches';

export function useRecentSearches(maxItems = 8) {
  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(RECENT_SEARCHES_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          setRecentSearches(parsed.filter(item => typeof item === 'string' && item.trim().length > 0));
        }
      }
    } catch (e) {
      console.warn('Failed to read recent property searches from localStorage:', e);
    }
  }, []);

  const saveRecentSearch = useCallback((term: string) => {
    if (!term || !term.trim()) return;
    const trimmed = term.trim();
    setRecentSearches(prev => {
      const filtered = prev.filter(item => item.toLowerCase() !== trimmed.toLowerCase());
      const updated = [trimmed, ...filtered].slice(0, maxItems);
      try {
        localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(updated));
      } catch (e) {
        console.warn('Failed to save recent search to localStorage:', e);
      }
      return updated;
    });
  }, [maxItems]);

  const removeRecentSearch = useCallback((termToRemove: string) => {
    setRecentSearches(prev => {
      const updated = prev.filter(item => item !== termToRemove);
      try {
        localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(updated));
      } catch (e) {
        console.warn('Failed to update recent searches in localStorage:', e);
      }
      return updated;
    });
  }, []);

  const clearAllRecentSearches = useCallback(() => {
    setRecentSearches([]);
    try {
      localStorage.removeItem(RECENT_SEARCHES_KEY);
    } catch (e) {
      console.warn('Failed to clear recent searches from localStorage:', e);
    }
  }, []);

  const restoreRecentSearches = useCallback((terms: string[]) => {
    const valid = terms
      .filter((item) => typeof item === 'string' && item.trim().length > 0)
      .slice(0, maxItems);
    setRecentSearches(valid);
    try {
      if (valid.length === 0) {
        localStorage.removeItem(RECENT_SEARCHES_KEY);
      } else {
        localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(valid));
      }
    } catch (e) {
      console.warn('Failed to restore recent searches in localStorage:', e);
    }
  }, [maxItems]);

  return {
    recentSearches,
    saveRecentSearch,
    removeRecentSearch,
    clearAllRecentSearches,
    restoreRecentSearches,
  };
}
