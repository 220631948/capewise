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
