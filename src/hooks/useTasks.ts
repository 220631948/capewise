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
import { useOptionalAuth } from '../contexts/AuthContext';

export interface Task {
  id: string;
  ownerUid: string;
  tenantId?: string;
  title: string;
  description?: string;
  status: 'todo' | 'in_progress' | 'done';
  priority: 'low' | 'medium' | 'high';
  dueDate?: string;
  parentId?: string;
  order: number;
  createdAt: unknown;
  updatedAt: unknown;
  // Provenance contract (P1): source, provider, retrieval timestamp, CRS,
  // confidence, and limitation.
  provenance?: {
    source?: string;
    provider?: string;
    retrievedAt?: string;
    crs?: string;
    confidence?: number;
    limitation?: string;
  };
}

export function useTasks() {
  const { user = null } = useOptionalAuth() ?? {};
  const [tasks, setTasks] = useState<Task[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterPriority, setFilterPriority] = useState<Task['priority'] | 'all'>('all');
  const [sortBy, setSortBy] = useState<'order' | 'priority' | 'dueDate'>('order');

  const fetchTasks = useCallback(async () => {
    if (!user) {
      setTasks([]);
      setError(null);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const tenantScope = (user as { tenantId?: string }).tenantId || user.uid;
      const tenantQuery = query(
        collection(db, 'tasks'),
        where('tenantId', '==', tenantScope)
      );
      const ownerQuery = query(
        collection(db, 'tasks'),
        where('ownerUid', '==', user.uid)
      );
      const [tenantSnap, ownerSnap] = await Promise.all([
        getDocs(tenantQuery),
        getDocs(ownerQuery).catch(() => null),
      ]);

      const merged = new Map<string, Task>();
      for (const d of tenantSnap.docs) {
        merged.set(d.id, { id: d.id, ...d.data() } as Task);
      }
      if (ownerSnap) {
        for (const d of ownerSnap.docs) {
          const item = { id: d.id, ...d.data() } as Task;
          // Include legacy un-backfilled owner tasks without leaking foreign tenants
          if (!item.tenantId || item.tenantId === tenantScope) {
            merged.set(d.id, item);
          }
        }
      }

      setTasks(Array.from(merged.values()));
    } catch (err: unknown) {
      console.error('Failed to fetch tasks:', err);
      setError(err instanceof Error ? err.message : 'Failed to load tasks.');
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
      tenantId: (user as { tenantId?: string }).tenantId || user.uid,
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
    error,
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
