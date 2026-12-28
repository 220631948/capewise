/**
 * ============================================================
 * FILE: src/components/annotations/AnnotationCard.tsx
 * PURPOSE:
 *   Renders a single annotation record as a Card summary with its
 *   title, body, author, timestamp, and a target-type icon. Used to
 *   display analyst notes on both the dedicated Annotations page and
 *   the Analyst Notebook tab inside the parcel detail drawer.
 *
 * RESPONSIBILITIES:
 *   - Display annotation metadata (title, body, updated timestamp, target type)
 *   - Render an appropriate lucide icon for each annotation target type
 *   - Surface Edit and Delete action buttons via parent callbacks
 *   - Preserve the parent-provided display name for the owning project
 *
 * ARCHITECTURE ROLE:
 *   Presentational leaf component consumed by AnnotationsPage.tsx (list
 *   rows) and by RightDetailDrawer.tsx (notes tab). Parent owns mutation
 *   and navigation; this component only renders and fires callbacks.
 *
 * KEY ELEMENTS:
 *   - AnnotationCard (default component)
 *   - getTargetIcon(targetType): maps targetType to a lucide icon
 *   - Props: annotation (Annotation), onEdit, onDelete, onView,
 *     projectName? (string)
 *
 * DEPENDENCIES:
 *   - Annotation type from '@/hooks/useAnnotations'
 *   - Card / CardContent and Button from '@/components/ui'
 *   - lucide-react icons (MessageSquare, Clock, Trash2, MousePointer2,
 *     Map, Layers, FileText, Building2)
 *   - date-fns format for timestamp rendering
 *
 * DATA FLOW:
 *   Input:
 *     Annotation object from the useAnnotations() store plus callbacks
 *     supplied by the parent list/notes container.
 *   Output:
 *     Rendered Card; Edit/Delete/View invoke the supplied callbacks.
 *
 * CHANGE NOTES:
 *   - Icon mapping keys off annotation.targetType; new target types must
 *     be added here to render an icon.
 *   - Delete is invoked directly on the parent; no confirm dialog here.
 *
 * AI AGENT NOTES:
 *   - Do not add Firestore reads/writes; all data comes through props.
 *   - Keep styling on surface-* tokens; no raw hex or white/black.
 * ============================================================
 */
import React from 'react';
import { Annotation } from '@/hooks/useAnnotations';
import { toFirestoreTimestampMillis } from '@/lib/firestoreUtils';
import { Card, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { 
  MessageSquare,
  Clock, 
  Trash2, 
  MousePointer2,
  Map as MapIcon,
  Layers,
  FileText,
  Building2
} from 'lucide-react';
import { format } from 'date-fns';
import { useItemActionIds } from '@/hooks/useActionLabelIds';
import { sanitizeAnnotationImageUrl } from '@/utils/urlValidation';

interface AnnotationCardProps {
  annotation: Annotation;
  onEdit: (annotation: Annotation) => void;
  onDelete: (id: string) => void;
  onView: (annotation: Annotation) => void;
  projectName?: string;
  headingAs?: 'h2' | 'h3' | 'h4';
}

export const AnnotationCard: React.FC<AnnotationCardProps> = ({ 
  annotation, 
  onEdit, 
  onDelete,
  onView,
  projectName,
  headingAs = 'h3',
}) => {
  const HeadingTag = headingAs;
  const getTargetIcon = () => {
    switch (annotation.targetType) {
      case 'drawing': return MousePointer2;
      case 'map': return MapIcon;
      case 'saved-map': return Layers;
      case 'placeholder-feature': return FileText;
      default: return MessageSquare;
    }
  };

  const TargetIcon = getTargetIcon();
  const updatedAtMs = toFirestoreTimestampMillis(annotation.updatedAt);
  const safeImageUrl = sanitizeAnnotationImageUrl(annotation.imageUrl);
  const itemIds = useItemActionIds('annotation');
  const editAction = itemIds.action('edit');
  const viewAction = itemIds.action('view-on-map');

  return (
    <Card className="hover:border-surface-300 transition-all border-surface-200">
      <CardContent className="p-4 flex flex-col h-full">
        <div className="flex items-start justify-between mb-3 gap-3">
          <div className="flex-1 min-w-0">
             <div className="flex items-center gap-2 mb-1.5">
                <div className="p-1 px-1.5 rounded bg-surface-100 border border-surface-200 text-[9px] font-bold uppercase tracking-wider text-surface-500 flex items-center gap-1">
                   <TargetIcon className="h-2 w-2" /> {annotation.targetType.replace('-', ' ')}
                </div>
                <span className="text-[10px] text-surface-400 font-medium flex items-center gap-1">
                   <Clock className="h-2.5 w-2.5" />
                   {updatedAtMs !== null ? format(updatedAtMs, 'MMM d, yyyy') : 'Recently'}
                </span>
             </div>
             <HeadingTag id={itemIds.headingId} className="font-semibold text-surface-900 leading-tight truncate">
               {annotation.title}
             </HeadingTag>
          </div>
        </div>

        {safeImageUrl && (
          <div className="mb-3 rounded overflow-hidden border border-surface-200">
            <img src={safeImageUrl} alt={annotation.title} className="w-full h-32 object-cover" />
          </div>
        )}

        <p className="text-xs text-surface-600 line-clamp-3 mb-4 leading-relaxed flex-1">
          {annotation.body}
        </p>

        <div className="flex flex-wrap gap-2 mb-4">
           {projectName && (
             <div className="flex items-center gap-1.5 text-[10px] text-state-error font-semibold bg-state-error-bg px-2 py-1 rounded w-fit border border-state-error-border">
                <Building2 className="h-2.5 w-2.5" />
                {projectName}
             </div>
           )}
           
           {annotation.sourceRefs && annotation.sourceRefs.length > 0 ? (
             <div className="text-[9px] text-state-success font-bold uppercase tracking-tighter self-center px-1.5 py-0.5 border border-state-success-border bg-state-success-bg rounded">
                Verified: {annotation.sourceRefs.length} Source{annotation.sourceRefs.length !== 1 ? 's' : ''}
             </div>
           ) : (
             <div className="text-[9px] text-surface-400 font-bold uppercase tracking-tighter self-center px-1.5 py-0.5 border border-surface-200 bg-surface-50 rounded">
                Metadata: Not Available
             </div>
           )}
           
           {/* If a mock restricted state is needed, we could check for specific keywords in title, but let's just render the available state. */}
        </div>

        <div className="flex items-center gap-2 pt-3 border-t border-surface-100">
           <Button 
             variant="outline" 
             size="sm" 
             className="h-7 text-[10px] font-bold uppercase"
             onClick={() => onEdit(annotation)}
             aria-labelledby={editAction.labelledBy}
             itemContext={annotation.title}
           >
              <span id={editAction.labelId}>Edit</span>
           </Button>
           <Button 
             variant="outline" 
             size="sm" 
             className="h-7 text-[10px] font-bold uppercase"
             onClick={() => onView(annotation)}
             aria-labelledby={viewAction.labelledBy}
             itemContext={annotation.title}
           >
              <span id={viewAction.labelId}>View on Map</span>
           </Button>
           <Button 
             variant="ghost" 
             size="icon" 
             className="h-7 w-7 ml-auto text-surface-400 hover:text-state-error hover:bg-state-error/15"
             onClick={() => onDelete(annotation.id)}
             aria-label={`Delete annotation ${annotation.title}`}
             title="Delete annotation"
           >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
           </Button>
        </div>
      </CardContent>
    </Card>
  );
};
