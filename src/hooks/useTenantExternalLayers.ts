/**
 * ============================================================
 * FILE: src/hooks/useTenantExternalLayers.ts
 * PURPOSE:
 *   Manages tenant-scoped external geospatial layer definitions
 *   (WMS, WMTS, WFS, XYZ, VectorTile, FeatureServer, GeoJSON) stored
 *   in the Firestore `external_layers` collection so saved layers
 *   persist across reloads and stay isolated per tenant.
 *
 * RESPONSIBILITIES:
 *   - Hydrate and live-subscribe to `external_layers` filtered by tenantId
 *   - Persist validated ExternalMapSourceContract records to Firestore
 *     with ownerUid and tenantId (zero undefined payload fields)
 *   - Delete external layers owned by the user or tenant
 *
 * ARCHITECTURE ROLE:
 *   Consumed by MapPage to hydrate external layers into SourceManager
 *   and LayerPanel.
 *
 * KEY ELEMENTS:
 *   - TenantExternalLayerDoc interface
 *   - useTenantExternalLayers() hook
 *   - toFirestoreExternalLayerPayload() pure serializer
 *
 * DEPENDENCIES:
 *   - firebase/firestore (doc, setDoc, deleteDoc, serverTimestamp)
 *   - @/lib/firebase (db)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/contexts/useProfile (useProfile)
 *   - ./useTenantFirestoreCollection
 *   - @/utils/ogcContractBuilder (ExternalMapSourceContract)
 * ============================================================
 */

import { useCallback, useMemo } from 'react';
import { doc, serverTimestamp } from 'firebase/firestore';
import { setDoc, deleteDoc } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { useTenantFirestoreCollection } from '@/hooks/useTenantFirestoreCollection';
import type { ExternalMapSourceContract } from '@/utils/ogcContractBuilder';

export const EXTERNAL_LAYERS_COLLECTION = 'external_layers';

export interface TenantExternalLayerDoc {
  id: string;
  tenantId: string;
  ownerUid: string;
  label: string;
  serviceType: ExternalMapSourceContract['serviceType'];
  sourceUrl: string;
  selectedLayer: string | null;
  selectedStyle: string | null;
  selectedCrs: string | null;
  useProxy: boolean;
  contract: ExternalMapSourceContract;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export function toFirestoreExternalLayerPayload(
  contract: ExternalMapSourceContract,
  tenantId: string,
  ownerUid: string,
): Omit<TenantExternalLayerDoc, 'createdAt' | 'updatedAt'> {
  return {
    id: contract.id,
    tenantId,
    ownerUid,
    label: contract.label,
    serviceType: contract.serviceType,
    sourceUrl: contract.sourceUrl,
    selectedLayer: contract.selectedLayer ?? null,
    selectedStyle: contract.selectedStyle ?? null,
    selectedCrs: contract.selectedCrs ?? null,
    useProxy: Boolean(contract.useProxy),
    contract: {
      id: contract.id,
      label: contract.label,
      category: contract.category,
      status: contract.status,
      health: contract.health,
      mapLibreSource: contract.mapLibreSource ?? null,
      mapLibreLayers: Array.isArray(contract.mapLibreLayers) ? contract.mapLibreLayers : [],
      license: contract.license || 'External OGC Service',
      attribution: contract.attribution || `External ${contract.serviceType}`,
      coverage: contract.coverage || 'External',
      isRenderable: true,
      isQueryable: Boolean(contract.isQueryable),
      userMessages: Array.isArray(contract.userMessages) ? contract.userMessages : [],
      serviceType: contract.serviceType,
      sourceUrl: contract.sourceUrl,
      selectedLayer: contract.selectedLayer ?? null,
      selectedStyle: contract.selectedStyle ?? null,
      selectedCrs: contract.selectedCrs ?? null,
      useProxy: Boolean(contract.useProxy),
    },
  };
}

export function useTenantExternalLayers() {
  const { user = null } = useOptionalAuth() ?? {};
  const { profile } = useProfile();

  const effectiveTenantId = profile?.tenantId || user?.uid || null;

  const { items, isLoading, error, fetchItems } =
    useTenantFirestoreCollection<TenantExternalLayerDoc>({
      collectionName: EXTERNAL_LAYERS_COLLECTION,
      listenerPrefix: 'external-layers',
      errorFallback: 'Failed to load external layers',
      enabled: Boolean(user && effectiveTenantId),
    });

  const externalLayers = useMemo<ExternalMapSourceContract[]>(() => {
    const result: ExternalMapSourceContract[] = [];
    for (const item of items) {
      if (item.contract && item.contract.id && item.contract.mapLibreSource) {
        result.push({
          ...item.contract,
          isRenderable: true,
          mapLibreLayers: Array.isArray(item.contract.mapLibreLayers)
            ? item.contract.mapLibreLayers
            : [],
        });
      }
    }
    return result;
  }, [items]);

  const saveExternalLayer = useCallback(
    async (contract: ExternalMapSourceContract): Promise<void> => {
      if (!user || !effectiveTenantId) return;
      const payload = toFirestoreExternalLayerPayload(contract, effectiveTenantId, user.uid);
      const ref = doc(db, EXTERNAL_LAYERS_COLLECTION, contract.id);
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    },
    [user, effectiveTenantId],
  );

  const deleteExternalLayer = useCallback(
    async (layerId: string): Promise<void> => {
      if (!user || !effectiveTenantId || !layerId) return;
      const ref = doc(db, EXTERNAL_LAYERS_COLLECTION, layerId);
      await deleteDoc(ref);
    },
    [user, effectiveTenantId],
  );

  return {
    externalLayers,
    isLoading,
    error,
    saveExternalLayer,
    deleteExternalLayer,
    refetchExternalLayers: fetchItems,
  };
}
