import React from 'react';
import { Building2, MapPin } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { AmenitiesSummary } from './AmenitiesSummary';
import { AccessibilityScoreCard } from './AccessibilityScoreCard';

interface NeighborhoodProfileCardProps {
  location: { lat: number, lng: number } | null;
  erfCode?: string;
  suburb?: string;
}

export const NeighborhoodProfileCard: React.FC<NeighborhoodProfileCardProps> = ({ 
  location,
  erfCode,
  suburb
}) => {
  if (!location) return null;

  return (
    <Card className="p-4 border-surface-200 shadow-sm flex flex-col gap-4 bg-white/50 backdrop-blur-sm">
      <div className="flex items-center gap-3 border-b border-surface-100 pb-3">
         <div className="bg-indigo-100 p-2 rounded-md text-indigo-600">
           <Building2 className="w-5 h-5" />
         </div>
         <div>
            <h3 className="text-base font-bold text-surface-900">Neighborhood Profile</h3>
            <div className="flex items-center gap-1.5 text-xs text-surface-500 mt-0.5">
               <MapPin className="w-3 h-3" />
               <span>{suburb || 'Local Area'} {erfCode ? `(ERF ${erfCode})` : ''}</span>
            </div>
         </div>
      </div>
      
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="flex flex-col gap-4">
           <AmenitiesSummary location={location} />
        </div>
        <div className="flex flex-col gap-4">
           <AccessibilityScoreCard location={location} score={85} />
        </div>
      </div>
    </Card>
  );
};
