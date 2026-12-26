/**
 * ============================================================
 * FILE: src/components/ui/CollectionPaginationFooter.tsx
 * PURPOSE:
 *   Reusable pagination footer for paginated workspace collections.
 *   Discloses that counts and client-side search reflect loaded pages
 *   only, and provides an accessible Load More control when older
 *   items remain available.
 *
 * RESPONSIBILITIES:
 *   - Render a clear loaded-page notice when more items are available
 *   - Trigger onLoadMore when the user clicks "Load more"
 *   - Disable the button and indicate progress while loading more items
 *
 * ARCHITECTURE ROLE:
 *   Shared UI primitive in src/components/ui consumed by BookmarksPage,
 *   AnnotationsPage, SavedMapsPage, LibraryPage, and ProjectDetailPage.
 *
 * KEY ELEMENTS:
 *   - CollectionPaginationFooterProps
 *   - CollectionPaginationFooter
 *
 * DEPENDENCIES:
 *   - react
 *   - ./Button
 *   - lucide-react (Loader2)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     loadedCount, itemLabel, hasMore, isLoadingMore, onLoadMore,
 *     optional hasActiveFilter and filteredCount
 *   Output:
 *     Pagination footer UI or null when all items are already loaded
 *
 * CHANGE NOTES:
 *   - Created for bounded collection queries and cursor-based pagination.
 *
 * AI AGENT NOTES:
 *   - Uses only design system tokens (surface-*, focus-ring).
 * ============================================================
 */
import React from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from './Button';
import { cn } from '@/lib/utils';

export interface CollectionPaginationFooterProps {
  loadedCount: number;
  itemLabel: string;
  hasMore: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void | Promise<void>;
  hasActiveFilter?: boolean;
  filteredCount?: number;
  className?: string;
}

export const CollectionPaginationFooter: React.FC<CollectionPaginationFooterProps> = ({
  loadedCount,
  itemLabel,
  hasMore,
  isLoadingMore,
  onLoadMore,
  hasActiveFilter = false,
  filteredCount,
  className,
}) => {
  if (!hasMore && !isLoadingMore) {
    return null;
  }

  const summaryText =
    hasActiveFilter && typeof filteredCount === 'number'
      ? `Showing ${filteredCount} matching of ${loadedCount} loaded ${itemLabel}. Search and item counts reflect loaded pages only.`
      : `Showing ${loadedCount} loaded ${itemLabel}. Search and item counts reflect loaded pages only.`;

  return (
    <div
      className={cn(
        'mt-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-surface-200 bg-surface-50 px-4 py-3 text-xs text-surface-600',
        className,
      )}
    >
      <p className="leading-relaxed">{summaryText}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={isLoadingMore}
        onClick={() => {
          void onLoadMore();
        }}
        className="min-h-[44px] shrink-0 px-4 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      >
        {isLoadingMore ? (
          <>
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            Loading more…
          </>
        ) : (
          `Load more ${itemLabel}`
        )}
      </Button>
    </div>
  );
};
