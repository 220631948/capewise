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
