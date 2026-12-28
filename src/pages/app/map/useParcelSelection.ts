/**
 * ============================================================
 * FILE: src/pages/app/map/useParcelSelection.ts
 * PURPOSE:
 *   Owns the parcel-selection and property-drawer state cluster
 *   extracted from MapPage.tsx (Slice 1, Stage 1). Behaviour-preserving
 *   move — the values, setters and initial values are identical to the
 *   inline declarations this replaces, so every consumer sees the same
 *   contract.
 *
 * RESPONSIBILITIES:
 *   - Hold drawerOpen / selectedErf / popupInfo, the site-assembly +
 *     3D-envelope cluster, rightDrawerTab + drawerMounted, and the
 *     isFetchingFeature flag, each with its setter
 *   - Keep all handlers, effects and URL-synchronisation in MapPage
 *     (the host): this hook returns state + setters only, matching the
 *     pattern proven by useMapChromeState, useRadiusAnalysis and
 *     useDrawingAuthoring
 *
 * ARCHITECTURE ROLE:
 *   React hook consumed by MapPage (src/pages/app/MapPage.tsx). No inputs;
 *   returns the ten parcel-selection state slots owned by MapPage. High-
 *   frequency hover state (hoveredFeature / hoveredParcel) lives in
 *   src/store/mapHoverStore.ts to avoid 60fps root re-renders.
 *
 * KEY ELEMENTS:
 *   - useParcelSelection()
 *
 * DEPENDENCIES:
 *   - react (useState)
 *   - type ParcelRecord from @/types/domain
 *   - type AssembledParcel / BulkScenario from @/types/siteAssembly
 *   - type RightDetailDrawerTab from @/components/map/RightDetailDrawer
 *
 * DATA FLOW:
 *   Input: none.
 *   Output: { drawerOpen, setDrawerOpen, selectedErf, setSelectedErf,
 *   popupInfo, setPopupInfo, assembledParcels, setAssembledParcels,
 *   is3dEnvelopeActive, setIs3dEnvelopeActive, is3dSetbacksActive,
 *   setIs3dSetbacksActive, envelopeScenario, setEnvelopeScenario,
 *   rightDrawerTab, setRightDrawerTab, drawerMounted, setDrawerMounted,
 *   isFetchingFeature, setIsFetchingFeature }.
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Moved hoveredFeature and hoveredParcel out into
 *     src/store/mapHoverStore.ts so 60fps pointer tracking no longer
 *     re-renders MapPage.
 *   - 2026-11-30: Extracted from MapPage.tsx (Slice 1, Stage 1 commit 2).
 *     Defaults preserved: drawer closed, no selection, no popup,
 *     empty assembly, 3D envelope + setbacks inactive, no scenario,
 *     drawer tab 'overview', drawer unmounted, fetch flag clear.
 *
 * AI AGENT NOTES:
 *   - popupInfo carries untyped feature payloads (`any`) exactly as
 *     MapPage declared them; typing them is a follow-up, not a behaviour
 *     change this extraction may make.
 *   - drawerMounted is a chunk-loading latch read by effects in MapPage —
 *     keep the setter identity stable across renders (useState does).
 * ============================================================
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- payload shapes preserved verbatim from MapPage; typing them is a separate concern */
import { useState } from 'react';
import type { ParcelRecord } from '@/types/domain';
import type { AssembledParcel, BulkScenario } from '@/types/siteAssembly';
import type { RightDetailDrawerTab } from '@/components/map/RightDetailDrawer';

export function useParcelSelection() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedErf, setSelectedErf] = useState<ParcelRecord | null>(null);
  const [popupInfo, setPopupInfo] = useState<{ lngLat: [number, number]; feature: any; layerId: string } | null>(null);
  // Site Assembly State & 3D Envelope Modeling
  const [assembledParcels, setAssembledParcels] = useState<AssembledParcel[]>([]);
  const [is3dEnvelopeActive, setIs3dEnvelopeActive] = useState<boolean>(false);
  const [is3dSetbacksActive, setIs3dSetbacksActive] = useState<boolean>(false);
  const [heightMode, setHeightMode] = useState<'wallPlate' | 'roof'>('wallPlate');
  const [envelopeScenario, setEnvelopeScenario] = useState<BulkScenario | null>(null);
  const [rightDrawerTab, setRightDrawerTab] = useState<RightDetailDrawerTab>('overview');
  const [drawerMounted, setDrawerMounted] = useState(false);
  const [isFetchingFeature, setIsFetchingFeature] = useState(false);

  return {
    drawerOpen, setDrawerOpen,
    selectedErf, setSelectedErf,
    popupInfo, setPopupInfo,
    assembledParcels, setAssembledParcels,
    is3dEnvelopeActive, setIs3dEnvelopeActive,
    is3dSetbacksActive, setIs3dSetbacksActive,
    heightMode, setHeightMode,
    envelopeScenario, setEnvelopeScenario,
    rightDrawerTab, setRightDrawerTab,
    drawerMounted, setDrawerMounted,
    isFetchingFeature, setIsFetchingFeature,
  };
}