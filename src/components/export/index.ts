/**
 * ============================================================
 * FILE: src/components/export/index.ts
 * PURPOSE:
 *   Barrel re-export for the export choice dialog and its types so
 *   consumers can import from @/components/export without deep paths.
 *
 * RESPONSIBILITIES:
 *   - Re-export ExportChoiceDialog and ExportMode/ExportFormat types
 *
 * ARCHITECTURE ROLE:
 *   Convenience seam for map and deal pipeline export consumers.
 *
 * KEY ELEMENTS:
 *   - ExportChoiceDialog, ExportMode, ExportFormat
 *
 * DEPENDENCIES:
 *   - ./ExportChoiceDialog
 *
 * DATA FLOW:
 *   Input:
 *     Direct re-export — no runtime logic
 *   Output:
 *     Named exports consumed by CadastreDataTableModal and DealsPage
 *
 * CHANGE NOTES:
 *   - Bare barrel; keep free of side effects to preserve tree-shaking
 *
 * AI AGENT NOTES:
 *   - Do not add Firestore or service logic here — keep presentational
 * ============================================================
 */

export { ExportChoiceDialog } from './ExportChoiceDialog';
export type {
  ExportMode,
  ExportFormat,
  DxfCoordinateMode,
  ExportConfirmOptions,
  ExportChoiceDialogProps,
} from './ExportChoiceDialog';
