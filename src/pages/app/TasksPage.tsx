/**
 * ============================================================
 * FILE: src/pages/app/TasksPage.tsx
 * PURPOSE:
 *   Task management page supporting nested subtasks, drag-and-drop
 *   reordering, editing, priority/due-date tracking, and search. Uses
 *   dnd-kit sortable lists and dialogs for task CRUD.
 *
 * RESPONSIBILITIES:
 *   - Render sortable task items with subtask expansion
 *   - Reorder tasks optimistically via dnd-kit and persist order
 *   - Create/edit/delete tasks and subtasks
 *   - Filter tasks by search and status
 *
 * ARCHITECTURE ROLE:
 *   /app workspace page; UI layer over the useTasks hook.
 *
 * KEY ELEMENTS:
 *   - TasksPage component (named export at line 293)
 *   - SortableTaskItem internal component (useSortable item)
 *   - dnd-kit DndContext/SortableContext configuration
 *
 * DEPENDENCIES:
 *   - @/hooks/useTasks (Task type)
 *   - @dnd-kit/core, @dnd-kit/sortable, @dnd-kit/utilities
 *   - @/components/ui (Button, Card, Input, Textarea, Dialog, Badge)
 *   - motion/react (AnimatePresence)
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     Firestore tasks via useTasks; drag interactions; form inputs
 *   Output:
 *     Task CRUD/reorder Firestore writes; rendered task list UI
 *
 * CHANGE NOTES:
 *   - Statuses: todo / in_progress / done; priority: low / medium / high
 *   - Accessibility: hierarchical h1->h2 heading order, text contrast tokens updated to text-surface-600, explicit sr-only labels, id/name attributes, and aria-labels on search, creation, and inline edit form inputs.
 *   - 2026-12-29: Added status selectors in create/edit forms, accessible status cycling button on task items, CollectionStateView load/retry recovery, and useAsyncAction/useToast mutation error guards.
 *
 * AI AGENT NOTES:
 *   - Keep Task schema aligned with useTasks document shape
 * ============================================================
 */
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useTasks, Task } from '@/hooks/useTasks';
import { useAsyncAction } from '@/hooks/useAsyncAction';
import { CheckSquare, GripVertical, Plus, Trash2, Edit2, Check, AlertTriangle, Calendar, Flag, Search, ChevronDown, ChevronRight, ListChecks, Loader2 } from 'lucide-react';
import { Button, Card, CollectionStateView, DisclosureTrigger, IconButton, Input, Textarea, Badge, ToggleButton, ToggleGroup, useToast } from '@/components/ui';
import { useDestructiveAction } from '@/contexts/DestructiveActionContext';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence } from 'motion/react';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useListDeletionFocus } from '@/hooks/useListDeletionFocus';

const NEXT_TASK_STATUS: Record<Task['status'], Task['status']> = {
  todo: 'in_progress',
  in_progress: 'done',
  done: 'todo',
};

const TASK_STATUS_LABELS: Record<Task['status'], string> = {
  todo: 'To Do',
  in_progress: 'In Progress',
  done: 'Done',
};

