import React from 'react';
import { Accessibility, Loader2 } from 'lucide-react';
import { Card } from '@/components/ui/Card';

interface AccessibilityScoreCardProps {
  location: { lat: number, lng: number } | null;
  score?: number;
  loading?: boolean;
}

export const AccessibilityScoreCard: React.FC<AccessibilityScoreCardProps> = ({ 
  location,
  score,
  loading = false
}) => {
  if (!location) return null;

  return (
    <Card className="p-4 border-surface-200">
      <div className="flex items-center gap-2 mb-3">
        <Accessibility className="w-4 h-4 text-emerald-500" />
        <h4 className="text-sm font-semibold text-surface-900">Accessibility Score</h4>
      </div>
      
      {loading ? (
        <div className="flex items-center justify-center py-4">
           <Loader2 className="w-5 h-5 text-surface-400 animate-spin" />
        </div>
      ) : (
        <div className="flex flex-col">
          <div className="text-3xl font-bold text-surface-900 mb-1">
            {score !== undefined ? score : '--'} <span className="text-sm font-normal text-surface-500">/ 100</span>
          </div>
          <p className="text-xs text-surface-500">
            Based on proximity to transit, parks, and essential services within 1km.
          </p>
        </div>
      )}
    </Card>
  );
};
