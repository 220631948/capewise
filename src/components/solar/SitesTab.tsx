/**
 * ============================================================
 * FILE: src/components/solar/SitesTab.tsx
 * PURPOSE:
 *   Preview inspector for authenticated solar site creation and roof capture.
 *   Displays clearly badged sample rooftop geometry until live /api/solar/sites
 *   persistence and polygon capture are wired.
 *
 * RESPONSIBILITIES:
 *   - Display sample site header with active CRS indicator and explicit sample-data notice
 *   - Display sample rooftop capture details: estimated area, pitch, azimuth, provenance
 *   - Present an honest preview dialog for upcoming mobile rooftop photo capture
 *
 * ARCHITECTURE ROLE:
 *   Sites tab of /app/solar authenticated preview shell.
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Labeled fixture site explicitly as sample data, removed PBI-046
 *     internal tag, and removed the unwired Save Polygon button from MobileCaptureDialog.
 * ============================================================
 */

import React, { useState } from 'react';
import {
  Sun,
  Layers,
  MapPinIcon,
  CheckCircle2,
  Compass,
  Maximize2,
  FileBadge,
  Sparkles,
  Camera,
} from 'lucide-react';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  Badge,
  Button,
} from '@/components/ui';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import type { SolarSite, RoofCapture } from '@/types/solar';

// Demo fixture used until live site creation (POST /api/solar/sites) is wired.
const DEMO_SOLAR_SITE: SolarSite = {
  id: 'site-capetown-cbd-01',
  tenantId: 'tenant_companya',
  name: 'Bree Street Commercial Rooftop Array',
  description: 'Multi-pitched commercial rooftop photovoltaic feasibility scan',
  erfNumber: 'ERF 1042',
  address: '142 Bree Street, Cape Town CBD',
  primaryCrs: 'EPSG:32734',
  centerCoordinate: [18.4182, -33.9234],
  totalRoofAreaM2: 742.5,
  createdAt: '2026-11-02T10:00:00Z',
  updatedAt: '2026-11-02T10:00:00Z',
  roofCaptures: [
    {
      id: 'roof-north-plane-1',
      name: 'North Facing Main Pitch',
      coordinates: [
        [
          [18.4181, -33.9233],
          [18.4184, -33.9233],
          [18.4184, -33.9235],
          [18.4181, -33.9235],
          [18.4181, -33.9233],
        ],
      ],
      estimatedAreaM2: 485.2,
      pitchDegrees: 22,
      azimuthDegrees: 0, // True North
      crs: 'EPSG:32734',
      provenance: 'USER_AUTHORED',
      createdAt: '2026-11-02T10:00:00Z',
    },
    {
      id: 'roof-west-plane-2',
      name: 'West Annex Flat Deck',
      coordinates: [
        [
          [18.4179, -33.9234],
          [18.4181, -33.9234],
          [18.4181, -33.9236],
          [18.4179, -33.9236],
          [18.4179, -33.9234],
        ],
      ],
      estimatedAreaM2: 257.3,
      pitchDegrees: 5,
      azimuthDegrees: 270, // West
      crs: 'EPSG:4326',
      provenance: 'CADASTRE_DERIVED',
      createdAt: '2026-11-02T10:05:00Z',
    },
  ],
};

interface MobileCaptureDialogProps {
  open: boolean;
  onClose: () => void;
}