const SortableTaskItem = ({ 
  task, 
  onUpdate, 
  onDeleteRequest,
  onAddSubtask,
  isSubtask = false,
  subtaskCount = 0,
  incompleteSubtaskCount = 0,
  isExpanded = false,
  onToggleExpand,
  position,
  total,
  onMovePrev,
  onMoveNext,
  deleteButtonRef,
}: { 
  key?: React.Key;
  task: Task; 
  onUpdate: (id: string, updates: Partial<Task>) => Promise<boolean>; 
  onDeleteRequest: (id: string) => void;
  onAddSubtask?: (id: string) => void;
  isSubtask?: boolean;
  subtaskCount?: number;
  incompleteSubtaskCount?: number;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  position: number;
  total: number;
  onMovePrev: () => void;
  onMoveNext: () => void;
  deleteButtonRef?: React.Ref<HTMLButtonElement>;
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id, disabled: false });

  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(task.title);
  const [editDesc, setEditDesc] = useState(task.description || '');
  const [editStatus, setEditStatus] = useState<Task['status']>(task.status || 'todo');
  const [editPriority, setEditPriority] = useState<'low' | 'medium' | 'high'>(task.priority || 'medium');
  const [editDueDate, setEditDueDate] = useState(task.dueDate || '');

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  };

  const isDone = task.status === 'done';

  const toggleStatus = () => {
    void onUpdate(task.id, { status: isDone ? 'todo' : 'done' });
  };

  const cycleStatus = () => {
    const currentStatus: Task['status'] = task.status || 'todo';
    const nextStatus = NEXT_TASK_STATUS[currentStatus] ?? 'in_progress';
    void onUpdate(task.id, { status: nextStatus });
  };

  const handleStartEdit = () => {
    setEditTitle(task.title);
    setEditDesc(task.description || '');
    setEditStatus(task.status || 'todo');
    setEditPriority(task.priority || 'medium');
    setEditDueDate(task.dueDate || '');
    setIsEditing(true);
  };

  const { execute: handleSaveEdit, isPending: isSavingEdit } = useAsyncAction(
    async () => {
      const trimmedTitle = editTitle.trim();
      if (!trimmedTitle) return false;
      return onUpdate(task.id, {
        title: trimmedTitle,
        description: editDesc,
        status: editStatus,
        priority: editPriority,
        dueDate: editDueDate,
      });
    },
    {
      showErrorToast: false,
      onSuccess: (ok) => {
        if (ok) {
          setIsEditing(false);
        }
      },
    },
  );

  const handleCancelEdit = () => {
    setEditTitle(task.title);
    setEditDesc(task.description || '');
    setEditStatus(task.status || 'todo');
    setEditPriority(task.priority || 'medium');
    setEditDueDate(task.dueDate || '');
    setIsEditing(false);
  };

  const getStatusBadge = () => {
    const currentStatus: Task['status'] = task.status || 'todo';
    const nextStatus = NEXT_TASK_STATUS[currentStatus] ?? 'in_progress';
    let badgeContent: React.ReactNode = null;
    switch (currentStatus) {
      case 'todo':
        badgeContent = <Badge variant="secondary" className="bg-surface-100 text-surface-600 border-none px-2 py-0">To Do</Badge>;
        break;
      case 'in_progress':
        badgeContent = <Badge variant="default" className="bg-primary-100 text-primary-700 hover:bg-primary-100 border-none px-2 py-0">In Progress</Badge>;
        break;
      case 'done':
        badgeContent = <Badge variant="success" className="bg-state-success-bg text-state-success hover:bg-state-success/15 border-none px-2 py-0">Done</Badge>;
        break;
      default:
        return null;
    }

    return (
      <button
        type="button"
        onClick={cycleStatus}
        aria-label={`Change status for ${task.title} from ${TASK_STATUS_LABELS[currentStatus]} to ${TASK_STATUS_LABELS[nextStatus]}`}
        title={`Click to set status to ${TASK_STATUS_LABELS[nextStatus]}`}
        className="inline-flex items-center rounded-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      >
        {badgeContent}
      </button>
    );
  };

  const getPriorityBadge = () => {
    const colors = {
      high: "bg-state-error-bg text-state-error border-state-error-border",
      medium: "bg-state-warning-bg text-state-warning border-state-warning-border",
      low: "bg-primary-50 text-primary-600 border-primary-100"
    };
    return (
      <Badge variant="outline" className={cn("text-[10px] px-1.5 py-0 border capitalize font-normal", colors[task.priority || 'medium'])}>
        <Flag className="w-2.5 h-2.5 mr-1" />
        {task.priority || 'medium'}
      </Badge>
    );
  };

  const getDueDateDisplay = () => {
    if (!task.dueDate) return null;
    const date = new Date(task.dueDate);
    const isOverdue = !isDone && date < new Date() && date.toDateString() !== new Date().toDateString();
    
    return (
      <div className={cn("flex items-center gap-1 text-[10px]", isOverdue ? "text-state-error font-medium" : "text-surface-400")}>
        {isOverdue && <AlertTriangle className="w-3 h-3 text-state-error" />}
        <Calendar className="w-3 h-3" />
        {date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
      </div>
    );
  };

  if (isEditing) {
    return (
      <Card ref={setNodeRef} style={style} className="p-4 mb-2 border-primary-500 shadow-lg z-status">
        <div className="space-y-3">
          <label htmlFor={`edit-task-title-${task.id}`} className="sr-only">Edit task title</label>
          <Input 
            id={`edit-task-title-${task.id}`}
            name="editTaskTitle"
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleSaveEdit();
              }
            }}
            placeholder="Task title"
            aria-label="Edit task title"
            autoFocus
            className="font-medium"
          />
          <label htmlFor={`edit-task-desc-${task.id}`} className="sr-only">Edit task description</label>
          <Textarea 
            id={`edit-task-desc-${task.id}`}
            name="editTaskDesc"
            value={editDesc}
            onChange={(e) => setEditDesc(e.target.value)}
            placeholder="Task description (optional)"
            aria-label="Edit task description"
            rows={2}
            className="text-sm"
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label htmlFor={`edit-task-status-${task.id}`} className="text-[10px] font-bold text-surface-500 uppercase tracking-wider ml-1">Status</label>
              <select
                id={`edit-task-status-${task.id}`}
                name="editTaskStatus"
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as Task['status'])}
                aria-label="Edit task status"
                className="w-full text-xs bg-surface-50 border border-border-control rounded-md py-1.5 px-2 focus:ring-1 focus:ring-primary-500"
              >
                <option value="todo">To Do</option>
                <option value="in_progress">In Progress</option>
                <option value="done">Done</option>
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor={`edit-task-priority-${task.id}`} className="text-[10px] font-bold text-surface-500 uppercase tracking-wider ml-1">Priority</label>
              <select
                id={`edit-task-priority-${task.id}`}
                name="editTaskPriority"
                value={editPriority}
                onChange={(e) => setEditPriority(e.target.value as 'low' | 'medium' | 'high')}
                aria-label="Edit task priority"
                className="w-full text-xs bg-surface-50 border border-border-control rounded-md py-1.5 px-2 focus:ring-1 focus:ring-primary-500"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor={`edit-task-due-date-${task.id}`} className="text-[10px] font-bold text-surface-500 uppercase tracking-wider ml-1">Due Date</label>
              <Input 
                id={`edit-task-due-date-${task.id}`}
                name="editTaskDueDate"
                type="date" 
                value={editDueDate}
                onChange={(e) => setEditDueDate(e.target.value)}
                aria-label="Edit task due date"
                className="text-[10px] h-8 py-1"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" size="sm" onClick={handleCancelEdit} disabled={isSavingEdit}>Cancel</Button>
            <Button type="button" size="sm" className="bg-primary-600 hover:bg-primary-700" onClick={() => void handleSaveEdit()} disabled={!editTitle.trim() || isSavingEdit}>
              {isSavingEdit && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden="true" />}
              Save Changes
            </Button>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card
      ref={setNodeRef}
      style={style}
      className={cn(
        "flex flex-col sm:flex-row sm:items-center gap-3 p-3 transition-all mb-1 group relative",
        isDragging ? "border-primary-500 shadow-md ring-2 ring-primary-500/20" : "hover:border-surface-300",
        isDone ? "bg-surface-50/50 opacity-80" : "bg-surface-50 shadow-sm",
        isSubtask ? "ml-8 sm:ml-12 border-l-4 border-l-primary-300 bg-surface-50/30" : "border-l-4 border-l-transparent",
        !isSubtask && subtaskCount > 0 && "border-l-primary-500"
      )}
    >
      <div className="flex items-start gap-3 w-full">
        {!isSubtask && subtaskCount > 0 && (
          <DisclosureTrigger expanded={isExpanded} asChild>
            <IconButton
              type="button"
              size="compact"
              icon={isExpanded ? ChevronDown : ChevronRight}
              label={isExpanded ? "Collapse subtasks" : "Expand subtasks"}
              onClick={onToggleExpand}
              className="mt-1 hover:bg-surface-100 rounded text-surface-400 hover:text-primary-600"
            />
          </DisclosureTrigger>
        )}
        
        <div
          {...attributes}
          {...listeners}
          aria-label={`Drag to reorder ${task.title}`}
          className="cursor-grab hover:bg-surface-100 rounded text-surface-400 shrink-0 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </div>
        
        <motion.button
           onClick={toggleStatus}
           aria-label={isDone ? "Mark task as incomplete" : "Mark task as completed"}
           whileTap={{ scale: 0.9 }}
           whileHover={{ scale: 1.05 }}
           className={cn("mt-1 w-5 h-5 rounded border-2 flex items-center justify-center transition-all shrink-0 cursor-pointer overflow-hidden", 
             isDone ? "bg-state-success-solid border-state-success-border text-state-success-on-solid" : "border-surface-300 hover:border-primary-500" )}
        >
          <AnimatePresence initial={false} mode="wait">
            {isDone ? (
              <motion.div
                key="checked"
                initial={{ scale: 0, rotate: -45 }}
                animate={{ scale: 1, rotate: 0 }}
                exit={{ scale: 0, rotate: 45 }}
                transition={{ duration: 0.2, ease: "easeOut" }}
                className="flex items-center justify-center w-full h-full text-state-success"
              >
                <Check className="w-3.5 h-3.5 stroke-[3]" />
              </motion.div>
            ) : null}
          </AnimatePresence>
        </motion.button>

        <div className="flex-1 min-w-0">
          <div className="flex items-center flex-wrap gap-2 mb-1">
            <div className="relative inline-block max-w-[280px] sm:max-w-[450px] overflow-hidden truncate">
              <span className={cn("font-medium text-sm", isDone ? "text-surface-400" : "text-surface-900")}>
                {task.title}
              </span>
              <AnimatePresence>
                {isDone && (
                  <motion.div
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: 1 }}
                    exit={{ scaleX: 0 }}
                    transition={{ duration: 0.3, ease: "easeInOut" }}
                    className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-[1.5px] bg-surface-400 origin-left"
                  />
                )}
              </AnimatePresence>
            </div>
            {getStatusBadge()}
            {getPriorityBadge()}
            {getDueDateDisplay()}
            
            {!isSubtask && subtaskCount > 0 && (
              <Badge variant="outline" className={cn(
                "text-[10px] px-1.5 py-0 border font-normal",
                incompleteSubtaskCount > 0 ? "bg-state-warning-bg text-state-warning border-state-warning-border" : "bg-state-success-bg text-state-success border-state-success-border"
              )}>
                <ListChecks className="w-2.5 h-2.5 mr-1" />
                {subtaskCount - incompleteSubtaskCount}/{subtaskCount} Subtasks
              </Badge>
            )}
          </div>
          {task.description && (
            <span className={cn("text-xs text-surface-500 block line-clamp-2 transition-all duration-300", isDone && "opacity-60")}>
              {task.description}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1 sm:ml-auto shrink-0 self-center">
          <div className="flex items-center reveal-on-hover-or-focus">
            {!isSubtask && onAddSubtask && (
               <Button variant="ghost" size="icon" aria-label="Add subtask" className="h-8 w-8 text-surface-400 hover:text-primary-600 hover:bg-primary-50 shrink-0" onClick={() => onAddSubtask(task.id)}>
                 <Plus className="h-3.5 w-3.5" />
               </Button>
            )}
            <Button variant="ghost" size="icon" aria-label="Edit task" className="h-8 w-8 text-surface-400 hover:text-primary-600 hover:bg-primary-50 shrink-0" onClick={handleStartEdit}>
              <Edit2 className="h-3.5 w-3.5" />
            </Button>
            <Button ref={deleteButtonRef} variant="ghost" size="icon" aria-label="Delete task" className="h-8 w-8 text-surface-400 hover:text-state-error hover:bg-state-error/15 shrink-0" onClick={() => onDeleteRequest(task.id)}>
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
};


export interface TasksPageProps {
  tasksHook?: typeof useTasks;
}

export const TasksPage = ({ tasksHook = useTasks }: TasksPageProps = {}) => {
  useRouteMeta({ title: 'Tasks — CapeWise GIS' });
  const { 
    tasks, 
    isLoading, 
    error,
    refetch,
    filterPriority, 
    setFilterPriority, 
    sortBy, 
    setSortBy, 
    createTask, 
    updateTask, 
    deleteTask, 
    reorderTasks 
  } = tasksHook();
  const [localTasks, setLocalTasks] = useState<Task[]>([]);
  const { deferDelete, isPendingDelete } = useDestructiveAction();
  const { toast } = useToast();
  
  // Create Form State
  const [isCreating, setIsCreating] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDesc, setNewTaskDesc] = useState('');
  const [newTaskStatus, setNewTaskStatus] = useState<Task['status']>('todo');
  const [newTaskPriority, setNewTaskPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [newTaskDueDate, setNewTaskDueDate] = useState('');
  const [activeParentId, setActiveParentId] = useState<string | null>(null);

  // Filter & Search State
  const [statusFilter, setStatusFilter] = useState<'all' | 'todo' | 'in_progress' | 'done'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedTasks, setExpandedTasks] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setLocalTasks(tasks);
  }, [tasks]);

  const toggleExpand = (taskId: string) => {
    setExpandedTasks(prev => ({
      ...prev,
      [taskId]: !prev[taskId]
    }));
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const { execute: runReorderTasks } = useAsyncAction(
    async (orderedIds: string[], _previousItems: Task[]) => {
      await reorderTasks(orderedIds);
    },
    {
      errorTitle: 'Failed to reorder tasks',
      onError: (_err, _orderedIds, previousItems) => {
        setLocalTasks(previousItems);
      },
    },
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      const oldIndex = localTasks.findIndex(i => i.id === active.id);
      const newIndex = localTasks.findIndex(i => i.id === over.id);
      if (oldIndex === -1 || newIndex === -1) return;
      const previousItems = localTasks;
      const newItems = arrayMove(localTasks, oldIndex, newIndex);
      setLocalTasks(newItems);
      void runReorderTasks(newItems.map((item) => item.id), previousItems);
    }
  };

  const handleMoveTask = (taskId: string, direction: -1 | 1, siblingIds: string[]) => {
    const siblingIdx = siblingIds.indexOf(taskId);
    const targetSiblingIdx = siblingIdx + direction;
    if (siblingIdx === -1 || targetSiblingIdx < 0 || targetSiblingIdx >= siblingIds.length) return;
    const targetId = siblingIds[targetSiblingIdx];

    const oldIndex = localTasks.findIndex((i) => i.id === taskId);
    const newIndex = localTasks.findIndex((i) => i.id === targetId);
    if (oldIndex === -1 || newIndex === -1) return;
    const previousItems = localTasks;
    const newItems = arrayMove(localTasks, oldIndex, newIndex);
    setLocalTasks(newItems);
    void runReorderTasks(newItems.map((item) => item.id), previousItems);
  };

  const { execute: executeCreateTask, isPending: isCreatingTask } = useAsyncAction(
    async (
      title: string,
      description: string,
      options: {
        status: Task['status'];
        priority: 'low' | 'medium' | 'high';
        dueDate: string;
        parentId: string;
      },
    ) => {
      await createTask(title, description, options);
    },
    {
      errorTitle: 'Failed to create task',
      onSuccess: () => {
        setNewTaskTitle('');
        setNewTaskDesc('');
        setNewTaskStatus('todo');
        setNewTaskPriority('medium');
        setNewTaskDueDate('');
        setIsCreating(false);
        setActiveParentId(null);
      },
    },
  );

  const handleCreateTask = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmedTitle = newTaskTitle.trim();
    if (!trimmedTitle) return;
    await executeCreateTask(trimmedTitle, newTaskDesc.trim(), {
      status: newTaskStatus,
      priority: newTaskPriority,
      dueDate: newTaskDueDate,
      parentId: activeParentId || ''
    });
  };

  const handleCancelCreate = () => {
    setNewTaskTitle('');
    setNewTaskDesc('');
    setNewTaskStatus('todo');
    setNewTaskPriority('medium');
    setNewTaskDueDate('');
    setIsCreating(false);
    setActiveParentId(null);
  };

  const handleUpdateTask = async (id: string, updates: Partial<Task>): Promise<boolean> => {
    try {
      await updateTask(id, updates);
      return true;
    } catch (err: unknown) {
      const description =
        err instanceof Error && err.message
          ? err.message
          : 'An unexpected error occurred.';
      toast({
        title: 'Failed to update task',
        description,
        variant: 'destructive',
      });
      return false;
    }
  };
  const visibleTasks = localTasks.filter((t) => !isPendingDelete(`task:${t.id}`));

  const filteredTasks = visibleTasks
    .filter(t => {
      // Status filter
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      
      // Search filter
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const matchesTitle = t.title.toLowerCase().includes(query);
        const matchesDesc = t.description?.toLowerCase().includes(query);
        if (!matchesTitle && !matchesDesc) return false;
      }
      
      return true;
    });

  // Organize by hierarchy
  const rootTasks = filteredTasks.filter(t => !t.parentId);
  const tasksHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const orderedTaskIds = useMemo(() => {
    const ids: string[] = [];
    for (const root of rootTasks) {
      ids.push(root.id);
      if (expandedTasks[root.id] !== false) {
        for (const sub of filteredTasks) {
          if (sub.parentId === root.id) ids.push(sub.id);
        }
      }
    }
    return ids;
  }, [rootTasks, filteredTasks, expandedTasks]);
  const { registerItemRef: registerTaskRef, focusAfterDelete: focusAfterTaskDelete } =
    useListDeletionFocus<HTMLButtonElement>({
      itemKeys: orderedTaskIds,
      fallbackRef: tasksHeadingRef,
    });

  const handleDeleteTask = (taskId: string) => {
    const target = localTasks.find((t) => t.id === taskId);
    const title = target?.title || 'Untitled Task';
    deferDelete({
      key: `task:${taskId}`,
      title: 'Task deleted',
      description: `"${title}" has been removed.`,
      undoAltText: 'Undo task deletion',
      errorTitle: 'Failed to delete task',
      errorDescriptionFallback: 'Failed to delete task.',
      onFocusAfterHide: () => focusAfterTaskDelete(taskId),
      onCommit: () => deleteTask(taskId),
      onCommitted: () => {
        setLocalTasks((prev) => prev.filter((t) => t.id !== taskId));
      },
    });
  };
  
  const handleAddSubtask = (parentId: string) => {
    setActiveParentId(parentId);
    setIsCreating(true);
    // Scroll to top or just show the form
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="p-6 md:p-8 max-w-4xl mx-auto w-full flex flex-col min-h-full">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
        <div>
          <h1
            ref={tasksHeadingRef}
            tabIndex={-1}
            className="text-2xl font-bold tracking-tight text-surface-900 mb-1 flex items-center gap-2 focus:outline-none"
          >
            <CheckSquare className="h-6 w-6 text-primary-500" />
            Tasks
          </h1>
          <p className="text-surface-600">Manage your spatial analysis objectives and to-dos.</p>
        </div>
        {!isCreating && (
          <Button onClick={() => setIsCreating(true)} className="bg-primary-600 hover:bg-primary-700 text-white shrink-0">
            <Plus className="h-4 w-4 mr-2" /> New Task
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-4 mb-8">
        <div className="relative">
          <label htmlFor="tasks-search-input" className="sr-only">Search tasks by title or description</label>
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-surface-400" />
          <Input 
            id="tasks-search-input"
            name="tasksSearch"
            className="pl-10"
            placeholder="Search tasks by title or description..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search tasks by title or description"
          />
        </div>

        {isCreating && (
          <Card className="p-5 bg-surface-50 border-primary-100 shadow-xl border-2">
            <form onSubmit={handleCreateTask} className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-primary-900">
                  {activeParentId ? 'Add Sub-task' : 'Create New Task'}
                </h2>
                {activeParentId && (
                  <Badge variant="secondary" className="bg-primary-50 text-primary-600 border-none">
                    Adding to: {localTasks.find(t => t.id === activeParentId)?.title}
                  </Badge>
                )}
              </div>
              <div>
                <label htmlFor="new-task-title" className="sr-only">New task title</label>
                <Input 
                  id="new-task-title"
                  name="newTaskTitle"
                  autoFocus
                  type="text" 
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="Task title"
                  aria-label="New task title"
                  className="font-medium"
                />
              </div>
              <div>
                <label htmlFor="new-task-desc" className="sr-only">New task description</label>
                <Textarea 
                  id="new-task-desc"
                  name="newTaskDesc"
                  value={newTaskDesc}
                  onChange={(e) => setNewTaskDesc(e.target.value)}
                  placeholder="Details or description (optional)"
                  aria-label="New task description"
                  rows={3}
                  className="text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="new-task-status" className="text-[10px] font-bold text-surface-500 uppercase tracking-wider ml-1">Status</label>
                  <select
                    id="new-task-status"
                    name="newTaskStatus"
                    value={newTaskStatus}
                    onChange={(e) => setNewTaskStatus(e.target.value as Task['status'])}
                    aria-label="New task status"
                    className="w-full text-sm bg-surface-50 border border-border-control rounded-md py-2 px-3 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                  >
                    <option value="todo">To Do</option>
                    <option value="in_progress">In Progress</option>
                    <option value="done">Done</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="new-task-priority" className="text-[10px] font-bold text-surface-500 uppercase tracking-wider ml-1">Priority</label>
                  <select
                    id="new-task-priority"
                    name="newTaskPriority"
                    value={newTaskPriority}
                    onChange={(e) => setNewTaskPriority(e.target.value as 'low' | 'medium' | 'high')}
                    aria-label="New task priority"
                    className="w-full text-sm bg-surface-50 border border-border-control rounded-md py-2 px-3 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="new-task-due-date" className="text-[10px] font-bold text-surface-500 uppercase tracking-wider ml-1">Due Date</label>
                  <Input 
                    id="new-task-due-date"
                    name="newTaskDueDate"
                    type="date" 
                    value={newTaskDueDate}
                    onChange={(e) => setNewTaskDueDate(e.target.value)}
                    aria-label="New task due date"
                    className="text-sm"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <Button type="button" variant="ghost" onClick={handleCancelCreate} disabled={isCreatingTask}>
                  Cancel
                </Button>
                <Button type="submit" disabled={!newTaskTitle.trim() || isCreatingTask} className="bg-primary-600 hover:bg-primary-700">
                  {isCreatingTask && <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />}
                  {activeParentId ? 'Add Sub-task' : 'Save Task'}
                </Button>
              </div>
            </form>
          </Card>
        )}
      </div>

      {/* Filter & Sort Controls */}
      {!isLoading && !error && localTasks.length > 0 && (
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-6 bg-surface-50 p-3 rounded-xl border border-surface-200">
          <div className="flex flex-col sm:flex-row gap-4">
            <ToggleGroup label="Filter tasks by status" className="flex items-center gap-1.5 p-1 bg-surface-50 rounded-lg border border-surface-200">
               {(['all', 'todo', 'in_progress', 'done'] as const).map((f) => (
                <ToggleButton
                  key={f}
                  pressed={statusFilter === f}
                  onClick={() => setStatusFilter(f)}
                  className={cn(
                    "text-[10px] font-bold uppercase tracking-wider px-3 py-1.5 rounded-md transition-all", 
                    statusFilter === f 
                      ? "bg-surface-50 text-primary-600 shadow-sm ring-1 ring-surface-200" 
                      : "text-surface-400 hover:text-surface-600"
                  )}
                >
                  {f === 'all' ? 'All' : f.replace('_', ' ')}
                </ToggleButton>
              ))}
            </ToggleGroup>

            <ToggleGroup label="Filter tasks by priority" className="flex items-center gap-1.5 p-1 bg-surface-50 rounded-lg border border-surface-200">
               {(['all', 'low', 'medium', 'high'] as const).map((p) => (
                <ToggleButton
                  key={p}
                  pressed={filterPriority === p}
                  onClick={() => setFilterPriority(p)}
                  className={cn(
                    "text-[10px] font-bold uppercase tracking-wider px-3 py-1.5 rounded-md transition-all", 
                    filterPriority === p 
                      ? "bg-surface-50 text-state-warning shadow-sm ring-1 ring-surface-200" 
                      : "text-surface-400 hover:text-surface-600"
                  )}
                >
                  {p}
                </ToggleButton>
              ))}
            </ToggleGroup>
          </div>
          
          <div className="flex items-center gap-2 mt-2 lg:mt-0">
             <span className="text-[10px] font-bold uppercase tracking-widest text-surface-400 whitespace-nowrap">Sort:</span>
             <select 
               className="text-[11px] font-medium bg-surface-50 border border-border-control rounded-lg py-1.5 pl-2 pr-8 focus:outline-none focus:ring-1 focus:ring-primary-500"
               value={sortBy}
               onChange={(e) => setSortBy(e.target.value as 'order' | 'priority' | 'dueDate')}
             >
               <option value="order">Custom Order</option>
               <option value="priority">Priority Status</option>
               <option value="dueDate">Due Date</option>
             </select>
          </div>
        </div>
      )}

      {/* Task List */}
      <div className="flex-1">
        <CollectionStateView
          isLoading={isLoading}
          error={error}
          onRetry={refetch}
          errorTitle="Failed to load tasks"
          isEmpty={visibleTasks.length === 0 && !isCreating}
          emptyFallback={
            <div className="text-center p-12 bg-surface-50 border border-surface-200 rounded-xl border-dashed relative overflow-hidden">
              <CheckSquare className="w-12 h-12 text-surface-300 mx-auto mb-3" />
              <h2 className="text-sm font-semibold text-surface-900">No tasks yet</h2>
              <p className="text-xs text-surface-600 mt-1 mb-4">Add tasks to keep track of your work.</p>
              <Button onClick={() => setIsCreating(true)} variant="secondary">
                <Plus className="w-4 h-4 mr-2" /> Create First Task
              </Button>
            </div>
          }
        >
          {rootTasks.length === 0 && tasks.length > 0 ? (
            <div className="text-center p-12 text-surface-500 bg-surface-50 rounded-xl">
               <Search className="w-8 h-8 text-surface-300 mx-auto mb-2 opacity-50" />
               <p className="text-sm">No tasks match your current filters.</p>
               <Button variant="link" size="sm" onClick={() => { setStatusFilter('all'); setFilterPriority('all'); setSearchQuery(''); }} className="mt-1 text-primary-600 font-bold uppercase tracking-widest text-[10px]">
                 Clear all filters
               </Button>
            </div>
          ) : (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext items={filteredTasks.map(t => t.id)} strategy={verticalListSortingStrategy}>
                <div className="space-y-1">
                  {rootTasks.map((task, rootIdx) => {
                    const rootIds = rootTasks.map((t) => t.id);
                    const subTasks = filteredTasks.filter(t => t.parentId === task.id);
                    const subTaskIds = subTasks.map((st) => st.id);
                    const incompleteSubtasks = subTasks.filter(st => st.status !== 'done');
                    const isExpanded = expandedTasks[task.id] !== false; // Default expanded if not explicitly collapsed
                    
                    return (
                      <React.Fragment key={task.id}>
                        <SortableTaskItem 
                          task={task} 
                          onUpdate={handleUpdateTask}
                          onDeleteRequest={handleDeleteTask}
                          onAddSubtask={handleAddSubtask}
                          subtaskCount={subTasks.length}
                          incompleteSubtaskCount={incompleteSubtasks.length}
                          isExpanded={isExpanded}
                          onToggleExpand={() => toggleExpand(task.id)}
                          position={rootIdx + 1}
                          total={rootTasks.length}
                          onMovePrev={() => handleMoveTask(task.id, -1, rootIds)}
                          onMoveNext={() => handleMoveTask(task.id, 1, rootIds)}
                          deleteButtonRef={registerTaskRef(task.id)}
                        />
                        {/* Render subtasks */}
                        {isExpanded && subTasks.map((subTask, subIdx) => (
                          <SortableTaskItem 
                            key={subTask.id}
                            task={subTask}
                            onUpdate={handleUpdateTask}
                            onDeleteRequest={handleDeleteTask}
                            isSubtask
                            position={subIdx + 1}
                            total={subTasks.length}
                            onMovePrev={() => handleMoveTask(subTask.id, -1, subTaskIds)}
                            onMoveNext={() => handleMoveTask(subTask.id, 1, subTaskIds)}
                            deleteButtonRef={registerTaskRef(subTask.id)}
                          />
                        ))}
                      </React.Fragment>
                    );
                  })}
                </div>
              </SortableContext>
            </DndContext>
          )}
        </CollectionStateView>
      </div>
    </div>
  );
};
