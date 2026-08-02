import React from 'react';
import { Globe, Map, Layers } from 'lucide-react';
import { cn } from '@/lib/utils';

export type BaseMapType = 'satellite' | 'hybrid' | 'roadmap';

interface BaseMapToggleProps {
  currentBaseMap: BaseMapType;
  onBaseMapChange: (baseMap: BaseMapType) => void;
  className?: string;
}

export const BaseMapToggle: React.FC<BaseMapToggleProps> = ({
  currentBaseMap,
  onBaseMapChange,
  className
}) => {
  const options: { id: BaseMapType; label: string; icon: React.ComponentType<any>; style: string }[] = [
    {
      id: 'roadmap',
      label: 'Street',
      icon: Map,
      style: 'from-blue-200 to-sky-100 text-blue-900 border-blue-300'
    },
    {
      id: 'satellite',
      label: 'Satellite',
      icon: Globe,
      style: 'from-slate-900 to-zinc-800 text-white border-zinc-700'
    },
    {
      id: 'hybrid',
      label: 'Hybrid',
      icon: Layers,
      style: 'from-emerald-900 to-teal-800 text-white border-emerald-700'
    }
  ];

  return (
    <div className={cn("bg-white/95 backdrop-blur-md border border-surface-200 rounded-2xl p-1.5 shadow-xl pointer-events-auto flex items-center gap-1.5", className)}>
      <span className="text-[9px] uppercase font-bold tracking-widest text-surface-500 px-2 select-none hidden md:inline">
        Basemap:
      </span>
      <div className="flex gap-1">
        {options.map((option) => {
          const Icon = option.icon;
          const isActive = currentBaseMap === option.id;
          return (
            <button
              key={option.id}
              onClick={() => onBaseMapChange(option.id)}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all active:scale-95 border cursor-pointer",
                isActive 
                  ? cn("bg-gradient-to-r shadow-md font-bold scale-105", option.style)
                  : "bg-transparent text-surface-600 border-transparent hover:bg-surface-100 hover:text-surface-900"
              )}
              title={`Switch to ${option.label} View`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
