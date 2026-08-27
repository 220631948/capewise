/**
 * ============================================================
 * FILE: src/components/places/GlobalSearchBar.tsx
 * PURPOSE:
 *   Thin wrapper that embeds the map SearchBar in a full-width,
 *   drop-shadowed container for global place search across the app.
 *
 * RESPONSIBILITIES:
 *   - Present a styled container around the map SearchBar
 *   - Forward onSelect and getMapCenter props to SearchBar
 *
 * ARCHITECTURE ROLE:
 *   Presentational wrapper around the search component; keeps the
 *   map SearchBar reusable while exposing a global search entry point.
 *
 * KEY ELEMENTS:
 *   - GlobalSearchBar component (props: onSelect, className, getMapCenter)
 *
 * DEPENDENCIES:
 *   - SearchBar (../map/SearchBar)
 *   - cn utility
 *
 * DATA FLOW:
 *   Input:
 *     onSelect callback, optional getMapCenter provider
 *   Output:
 *     Delegates selection events to SearchBar
 *
 * CHANGE NOTES:
 *   - Pure passthrough wrapper; no search logic lives here
 * ============================================================
 */
import React from 'react';
import { SearchBar } from '../map/SearchBar';
import { cn } from '@/lib/utils';

interface GlobalSearchBarProps {
  onSelect: (result: any) => void;
  className?: string;
  getMapCenter?: () => { lat: number; lng: number } | undefined;
}

export const GlobalSearchBar: React.FC<GlobalSearchBarProps> = ({ 
  onSelect,
  className,
  getMapCenter
}) => {
  return (
    <div className={cn("w-full shadow-lg rounded-md overflow-hidden", className)}>
       <SearchBar onSelect={onSelect} getMapCenter={getMapCenter} />
    </div>
  );
};
