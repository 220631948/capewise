/**
 * ============================================================
 * FILE: src/components/drawings/SortableDrawingCard.tsx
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
 * FILE: src/components/drawings/SortableDrawingCard.tsx
 * PURPOSE:
 *   Thin wrapper around DrawingCard that adds drag-and-drop sorting
 *   behavior via @dnd-kit's useSortable hook.
 *
 * RESPONSIBILITIES:
 *   - Register the drawing card as a sortable node with @dnd-kit.
 *   - Apply transform/transition styles and drag opacity.
 *   - Forward all DrawingCard props unchanged.
 *
 * ARCHITECTURE ROLE:
 *   Middleware layer between the sortable container (DndContext) and the
 *   presentational DrawingCard.
 *
 * KEY ELEMENTS:
 *   - SortableDrawingCard (exported React.FC).
 *   - useSortable({ id: drawing.id }) integration.
 *
 * DEPENDENCIES:
 *   - @dnd-kit/sortable, @dnd-kit/utilities (CSS.Transform).
 *   - ./DrawingCard; @/hooks/useDrawings (Drawing type).
 *
 * DATA FLOW:
 *   Input:
 *     DrawingCardProps passthrough.
 *   Output:
 *     Same props forwarded to DrawingCard within a sortable node.
 *
 * CHANGE NOTES:
 *   - Dims the card to 40% opacity while dragging.
 *
 * AI AGENT NOTES:
 *   - No state or data logic; sorting concerns only.
 * ============================================================
 */
import React from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { DrawingCard } from './DrawingCard';
import { Drawing } from '@/hooks/useDrawings';

interface SortableDrawingCardProps {
  drawing: Drawing;
  onView: (drawing: Drawing) => void;
  onEdit: (drawing: Drawing) => void;
  onDelete: (id: string) => void;
  projectName?: string;
}

export const SortableDrawingCard: React.FC<SortableDrawingCardProps> = (props) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: props.drawing.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  };

  return (
    <div ref={setNodeRef} style={style} {...attributes} {...listeners}>
      <DrawingCard {...props} />
    </div>
  );
};
