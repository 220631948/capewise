import { useEffect, useRef } from 'react';
import { Query, QuerySnapshot, FirestoreError } from 'firebase/firestore';
import { firestoreManager } from '@/utils/FirestoreListenerManager';

export function useSafeFirestoreListener(
  listenerId: string,
  queryObj: Query<any, any> | null,
  onNext: (snapshot: QuerySnapshot<any>) => void,
  onError?: (error: FirestoreError) => void,
  deps: any[] = []
) {
  const onNextRef = useRef(onNext);
  const onErrorRef = useRef(onError);

  // Maintain stable closure references to handle quick prop/state updates without resetting subscription
  useEffect(() => {
    onNextRef.current = onNext;
  }, [onNext]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    if (!queryObj) return;

    let isMounted = true;
    let unsubscribe: (() => void) | null = null;

    try {
      unsubscribe = firestoreManager.subscribeQuery(
        listenerId,
        queryObj,
        (snapshot) => {
          if (!isMounted) return;
          try {
            onNextRef.current(snapshot);
          } catch (callbackErr) {
            console.error(`[useSafeFirestoreListener] Error inside onNext callback for ${listenerId}:`, callbackErr);
          }
        },
        (error) => {
          if (!isMounted) return;
          console.warn(`[useSafeFirestoreListener] Subscription error details for listener ${listenerId}:`, error);
          if (onErrorRef.current) {
            try {
              onErrorRef.current(error);
            } catch (errHook) {
              console.error(`[useSafeFirestoreListener] Error inside error-reporter callback for ${listenerId}:`, errHook);
            }
          }
        }
      );
    } catch (err) {
      console.error(`[useSafeFirestoreListener] Fatal exception setup during subscription for ${listenerId}:`, err);
    }

    return () => {
      isMounted = false;
      if (unsubscribe) {
        try {
          unsubscribe();
        } catch (cleanupErr) {
          console.warn(`[useSafeFirestoreListener] Subscription cleanup exception for ${listenerId}:`, cleanupErr);
        }
      }
    };
    // eslint-disable-next-line
  }, [listenerId, ...deps]);
}
