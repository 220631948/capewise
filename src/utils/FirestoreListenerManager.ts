import { onSnapshot, Query, QuerySnapshot, FirestoreError } from 'firebase/firestore';

type ListenerCallback<T> = (snapshot: T) => void;
type ErrorCallback = (error: FirestoreError) => void;

class FirestoreListenerManager {
  private static instance: FirestoreListenerManager;
  private activeSubscriptions = new Map<string, { unsubscribe: () => void; id: string; }>();
  private readonly MAX_ACTIVE_LISTENERS = 15;

  private constructor() {}

  static getInstance(): FirestoreListenerManager {
    if (!this.instance) {
      this.instance = new FirestoreListenerManager();
    }
    return this.instance;
  }

  subscribeQuery(
    id: string,
    queryObj: Query<any, any>,
    onNext: ListenerCallback<QuerySnapshot<any>>,
    onError?: ErrorCallback
  ): () => void {
    if (this.activeSubscriptions.has(id)) {
      this.activeSubscriptions.get(id)?.unsubscribe();
    }

    if (this.activeSubscriptions.size >= this.MAX_ACTIVE_LISTENERS) {
      console.warn(`[FirestoreListenerManager] Max active listeners reached (${this.MAX_ACTIVE_LISTENERS}). Expect potential performance or billing spikes.`);
    }

    const unsubscribe = onSnapshot(
      queryObj,
      (snapshot) => {
        onNext(snapshot);
      },
      (error) => {
        console.warn(`[Firestore Subscription Error Caught for ${id}]:`, error.message);
        if (onError) onError(error);
      }
    );

    this.activeSubscriptions.set(id, { unsubscribe, id });

    return () => {
      const entry = this.activeSubscriptions.get(id);
      if (entry) {
        entry.unsubscribe();
        this.activeSubscriptions.delete(id);
      }
    };
  }

  clearAll() {
    this.activeSubscriptions.forEach((sub) => sub.unsubscribe());
    this.activeSubscriptions.clear();
  }
}

export const firestoreManager = FirestoreListenerManager.getInstance();
