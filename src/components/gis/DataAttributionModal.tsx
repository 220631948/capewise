/**
 * ============================================================
 * FILE: src/components/gis/DataAttributionModal.tsx
 * PURPOSE:
 *   Statutory data provenance and legal attribution lightbox for CapeWise GIS.
 *   Adapted from God's Eye View credit display architecture (dataCredits.js)
 *   to fulfill legal compliance with City of Cape Town Open Data, OpenStreetMap (ODbL),
 *   Open-Meteo (CC BY 4.0), Esri, NASA FIRMS, and USGS data licenses.
 *
 * RESPONSIBILITIES:
 *   - Render interactive modal detailing statutory licenses and data provenance
 *   - Present required upstream attribution links and copyright statements
 *   - Display statutory City of Cape Town municipal valuation and planning disclaimers
 *   - Provide accessible dialog semantics with keyboard navigation (Escape to close)
 *
 * ARCHITECTURE ROLE:
 *   Legal compliance UI component mounted in MapPage, RightDetailDrawer,
 *   and LayerAttributionBar to guarantee in-app attribution visibility.
 *
 * KEY ELEMENTS:
 *   - DataAttributionModal component
 *   - STATUTORY_CREDITS array mapping providers, datasets, licenses, and URLs
 *
 * DEPENDENCIES:
 *   - lucide-react (ShieldCheck, ExternalLink, X, Info, FileText)
 *
 * DATA FLOW:
 *   Input:
 *     isOpen: boolean, onClose: () => void
 *   Output:
 *     Accessible Tailwind dialog rendering structured provider attributions
 *
 * CHANGE NOTES:
 *   - Adapted from GEV dataCredits.js and DATA_SOURCES.md
 *   - Replaces bare URLs with structured legal badge cards
 *   - Adds statutory City of Cape Town municipal property disclaimer
 *   - Implements accessible Escape keyboard dismissal and backdrop click-to-close handlers
 *   - 2026-09-10: Added statutory Copernicus Sentinel-2 (ESA) / STAC open data licensing and attribution terms
 *   - 2026-12-28: Reconciled Open-Meteo commercialStatus to 'Non-Commercial Only' until commercial API key support is configured, and added attribution entries for Google Solar API, Google Maps Traffic, Open Buildings, PVGIS, NASA POWER, and Carto/OpenFreeMap.
 *
 * AI AGENT NOTES:
 *   - Attribution notices must not be hidden or obscured
 *   - Keep external links secured with rel="noopener noreferrer" and target="_blank"
 *   - Respect Tailwind v4 theme surface and border design tokens
 * ============================================================
 */

import React from 'react';
import { ShieldCheck, ExternalLink, X, Info, FileText } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import { IconButton } from '@/components/ui/IconButton';

interface DataAttributionModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export type CommercialStatus =
  | 'Permitted'
  | 'Open Gov'
  | 'Public Domain'
  | 'Non-Commercial Only'
  | 'Licensed / Restricted'
  | 'Pending Review';

export interface StatutoryCreditEntry {
  provider: string;
  dataset: string;
  license: string;
  attribution: string;
  termsUrl: string;
  commercialStatus: CommercialStatus;
  note?: string;
}

