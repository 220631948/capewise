/**
 * ============================================================
 * FILE: src/components/drawings/DrawingCard.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/components/drawings/DrawingCard.tsx
 * PURPOSE:
 *   Card that represents a single spatial drawing (polygon, line, or point)
 *   in the drawings workspace, showing its style swatch, metadata, linked
 *   sources, and actions to view on the map, edit, or delete.
 *
 * RESPONSIBILITIES:
 *   - Display drawing geometry icon/color swatch, privacy badge, and updated-at timestamp.
 *   - Show associated project name and verified-source count.
 *   - Emit onView, onEdit, and onDelete callbacks.
 *
 * ARCHITECTURE ROLE:
 *   Presentational grid item within the drawings list, driven by a parent
 *   that owns the Drawing collection.
 *
 * KEY ELEMENTS:
 *   - DrawingCard (exported React.FC).
 *   - DrawingCardProps interface (drawing, onView, onEdit, onDelete, projectName).
 *
 * DEPENDENCIES:
 *   - @/hooks/useDrawings (Drawing type).
 *   - @/components/ui (Card, CardContent, Button); date-fns (format); lucide-react.
 *
 * DATA FLOW:
 *   Input:
 *     drawing record plus callbacks from the parent.
 *   Output:
 *     User actions propagate via callbacks; no direct data writes.
 *
 * CHANGE NOTES:
 *   - Icon selected by drawing.geometryType (Polygon/LineString/other).
 *   - Timestamp rendered only when drawing.updatedAt.toMillis is available.
 *
 * AI AGENT NOTES:
 *   - Purely presentational; all mutation logic lives in the parent.
 * ============================================================
 */
import React from 'react';
import { Drawing } from '@/hooks/useDrawings';
import { Card, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { 
  Square, 
  Spline, 
  MapPin, 
  Clock, 
  Lock, 
  Trash2, 
  FolderOpen,
  Map as MapIcon,
  Pencil
} from 'lucide-react';
import { format } from 'date-fns';

interface DrawingCardProps {
  drawing: Drawing;
  onView: (drawing: Drawing) => void;
  onEdit: (drawing: Drawing) => void;
  onDelete: (id: string) => void;
  projectName?: string;
}

export const DrawingCard: React.FC<DrawingCardProps> = ({ 
  drawing, 
  onView, 
  onEdit,
  onDelete,
  projectName 
}) => {
  const Icon = drawing.geometryType === 'Polygon' 
    ? Square 
    : drawing.geometryType === 'LineString' 
      ? Spline 
      : MapPin;

  return (
    <Card className="group hover:border-surface-300 transition-all overflow-hidden border-surface-200">
      <CardContent className="p-0 flex flex-col h-full">
        {/* Swatch/Icon Area */}
        <div 
          className="h-24 flex items-center justify-center bg-surface-50 relative border-b border-surface-100"
          style={{ backgroundColor: drawing.style.fillColor + '22' }}
        >
          <Icon 
            className="h-8 w-8" 
            style={{ 
              color: drawing.style.strokeColor, 
              strokeWidth: drawing.style.strokeWidth 
            }} 
          />
          <div className="absolute top-2 right-2">
             <div className="px-1.5 py-0.5 rounded bg-surface-50/80 border border-surface-200 text-[9px] font-bold uppercase tracking-wider flex items-center gap-1 text-surface-500">
                <Lock className="h-2 w-2" /> {drawing.privacy}
             </div>
          </div>
        </div>

        <div className="p-4 flex-1 flex flex-col">
          <div className="mb-3">
             <h3 className="font-semibold text-surface-900 leading-tight truncate mb-1" title={drawing.title}>
               {drawing.title || 'Untitled Drawing'}
             </h3>
             <div className="flex items-center gap-2 text-[10px] text-surface-400 font-medium">
                <span className="capitalize">{drawing.geometryType}</span>
                <span>&bull;</span>
                <span className="flex items-center gap-1">
                   <Clock className="h-2.5 w-2.5" />
                   {drawing.updatedAt?.toMillis ? format(drawing.updatedAt.toMillis(), 'MMM d, yyyy') : 'Recently'}
                </span>
             </div>
          </div>

          <div className="space-y-2 mb-4">
             {projectName && (
               <div className="flex items-center gap-1.5 text-[10px] text-rose-600 font-semibold bg-rose-50 px-2 py-1 rounded w-fit border border-rose-100">
                  <FolderOpen className="h-2.5 w-2.5" />
                  {projectName}
               </div>
             )}
             
             {drawing.sourceRefs.length > 0 ? (
               <div className="text-[9px] text-emerald-600 font-bold uppercase tracking-tighter">
                  {drawing.sourceRefs.length} Verified Sources Linked
               </div>
             ) : (
               <div className="text-[9px] text-surface-400 font-bold uppercase tracking-tighter italic">
                  No verified sources
               </div>
             )}
          </div>

          <div className="mt-auto flex items-center gap-2 pt-3 border-t border-surface-100">
             <Button 
               variant="outline" 
               size="sm" 
               className="flex-1 h-8 text-[10px] font-bold uppercase"
               onClick={() => onView(drawing)}
             >
                <MapIcon className="h-3 w-3 mr-1.5" /> View on Map
             </Button>
             <Button 
               variant="ghost" 
               size="icon" 
               className="h-8 w-8 text-surface-400 hover:text-surface-900 hover:bg-surface-100"
               onClick={() => onEdit(drawing)}
               aria-label={`Edit ${drawing.title || 'drawing'}`}
               title="Edit drawing"
             >
                <Pencil className="h-3.5 w-3.5" />
             </Button>
             <Button 
               variant="ghost" 
               size="icon" 
               className="h-8 w-8 text-surface-400 hover:text-rose-600 hover:bg-rose-50"
               onClick={() => onDelete(drawing.id)}
               aria-label={`Delete ${drawing.title || 'drawing'}`}
               title="Delete drawing"
             >
                <Trash2 className="h-3.5 w-3.5" />
             </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
};
