import { useState, useCallback, useEffect } from 'react';
import { collection, query, where, doc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { setDoc, updateDoc, getDocs } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { withFirestoreRetry } from '@/lib/firestoreRetry';

export interface SavedProject {
  id: string;
  ownerUid: string;
  tenantId?: string;
  title: string;
  description: string;
  privacy: 'private' | 'shared' | 'public';
  status: 'active' | 'archived';
  tags: string[];
  pinnedMapId?: string;
  linkedSavedMapIds: string[];
  bookmarkIds: string[];
  sourceRefs: string[];
  mapState?: any;
  createdAt: any;
  updatedAt: any;
}

export function useProjects() {
  const { user } = useAuth();
  const [projects, setProjects] = useState<SavedProject[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchProjects = useCallback(async () => {
    if (!user) return;
    setIsLoading(true);
    setError(null);
    try {
      const q = query(
        collection(db, 'saved_projects'),
        where('tenantId', '==', user.tenantId || user.uid)
      );
      const snap = await withFirestoreRetry(() => getDocs(q));
      const data = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as SavedProject));
      data.sort((a, b) => {
        const timeA = a.updatedAt?.toMillis ? a.updatedAt.toMillis() : (a.updatedAt?.seconds ? a.updatedAt.seconds * 1000 : 0);
        const timeB = b.updatedAt?.toMillis ? b.updatedAt.toMillis() : (b.updatedAt?.seconds ? b.updatedAt.seconds * 1000 : 0);
        return timeB - timeA;
      });
      setProjects(data);
    } catch (err: any) {
      console.warn('Projects load error (handled gracefully):', err);
      setError(err.message || 'Failed to load projects.');
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setProjects([]);
      setIsLoading(false);
      setError(null);
    } else {
      fetchProjects();
    }
  }, [user, fetchProjects]);

  const createProject = async (title: string, description: string = '') => {
    if (!user) throw new Error("Must be logged in.");
    const id = crypto.randomUUID();
    const newProject: SavedProject = {
      id,
      ownerUid: user.uid,
      tenantId: user.tenantId || user.uid,
      title,
      description,
      privacy: 'private',
      status: 'active',
      tags: [],
      linkedSavedMapIds: [],
      bookmarkIds: [],
      sourceRefs: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    
    await setDoc(doc(db, 'saved_projects', id), newProject);
    await fetchProjects();
    return id;
  };

  const updateProject = async (id: string, updates: Partial<SavedProject>) => {
    if (!user) return;
    await updateDoc(doc(db, 'saved_projects', id), {
      ...updates,
      updatedAt: serverTimestamp()
    });
    await fetchProjects();
  };

  const deleteProject = async (id: string) => {
    if (!user) return;
    await deleteDoc(doc(db, 'saved_projects', id));
    await fetchProjects();
  };

  const linkSavedMap = async (projectId: string, mapId: string) => {
     if (!user) return;
     const project = projects.find(p => p.id === projectId);
     if (project && !project.linkedSavedMapIds.includes(mapId)) {
        await updateProject(projectId, { linkedSavedMapIds: [...project.linkedSavedMapIds, mapId]});
     }
  };

  const unlinkSavedMap = async (projectId: string, mapId: string) => {
     if (!user) return;
     const project = projects.find(p => p.id === projectId);
     if (project && project.linkedSavedMapIds.includes(mapId)) {
        await updateProject(projectId, { linkedSavedMapIds: project.linkedSavedMapIds.filter(id => id !== mapId)});
     }
  };

  return { projects, isLoading, error, fetchProjects, createProject, updateProject, deleteProject, linkSavedMap, unlinkSavedMap };
}