export const STATUTORY_CREDITS: StatutoryCreditEntry[] = [
  {
    provider: 'City of Cape Town',
    dataset: 'Municipal Cadastre, Zoning (DMS) & Valuation Roll',
    license: 'City of Cape Town Open Data Portal Terms of Use',
    attribution: 'Contains data from City of Cape Town Open Data Portal.',
    termsUrl: 'https://odp-cctegis.opendata.arcgis.com/',
    commercialStatus: 'Open Gov',
    note: 'Municipal property rates calculations are estimates based on the 2026/2027 CoCT budget tariff framework and do not replace official municipal valuation certificates. Commercial clearance with the City of Cape Town is verified separately.'
  },
  {
    provider: 'Western Cape Government',
    dataset: 'Provincial Cadastre, Farms & Administrative Boundaries',
    license: 'Western Cape Government Open Data Portal Terms',
    attribution: 'Western Cape Government Spatial Data Directory.',
    termsUrl: 'https://gis.westerncape.gov.za/',
    commercialStatus: 'Open Gov',
    note: 'Dataset redistribution terms vary by custodian; verify commercial licensing before external syndication.'
  },
  {
    provider: 'OpenStreetMap Contributors',
    dataset: 'Transport Network, Bus Stops, Stations & Amenities',
    license: 'ODbL 1.0 (Open Database License)',
    attribution: '© OpenStreetMap contributors. OSM data is available under the Open Database License.',
    termsUrl: 'https://www.openstreetmap.org/copyright',
    commercialStatus: 'Permitted',
    note: 'Derived road geometries and transit stops require attribution and share-alike under the Open Database License.'
  },
  {
    provider: 'Carto / OpenFreeMap',
    dataset: 'Vector Street, Positron, Dark Matter Basemaps & 3D Building Extrusions',
    license: 'CARTO Basemaps / OpenFreeMap (OSM ODbL 1.0)',
    attribution: '© CARTO, © OpenFreeMap, © OpenStreetMap contributors.',
    termsUrl: 'https://carto.com/basemaps/',
    commercialStatus: 'Permitted',
    note: 'Base cartography and 3D building massing tiles are served from CARTO and OpenFreeMap with required OpenStreetMap attribution.'
  },
  {
    provider: 'Open-Meteo',
    dataset: 'Live Ambient Weather & Atmospheric Observations',
    license: 'CC BY 4.0 International (Non-Commercial Free Tier)',
    attribution: 'Weather data by Open-Meteo.com (CC BY 4.0).',
    termsUrl: 'https://open-meteo.com/en/licence',
    commercialStatus: 'Non-Commercial Only',
    note: 'Open-Meteo free API tier permits non-commercial use only; commercial deployment requires an Open-Meteo Commercial Plan with commercial endpoint credentials configured.'
  },
  {
    provider: 'Google Solar API',
    dataset: 'Rooftop Solar Potential, Building Insights & Imagery Layers',
    license: 'Google Maps Platform / Solar API Terms (Paid / Licensed)',
    attribution: 'Solar potential and rooftop geometry powered by Google Solar API.',
    termsUrl: 'https://cloud.google.com/maps-platform/terms/',
    commercialStatus: 'Licensed / Restricted',
    note: 'Paid licensed Google Maps Platform service; restricted to in-product output and not redistributable as open data.'
  },
  {
    provider: 'Google Maps Traffic',
    dataset: 'Live Road Traffic Tile Overlay',
    license: 'Google Maps Platform Terms (Paid / Licensed)',
    attribution: '© Google Traffic.',
    termsUrl: 'https://cloud.google.com/maps-platform/terms/',
    commercialStatus: 'Licensed / Restricted',
    note: 'Paid licensed Google Maps Platform tile overlay; restricted to UI display and not redistributable.'
  },
  {
    provider: 'Google Research — Open Buildings',
    dataset: 'Open Buildings V3 Footprints & 2.5D Temporal (2016–2023)',
    license: 'Dual CC BY 4.0 / ODbL (Pending Independent Verification)',
    attribution: 'Building footprints derived from Google Research Open Buildings.',
    termsUrl: 'https://sites.research.google/open-buildings/',
    commercialStatus: 'Pending Review',
    note: 'Permitted with attribution under CC BY 4.0 election; independent commercial rights verification is in progress.'
  },
  {
    provider: 'JRC PVGIS (European Commission)',
    dataset: 'PVGIS v6 Typical Meteorological Year (TMY) & PV Performance',
    license: 'European Commission JRC PVGIS Terms (Under Review)',
    attribution: 'Photovoltaic performance data courtesy of European Commission Joint Research Centre (PVGIS).',
    termsUrl: 'https://joint-research-centre.ec.europa.eu/photovoltaic-geographical-information-system-pvgis_en',
    commercialStatus: 'Pending Review',
    note: 'PVGIS v6 commercial terms and retention/redistribution rules are pending legal review before commercial output clearance.'
  },
  {
    provider: 'NASA POWER',
    dataset: 'Historical Hourly & Daily Solar and Meteorological Context',
    license: 'NASA POWER Data Policy (Attribution Required)',
    attribution: 'Data obtained from the NASA Langley Research Center (LaRC) POWER Project.',
    termsUrl: 'https://power.larc.nasa.gov/docs/services/api/',
    commercialStatus: 'Pending Review',
    note: 'Climate context feed; attribution and load rules are pending final commercial confirmation.'
  },
  {
    provider: 'European Space Agency (ESA) / Copernicus',
    dataset: 'Sentinel-2 MSI Level-2A 10m Surface Reflectance & NDVI',
    license: 'Copernicus Open Access / CC BY 4.0',
    attribution: 'Contains modified Copernicus Sentinel data (ESA) via Element84 Earth Search STAC.',
    termsUrl: 'https://sentinels.copernicus.eu/web/sentinel/terms-conditions',
    commercialStatus: 'Open Gov',
    note: 'Copernicus Sentinel satellite data is provided free, full, and open to the public under the European Union Copernicus programme.'
  },
  {
    provider: 'NASA EOSDIS FIRMS',
    dataset: 'Active Wildfire Hotspots (VIIRS 375m)',
    license: 'US Government Public Domain / CC0',
    attribution: 'NASA FIRMS (EOSDIS) / CSIR Advanced Fire Information System (AFIS).',
    termsUrl: 'https://earthdata.nasa.gov/firms',
    commercialStatus: 'Public Domain',
    note: 'We acknowledge the use of data from NASA Fire Information for Resource Management System (FIRMS).'
  },
  {
    provider: 'U.S. Geological Survey (USGS)',
    dataset: 'Real-time Regional Seismic Feed',
    license: 'US Government Public Domain',
    attribution: 'Data courtesy of U.S. Geological Survey & Council for Geoscience.',
    termsUrl: 'https://earthquake.usgs.gov/earthquakes/feed/',
    commercialStatus: 'Public Domain'
  },
  {
    provider: 'Esri / ArcGIS Online',
    dataset: 'World Imagery Satellite Basemap',
    license: 'Esri Master Agreement (Public Basemap)',
    attribution: 'Powered by Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community.',
    termsUrl: 'https://www.esri.com/en-us/legal/terms/full-master-agreement',
    commercialStatus: 'Permitted'
  }
];

