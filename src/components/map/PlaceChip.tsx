import React from 'react';
import { cn } from '@/lib/utils';
import { LucideIcon } from 'lucide-react';

interface PlaceChipProps {
  label: string;
  count?: number;
  icon: LucideIcon;
  active?: boolean;
  onClick?: () => void;
  className?: string;
}

export const PlaceChip: React.FC<PlaceChipProps> = ({ 
  label, 
  count, 
  icon: Icon, 
  active, 
  onClick,
  className 
}) => {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider transition-all border",
        active 
          ? "bg-indigo-600 border-indigo-600 text-white shadow-sm" 
          : "bg-white border-surface-200 text-surface-500 hover:border-surface-300 hover:text-surface-700",
        className
      )}
    >
      <Icon className="w-3 h-3" />
      <span>{label}</span>
      {count !== undefined && (
        <span className={cn(
          "ml-0.5 rounded-full px-1 py-0.5 min-w-[14px]",
          active ? "bg-indigo-500/50" : "bg-surface-100 text-surface-500"
        )}>
          {count}
        </span>
      )}
    </button>
  );
};
