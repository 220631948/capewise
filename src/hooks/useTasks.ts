/**
 * ============================================================
 * FILE: src/hooks/useTasks.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's hooks layer, contributing to overall system architecture.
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
 * FILE: src/hooks/useTasks.ts
 * PURPOSE:
 *   Manages tasks persisted in the Firestore `tasks` collection, scoped to the
 *   signed-in user (ownerUid).
 *   Provides fetch, create, update, delete, and reorder operations plus
 *   client-side priority filtering and sorting.
 *
 * RESPONSIBILITIES:
 *   - Fetch tasks owned by the current user
 *   - Create, update, delete, and reorder tasks (with subtask support)
 *   - Apply priority filter and order/priority/dueDate sorting
 *   - Optimistic reorder updates with Firestore order fields
 *
 * ARCHITECTURE ROLE:
 *   Task pipeline data-access hook used by the task management UI.
 *
 * KEY ELEMENTS:
 *   - Task interface
 *   - useTasks()
 *   - createTask / updateTask / deleteTask / reorderTasks
 *   - filteredAndSortedTasks, rawTasks
 *
 * DEPENDENCIES:
 *   - @/lib/safeFirestore (getDocs, setDoc, updateDoc)
 *   - @/lib/firebase (db), @/contexts/AuthContext
 *   - firebase/firestore (query, where, doc, deleteDoc, serverTimestamp)
 *
 * DATA FLOW:
 *   Input:
 *     authenticated user (ownerUid filter); priority/sort preferences
 *   Output:
 *     filteredAndSortedTasks list; writes to the `tasks` collection
 *
 * CHANGE NOTES:
 *   - Subtasks are parented via parentId and ordered within their group
 *   - updateTask/deleteTask apply optimistic local state changes
 *
 * AI AGENT NOTES:
 *   - priorityScore map drives priority sorting (high=3, medium=2, low=1).
 * ============================================================
 */
import { getDocs } from '@/lib/safeFirestore';
import { useState, useCallback, useEffect, useMemo } from 'react';
import { collection, query, where, doc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { setDoc, updateDoc } from '../lib/safeFirestore';
import { db } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';

export interface Task {
  id: string;
  ownerUid: string;
  title: string;
  description?: string;
  status: 'todo' | 'in_progress' | 'done';
  priority: 'low' | 'medium' | 'high';
  dueDate?: string;
  parentId?: string;
  order: number;
  createdAt: unknown;
  updatedAt: unknown;
}

export function useTasks() {
  const { user } = useAuth();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [filterPriority, setFilterPriority] = useState<Task['priority'] | 'all'>('all');
  const [sortBy, setSortBy] = useState<'order' | 'priority' | 'dueDate'>('order');

  const fetchTasks = useCallback(async () => {
    if (!user) return;
    setIsLoading(true);
    try {
      const q = query(
        collection(db, 'tasks'),
        where('ownerUid', '==', user.uid)
      );
      const snap = await getDocs(q);
      const data = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Task));
      
      setTasks(data);
    } catch (err) {
      console.error('Failed to fetch tasks:', err);
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  const filteredAndSortedTasks = useMemo(() => {
    return tasks
      .filter(t => filterPriority === 'all' || t.priority === filterPriority)
      .sort((a, b) => {
        if (sortBy === 'priority') {
          const priorityScore = { high: 3, medium: 2, low: 1 };
          return priorityScore[b.priority] - priorityScore[a.priority];
        }
        if (sortBy === 'dueDate') {
          if (!a.dueDate) return 1;
          if (!b.dueDate) return -1;
          return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
        }
        return (a.order ?? 0) - (b.order ?? 0);
      });
  }, [tasks, filterPriority, sortBy]);

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks]);

  const createTask = async (
    title: string, 
    description?: string, 
    options?: { priority?: 'low' | 'medium' | 'high', dueDate?: string, parentId?: string }
  ) => {
    if (!user) return;
    const id = crypto.randomUUID();
    
    // For order, we separate main tasks and subtasks for consistency
    const relevantTasks = tasks.filter(t => t.parentId === options?.parentId);
    const order = relevantTasks.length > 0 ? Math.max(...relevantTasks.map(t => t.order || 0)) + 1 : 0;
    
    const newTask: Task = {
      id,
      ownerUid: user.uid,
      title,
      description: description || '',
      status: 'todo',
      priority: options?.priority || 'medium',
      dueDate: options?.dueDate || '',
      parentId: options?.parentId || '',
      order,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    
    await setDoc(doc(db, 'tasks', id), newTask);
    await fetchTasks();
  };

  const updateTask = async (id: string, updates: Partial<Task>) => {
    if (!user) return;
    await updateDoc(doc(db, 'tasks', id), {
      ...updates,
      updatedAt: serverTimestamp()
    });
    // optimistic
    setTasks(prev => prev.map(t => t.id === id ? { ...t, ...updates } : t));
  };

  const deleteTask = async (id: string) => {
    if (!user) return;
    await deleteDoc(doc(db, 'tasks', id));
    setTasks(prev => prev.filter(t => t.id !== id));
  };

  const reorderTasks = async (orderedIds: string[]) => {
    if (!user) return;
    setTasks(prev => {
      const copy = [...prev];
      copy.sort((a, b) => {
        const indexA = orderedIds.indexOf(a.id);
        const indexB = orderedIds.indexOf(b.id);
        if (indexA === -1 && indexB === -1) return 0;
        if (indexA === -1) return 1;
        if (indexB === -1) return -1;
        return indexA - indexB;
      });
      return copy.map((t, i) => ({ ...t, order: i }));
    });

    try {
      await Promise.all(
        orderedIds.map((id, index) => 
          updateDoc(doc(db, 'tasks', id), { order: index, updatedAt: serverTimestamp() })
        )
      );
    } catch (err) {
      console.error('Failed to reorder:', err);
      await fetchTasks();
    }
  };

  return { 
    tasks: filteredAndSortedTasks, 
    rawTasks: tasks,
    isLoading, 
    filterPriority, 
    setFilterPriority, 
    sortBy, 
    setSortBy, 
    createTask, 
    updateTask, 
    deleteTask, 
    reorderTasks 
  };
}