export const DataAttributionModal: React.FC<DataAttributionModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        size="4xl"
        hideCloseButton
        className="flex max-h-[85vh] max-w-3xl flex-col rounded-xl border-border-default bg-elevated shadow-2xl p-0 gap-0 overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-default px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary-500/10 text-primary-500">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <DialogTitle id="attribution-title" className="text-base font-semibold text-fg-primary">
                Data Provenance & Statutory Attribution
              </DialogTitle>
              <DialogDescription className="text-xs text-surface-500">
                Legal compliance, open-data licensing contracts, and municipal caveats
              </DialogDescription>
            </div>
          </div>
          <IconButton
            type="button"
            size="compact"
            icon={X}
            label="Close attribution dialog"
            onClick={onClose}
            iconClassName="h-5 w-5"
            className="rounded-lg text-surface-400 hover:bg-muted/60 hover:text-fg-secondary"
          />
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {/* Statutory Caveat Banner */}
          <div className="flex gap-3 rounded-lg border border-state-warning/20 bg-state-warning/10 p-3.5 text-xs text-state-warning">
            <Info className="h-4 w-4 shrink-0 text-state-warning" />
            <div className="space-y-1">
              <p className="font-semibold">Statutory Advisory Notice</p>
              <p className="leading-relaxed opacity-90">
                CapeWise GIS aggregates data from official municipal, provincial, and global open sources for intelligence and analysis purposes. While rigorous geometric and topological validations are applied, spatial outputs do not constitute official statutory planning permissions, land survey certificates, or binding legal rates determinations.
              </p>
            </div>
          </div>

          {/* Provider Grid */}
          <div className="grid gap-3 sm:grid-cols-1">
            {STATUTORY_CREDITS.map((item, idx) => (
              <div
                key={idx}
                className="flex flex-col justify-between rounded-lg border border-border-default bg-muted/50 p-4 transition-colors hover:border-border-default"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-fg-primary">
                        {item.provider}
                      </h3>
                      <span className="inline-flex items-center rounded-sm bg-muted px-2 py-0.5 text-[10px] font-medium text-fg-secondary">
                        {item.license}
                      </span>
                      <span
                        className={
                          item.commercialStatus === 'Non-Commercial Only' ||
                          item.commercialStatus === 'Licensed / Restricted' ||
                          item.commercialStatus === 'Pending Review'
                            ? 'inline-flex items-center rounded-sm bg-state-warning/10 px-2 py-0.5 text-[10px] font-medium text-state-warning'
                            : 'inline-flex items-center rounded-sm bg-state-success/10 px-2 py-0.5 text-[10px] font-medium text-state-success'
                        }
                      >
                        {item.commercialStatus}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-surface-500">{item.dataset}</p>
                  </div>
                  <a
                    href={item.termsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1 text-xs font-medium text-primary-500 hover:text-primary-600 dark:text-primary-400"
                    title={`View terms for ${item.provider}`}
                  >
                    <span>Terms</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>

                <div className="mt-2 text-xs text-fg-secondary">
                  <p className="italic">“{item.attribution}”</p>
                  {item.note && (
                    <p className="mt-1.5 text-[11px] text-fg-secondary">
                      {item.note}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-border-default bg-muted/60 px-6 py-3 text-xs text-surface-500">
          <span className="flex items-center gap-1.5">
            <FileText className="h-3.5 w-3.5" />
            <span>CapeWise GIS Invariant: Zero-Secret Client Architecture</span>
          </span>
          <button
            onClick={onClose}
            className="rounded-lg bg-muted px-3.5 py-1.5 font-medium text-fg-primary hover:bg-surface-300 dark:hover:bg-surface-600"
          >
            Close
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
