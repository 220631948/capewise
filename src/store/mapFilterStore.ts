/**
 * ============================================================
 * FILE: src/store/mapFilterStore.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's store layer, contributing to overall system architecture.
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
 * FILE: src/store/mapFilterStore.ts
 * PURPOSE:
 *   Lightweight module-level external store for the municipality filter
 *   used to scope map layers. Implements a getState/subscribe interface
 *   compatible with React's useSyncExternalStore, avoiding a Zustand
 *   dependency for this single concern.
 *
 * RESPONSIBILITIES:
 *   - Hold selectedMunicipality, availableMunicipalities, and isLoading.
 *   - setMunicipality / clearMunicipality mutate selection and notify listeners.
 *   - fetchMunicipalities loads the Western Cape municipality list (currently
 *     a hardcoded fallback array) once.
 *   - Provide the useMapFilterStore() hook bound to the external store.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by src/components/map/FilterPanel.tsx and
 *   src/hooks/useMunicipalityFilter.ts to drive municipality-scoped filtering.
 *
 * KEY ELEMENTS:
 *   - StoreType (state shape)
 *   - mapFilterStore object (getState, subscribe, setMunicipality,
 *     clearMunicipality, fetchMunicipalities)
 *   - useMapFilterStore() hook (useSyncExternalStore wrapper)
 *
 * DEPENDENCIES:
 *   - react (useSyncExternalStore)
 *
 * DATA FLOW:
 *   Input:
 *     FilterPanel / useMunicipalityFilter call setMunicipality or
 *     clearMunicipality; fetchMunicipalities is invoked to populate the list.
 *   Output:
 *     The hook re-renders subscribers with the latest state snapshot.
 *
 * CHANGE NOTES:
 *   - fetchMunicipalities returns a static list with no live network source;
 *     the try/catch is vestigial and both branches return the same array.
 *   - subscribe returns a cleanup that removes the listener from the Set.
 *
 * AI AGENT NOTES:
 *   - Keep the external-store API; do not convert casually to Zustand.
 *   - The municipality list is hardcoded — coordinate with any real data
 *     source before changing it.
 * ============================================================
 */
import { useSyncExternalStore } from 'react';

type StoreType = {
  selectedMunicipality: string | null;
  availableMunicipalities: string[];
  isLoading: boolean;
};

let state: StoreType = {
  selectedMunicipality: null,
  availableMunicipalities: [],
  isLoading: false,
};

type Listener = () => void;
const listeners = new Set<Listener>();

export const mapFilterStore = {
  getState: () => state,
  subscribe: (listener: Listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  setMunicipality: (municipality: string | null) => {
    state = { ...state, selectedMunicipality: municipality };
    listeners.forEach(l => l());
  },
  clearMunicipality: () => {
    state = { ...state, selectedMunicipality: null };
    listeners.forEach(l => l());
  },
  fetchMunicipalities: async () => {
    if (state.availableMunicipalities.length > 0 || state.isLoading) return;
    
    state = { ...state, isLoading: true };
    listeners.forEach(l => l());

    try {
      state = { 
        ...state, 
        availableMunicipalities: [
          'City of Cape Town', 'Stellenbosch', 'Drakenstein', 'George', 'Saldanha Bay', 
          'Mossel Bay', 'Overstrand', 'Knysna', 'Breede Valley', 'Swartland'
        ],
        isLoading: false 
      };
    } catch (e) {
      console.error('Failed to fetch live municipalities, using fallback', e);
      state = { 
        ...state, 
        isLoading: false, 
        availableMunicipalities: [
          'City of Cape Town', 'Stellenbosch', 'Drakenstein', 'George', 'Saldanha Bay', 
          'Mossel Bay', 'Overstrand', 'Knysna', 'Breede Valley', 'Swartland'
        ] 
      };
    }
    listeners.forEach(l => l());
  }
};

export function useMapFilterStore() {
  return useSyncExternalStore(mapFilterStore.subscribe, mapFilterStore.getState);
}
