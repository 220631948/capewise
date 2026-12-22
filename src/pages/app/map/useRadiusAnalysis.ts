/**
 * FILE: src/pages/app/map/useRadiusAnalysis.ts
 * PURPOSE: Legacy radius analysis hook stub.
 *   useRadiusAnalysis was removed in cleanup batch 2 but is still imported
   behind the 'capewise:legacy-radius' localStorage kill-switch in MapPage.tsx.
   This stub preserves the import path for typecheck while the legacy path
   remains dormant.
 */

export interface RadiusAnalysisState {
  radiusResults: unknown;
  setRadiusResults: (v: unknown) => void;
  analysisRadius: number;
  setAnalysisRadius: (v: number) => void;
  analysisCenter: [number, number] | null;
  setAnalysisCenter: (v: [number, number]) => void;
  isAnalyzing: boolean;
  setIsAnalyzing: (v: boolean) => void;
  radiusBuffer: unknown;
  setRadiusBuffer: (v: unknown) => void;
}

/**
 * useRadiusAnalysis — legacy radius analysis hook.
 * Dormant: only used when localStorage 'capewise:legacy-radius' === '1'.
 */
export function useRadiusAnalysis(): RadiusAnalysisState {
  return {
    radiusResults: null,
    setRadiusResults: () => {},
    analysisRadius: 0,
    setAnalysisRadius: () => {},
    analysisCenter: null,
    setAnalysisCenter: () => {},
    isAnalyzing: false,
    setIsAnalyzing: () => {},
    radiusBuffer: null,
    setRadiusBuffer: () => {},
  };
}
