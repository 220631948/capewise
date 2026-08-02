import React from 'react';
import { Map, Calculator, Activity, ArrowRight } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { cn } from '@/lib/utils';

interface PropertyContextSummaryProps {
  valuation: any;
  risk: any;
  amenitiesCount: number;
  accessibilityScore: number;
  className?: string;
}

export const PropertyContextSummary: React.FC<PropertyContextSummaryProps> = ({ 
  valuation, 
  risk, 
  amenitiesCount,
  accessibilityScore,
  className 
}) => {
  return (
    <div className={cn("grid grid-cols-1 md:grid-cols-2 gap-3", className)}>
      <Card className="p-3 border-emerald-100 bg-emerald-50/30 flex flex-col justify-between">
         <div>
            <div className="flex items-center gap-1.5 mb-2">
               <Calculator className="w-3.5 h-3.5 text-emerald-600" />
               <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-widest leading-none">Intelligence Score</span>
            </div>
            <div className="flex items-baseline gap-1">
               <span className="text-2xl font-bold text-emerald-900">{valuation.confidenceScore}</span>
               <span className="text-[10px] font-bold text-emerald-600/50 uppercase">/ 100</span>
            </div>
         </div>
         <p className="text-[10px] text-emerald-600 font-medium mt-2 leading-tight">High confidence based on recent local transactions.</p>
      </Card>

      <Card className="p-3 border-indigo-100 bg-indigo-50/30 flex flex-col justify-between">
         <div>
            <div className="flex items-center gap-1.5 mb-2">
               <Map className="w-3.5 h-3.5 text-indigo-600" />
               <span className="text-[10px] font-bold text-indigo-700 uppercase tracking-widest leading-none">Accessibility</span>
            </div>
            <div className="flex items-baseline gap-1">
               <span className="text-2xl font-bold text-indigo-900">{accessibilityScore}</span>
               <span className="text-[10px] font-bold text-indigo-600/50 uppercase">/ 100</span>
            </div>
         </div>
         <p className="text-[10px] text-indigo-600 font-medium mt-2 leading-tight">Proximate to {amenitiesCount}+ essential urban services.</p>
      </Card>

      <Card className="p-3 border-amber-100 bg-amber-50/30 col-span-full flex items-center justify-between">
         <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-full bg-amber-100 border border-amber-200 flex items-center justify-center text-amber-600">
               <Activity className="w-4 h-4" />
            </div>
            <div>
               <h5 className="text-[10px] font-bold text-amber-800 uppercase tracking-widest leading-none mb-1">Risk Assessment</h5>
               <p className="text-xs font-bold text-amber-900 capitalize">{risk.rating} Risk Exposure</p>
            </div>
         </div>
         <div className="flex items-center gap-1 text-[10px] font-bold text-amber-700 uppercase tracking-wider">
            Details <ArrowRight className="w-3 h-3" />
         </div>
      </Card>
    </div>
  );
};