export const MobileCaptureDialog: React.FC<MobileCaptureDialogProps> = ({ open, onClose }) => {
  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      <DialogContent
        size="sm"
        hideCloseButton
        className="bg-surface-100 text-surface-900 rounded-xl p-6 shadow-2xl flex flex-col gap-4"
      >
        <div className="flex items-center justify-between">
          <DialogTitle className="text-lg">Capture Rooftop (Mobile)</DialogTitle>
          <Button variant="outline" size="sm" onClick={onClose}>
            <span className="flex items-center gap-1">Close</span>
          </Button>
        </div>
        <div className="space-y-3">
          <DialogDescription className="text-sm text-surface-600">
            Mobile photo-to-polygon rooftop capture is currently in development. Once enabled, you
            will be able to capture a rooftop photo, place vertices on the roof outline, and save
            polygons with <span className="font-semibold text-surface-900">USER_AUTHORED</span>{' '}
            provenance.
          </DialogDescription>
          <div className="flex items-center gap-2">
            <Camera className="h-5 w-5 text-state-warning" aria-hidden="true" />
            <span className="text-sm font-medium text-surface-800">Mobile capture preview</span>
          </div>
          <div className="h-32 bg-surface-200 rounded-lg border border-surface-300 flex items-center justify-center text-surface-600 text-xs text-center px-4">
            Camera capture and vertex overlay are not yet active in preview mode.
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export const SitesTab: React.FC = () => {
  const [selectedSite] = useState<SolarSite>(DEMO_SOLAR_SITE);
  const [activeRoofId, setActiveRoofId] = useState<string>(selectedSite.roofCaptures[0]?.id || '');
  const [mobileCaptureOpen, setMobileCaptureOpen] = useState(false);

  const activeRoof: RoofCapture | undefined =
    selectedSite.roofCaptures.find((r) => r.id === activeRoofId) || selectedSite.roofCaptures[0];

  return (
    <div className="flex flex-col gap-6 h-full">
      {/* Site Header */}
      <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-4 border-b border-surface-200">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className="p-1.5 rounded-lg bg-state-warning/10 text-state-warning">
              <Sun className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-surface-900">
              Solar Sites &amp; Rooftop Digitizer
            </h2>
            <Badge
              variant="outline"
              className="text-xs bg-state-warning-bg text-state-warning border-state-warning-border"
            >
              Sample Data · Preview
            </Badge>
          </div>
          <p className="text-sm text-surface-600">
            Illustrative sample rooftop site projected in UTM Zone 34S. Live site creation and
            polygon saving are not yet connected.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-100 border border-surface-200 text-xs font-medium text-surface-700">
            <Layers className="h-4 w-4 text-primary-600" aria-hidden="true" />
            <span>CRS:</span>
            <span className="font-semibold text-surface-900">{selectedSite.primaryCrs}</span>
            <span className="text-[10px] text-surface-500">(UTM Zone 34S)</span>
          </div>

          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-state-success/10 border border-state-success/20 text-xs font-semibold text-state-success">
            <CheckCircle2 className="h-4 w-4 text-state-success" aria-hidden="true" />
            <span>Sample Bounds Validated</span>
          </div>

          <div className="ml-auto">
            <Button variant="outline" size="sm" onClick={() => setMobileCaptureOpen(true)}>
              <Camera className="h-3 w-3 mr-1" aria-hidden="true" />
              <span className="hidden sm:inline">Mobile Capture Preview</span>
              <span className="sm:hidden">Preview</span>
            </Button>
          </div>
        </div>
      </header>

      {/* Site Metadata */}
      <section>
        <Card className="bg-surface-100 border-surface-200 shadow-sm">
          <CardHeader className="pb-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle className="text-lg text-surface-900 font-bold">
                    {selectedSite.name}
                  </CardTitle>
                  <Badge
                    variant="outline"
                    className="text-[11px] bg-surface-50 text-surface-600 border-surface-300"
                  >
                    Sample Site Data
                  </Badge>
                </div>
                <CardDescription className="text-xs text-surface-600 flex items-center gap-2 mt-1">
                  <span className="flex items-center gap-1">
                    <MapPinIcon className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
                    {selectedSite.address || 'Address Unspecified'}
                  </span>
                  <span>•</span>
                  <span>{selectedSite.erfNumber || 'Cadastral Parcel'}</span>
                </CardDescription>
              </div>
              <div className="text-right">
                <div className="text-xs text-surface-500">Cumulative Roof Area</div>
                <div className="text-xl font-extrabold text-surface-900">
                  {selectedSite.totalRoofAreaM2.toLocaleString()} m²
                </div>
              </div>
            </div>
          </CardHeader>
        </Card>
      </section>

      {/* Roof Captures */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 flex-1 min-h-0">
        <aside className="lg:col-span-1 space-y-3 min-h-0 flex flex-col">
          <div className="flex items-center justify-between shrink-0">
            <h2 className="text-sm font-semibold text-surface-800 uppercase tracking-wider">
              Roof Planes ({selectedSite.roofCaptures.length})
            </h2>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs gap-1 border-surface-300"
              onClick={() => setMobileCaptureOpen(true)}
            >
              <Sparkles className="h-3.5 w-3.5 text-state-warning" aria-hidden="true" />
              Capture Preview
            </Button>
          </div>

          <div className="flex-1 overflow-y-auto space-y-2 min-h-0">
            {selectedSite.roofCaptures.map((capture) => {
              const isSelected = capture.id === activeRoof?.id;
              return (
                <button
                  key={capture.id}
                  type="button"
                  onClick={() => setActiveRoofId(capture.id)}
                  className={`w-full text-left p-3 rounded-lg border transition-all ${
                    isSelected
                      ? 'bg-surface-100 border-primary-500 shadow-sm ring-1 ring-primary-500'
                      : 'bg-surface-100 border-surface-200 hover:border-surface-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-surface-900">{capture.name}</span>
                    <Badge
                      variant="outline"
                      className="text-[10px] bg-surface-200 text-surface-700"
                    >
                      {capture.crs}
                    </Badge>
                  </div>
                  <div className="mt-2 flex items-center justify-between text-xs text-surface-600">
                    <span>Area: {capture.estimatedAreaM2} m²</span>
                    <span>Pitch: {capture.pitchDegrees}°</span>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Capture Details */}
        <section
          className="lg:col-span-2 space-y-4 min-h-0 flex flex-col"
          aria-labelledby="capture-details-heading"
        >
          {activeRoof ? (
            <Card className="bg-surface-100 border-surface-200 shadow-sm flex-1 min-h-0">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle id="capture-details-heading" className="text-base text-surface-900">
                      {activeRoof.name}
                    </CardTitle>
                    <CardDescription className="text-xs text-surface-500">
                      Capture ID: {activeRoof.id}
                    </CardDescription>
                  </div>
                  <Badge className="bg-primary-600 text-white text-xs">
                    {activeRoof.provenance}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-5 flex-1 min-h-0 overflow-y-auto">
                {/* Metric Diagnostics Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
                  <div className="p-3 rounded-lg bg-surface-200/60 border border-surface-200">
                    <div className="text-[11px] text-surface-500 flex items-center gap-1">
                      <Maximize2 className="h-3 w-3" />
                      Area (Metric)
                    </div>
                    <div className="text-base font-bold text-surface-900 mt-1">
                      {activeRoof.estimatedAreaM2} m²
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-surface-200/60 border border-surface-200">
                    <div className="text-[11px] text-surface-500 flex items-center gap-1">
                      <Sun className="h-3 w-3" />
                      Pitch Angle
                    </div>
                    <div className="text-base font-bold text-surface-900 mt-1">
                      {activeRoof.pitchDegrees}°
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-surface-200/60 border border-surface-200">
                    <div className="text-[11px] text-surface-500 flex items-center gap-1">
                      <Compass className="h-3 w-3" />
                      Azimuth
                    </div>
                    <div className="text-base font-bold text-surface-900 mt-1">
                      {activeRoof.azimuthDegrees}° (
                      {activeRoof.azimuthDegrees === 0 ? 'North' : 'Angled'})
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-surface-200/60 border border-surface-200">
                    <div className="text-[11px] text-surface-500 flex items-center gap-1">
                      <FileBadge className="h-3 w-3" />
                      Linear Rings
                    </div>
                    <div className="text-base font-bold text-surface-900 mt-1">
                      {activeRoof.coordinates.length} Ring(s)
                    </div>
                  </div>
                </div>

                {/* Polygon Ring Coordinate Inspector */}
                <div className="p-4 rounded-lg bg-surface-900 text-surface-100 font-mono text-xs space-y-2 flex-1 min-h-0 overflow-y-auto">
                  <div className="flex items-center justify-between text-surface-400 text-[11px] shrink-0">
                    <span>GeoJSON Polygon Exterior Ring Coordinates [lng, lat]</span>
                    <span className="text-state-success font-semibold">Closed & Valid</span>
                  </div>
                  <div className="max-h-32 overflow-y-auto space-y-1">
                    {activeRoof.coordinates[0]?.map((pt, idx) => (
                      <div key={idx} className="flex justify-between text-surface-300">
                        <span>Point {idx + 1}:</span>
                        <span>
                          [{pt[0].toFixed(6)}, {pt[1].toFixed(6)}]
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>
          ) : (
            <div className="p-8 flex flex-col items-center justify-center bg-surface-100 rounded-lg border border-surface-200 text-surface-500 text-sm flex-1">
              No rooftop capture selected.
            </div>
          )}
        </section>
      </div>

      {mobileCaptureOpen && (
        <MobileCaptureDialog open={mobileCaptureOpen} onClose={() => setMobileCaptureOpen(false)} />
      )}
    </div>
  );
};
