/**
 * ============================================================
 * FILE: e2e-verification/fixtures/frontend-primitives.tsx
 * PURPOSE: Render real shared primitives with explicitly synthetic data.
 *   This Vite-only fixture is outside the production entry graph and has
 *   no authenticated session or persistence callbacks.
 * RESPONSIBILITIES:
 *   - Exercise theme, modal, toast, export and panel-layout behavior.
 * ARCHITECTURE ROLE: Playwright component regression entry, not an app route.
 * KEY ELEMENTS: FrontendFixture, component callback output.
 * DEPENDENCIES: React, createRoot, existing UI/layout components, index.css.
 * DATA FLOW: Input: URL theme/layout flags. Output: DOM and local callback text.
 * CHANGE NOTES:
 *   - Fixture exports update an output element only; no files are generated.
 *   - No auth bypass, provider replacement, API stub or GIS data is used.
 * AI AGENT NOTES:
 *   - Keep production behavior under test; never copy component markup.
 *   - Do not add this entry to src/App.tsx or production build inputs.
 * ============================================================
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '../../src/components/ui/Button';
import { ConfirmDialog } from '../../src/components/ui/ConfirmDialog';
import {
  Toast,
  ToastProvider,
  ToastViewport,
  ToastTitle,
  ToastDescription,
  ToastClose,
} from '../../src/components/ui/Toast';
import { ExportChoiceDialog } from '../../src/components/export/ExportChoiceDialog';
import { WorkspacePanelLayout } from '../../src/components/layout/WorkspacePanelLayout';
import { DockedHUDToolbar } from '../../src/components/map/DockedHUDToolbar';
import type { SelectionMode } from '../../src/hooks/useSpatialSelection';
import '../../src/index.css';

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle('dark', params.get('theme') === 'dark');

function FrontendFixture() {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [leftOpen, setLeftOpen] = useState(false);
  const [result, setResult] = useState('No synthetic action');
  const [selectionMode, setSelectionMode] = useState<SelectionMode>('single');
  const [drawMode, setDrawMode] = useState('select');

  if (params.has('toolbar')) {
    return (
      <main className="p-4">
        <h1>Synthetic toolbar fixture</h1>
        <div className="relative h-60 w-full overflow-hidden bg-surface-100">
          <DockedHUDToolbar
            selectionMode={selectionMode}
            onSelectionModeChange={setSelectionMode}
            drawMode={drawMode}
            onDrawModeChange={setDrawMode}
          />
        </div>
        <output aria-live="polite">
          {selectionMode}:{drawMode}
        </output>
      </main>
    );
  }

  if (params.has('layout')) {
    return (
      <div className="h-dvh">
        <WorkspacePanelLayout
          leftPanelContent={
            <div className="p-4">
              <h2>Fixture discovery</h2>
              <Button>Fixture layer</Button>
            </div>
          }
          isLeftOpen={leftOpen}
          onToggleLeft={() => setLeftOpen((open) => !open)}
          isDetailOpen={false}
          mapViewportContent={
            <main className="h-full bg-surface-100 p-4">
              <h1>Synthetic canvas</h1>
              <Button>Canvas action</Button>
            </main>
          }
          detailDrawerContent={null}
        />
      </div>
    );
  }

  return (
    <>
      <main className="space-y-4 p-4">
        <h1>Frontend regression fixture — synthetic data only</h1>
        <Button data-testid="primary">Primary action</Button>
        <Button variant="default" data-testid="default">
          Default action
        </Button>
        <Button loading>Loading action</Button>
        <Button disabled>Disabled action</Button>
        <Button onClick={() => setConfirmOpen(true)}>Open confirmation</Button>
        <Button onClick={() => setExportOpen(true)}>Open export fixture</Button>
        <output aria-live="polite">{result}</output>
      </main>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Synthetic confirmation"
        description="No records will be changed."
        onConfirm={() => setResult('Synthetic confirmed')}
      />
      <ExportChoiceDialog
        isOpen={exportOpen}
        onClose={() => setExportOpen(false)}
        onConfirm={(mode, format) => setResult(`${mode}:${format}`)}
        datasetLabel="Synthetic fixture"
        fullCount={12}
        filteredCount={5}
        selectedCount={2}
      />
      {params.has('toasts') && (
        <ToastProvider duration={Infinity}>
          {(['success', 'warning', 'info'] as const).map((variant) => (
            <Toast key={variant} variant={variant} open duration={Infinity}>
              <div>
                <ToastTitle>{variant} notification</ToastTitle>
                <ToastDescription>Readable synthetic status detail</ToastDescription>
              </div>
              <ToastClose />
            </Toast>
          ))}
          <ToastViewport />
        </ToastProvider>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(<FrontendFixture />);
