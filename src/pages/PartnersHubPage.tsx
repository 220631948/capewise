/**
 * ============================================================
 * FILE: src/pages/PartnersHubPage.tsx
 * PURPOSE:
 *   Public B2B partner hub page mounted at /partners under PublicLayout.
 *   Introduces CapeWise's vertical workflows for Cape Town estate agencies,
 *   conveyancers, and town planners, alongside the live white-label dossier
 *   preview and canonical ZAR workspace plan comparison.
 *
 * RESPONSIBILITIES:
 *   - Register unique route metadata via useRouteMeta
 *   - Link visitors to /partners/estate-agencies, /partners/conveyancers,
 *     and /partners/town-planners
 *   - Mount WhiteLabelDossierPreview and PartnerPlanComparisonBand
 *   - Render SAMPLE_SEA_POINT_PDF_HREF and getPopiaWarrantyNotice()
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded public route mounted at /partners in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - PartnersHubPage (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link), lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/components/partners/partnerVerticals
 *   - @/components/partners/WhiteLabelDossierPreview
 *   - @/components/partners/PartnerPlanComparisonBand
 *   - @/components/commercial/DossierTierComparisonTable
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial /partners hub page.
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import {
  ArrowRight,
  Building2,
  Compass,
  FileDown,
  Scale,
  Shield,
  ShieldCheck,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  PARTNER_VERTICAL_LIST,
  type PartnerVerticalSlug,
} from '@/components/partners/partnerVerticals';
import { WhiteLabelDossierPreview } from '@/components/partners/WhiteLabelDossierPreview';
import { PartnerPlanComparisonBand } from '@/components/partners/PartnerPlanComparisonBand';
import {
  SAMPLE_SEA_POINT_PDF_HREF,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';

const VERTICAL_ICONS: Record<PartnerVerticalSlug, React.ElementType> = {
  'estate-agencies': Building2,
  conveyancers: Scale,
  'town-planners': Compass,
};

export const PartnersHubPage: React.FC = () => {
  useRouteMeta({
    title: 'CapeWise Partners — Estate Agencies, Conveyancers & Town Planners',
    description:
      'Explore CapeWise vertical workflows, client-side Enterprise white-label PDF branding previews, and multi-seat ZAR workspace plans for Cape Town property firms.',
  });

  const hubPilotHref = '/pilot?intent=partner_program&source=partners_hub';

  return (
    <div className="public-editorial min-h-screen bg-surface-950 text-surface-100 py-10 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl space-y-12">
        {/* Breadcrumb */}
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-2 font-mono text-xs uppercase tracking-wider text-surface-200"
        >
          <Link
            to="/"
            className="inline-flex min-h-[44px] items-center gap-1 transition-colors hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Home
          </Link>
          <span aria-hidden="true">&rsaquo;</span>
          <span className="text-primary-300">Partners</span>
        </nav>

        {/* Hero */}
        <header className="space-y-6 rounded-3xl border border-surface-800 bg-surface-900/70 p-6 sm:p-10">
          <div className="inline-flex items-center rounded-full border border-primary-500/40 bg-primary-500/10 px-3 py-1 font-mono text-xs font-bold uppercase tracking-wider text-primary-300">
            Cape Town B2B Partner Solutions
          </div>
          <div className="max-w-3xl space-y-3">
            <h1 className="font-display text-3xl font-extrabold tracking-tight text-surface-50 sm:text-5xl">
              White-label property intelligence for Cape Town firms.
            </h1>
            <p className="text-base leading-relaxed text-surface-200 sm:text-lg">
              Purpose-built workflows for estate agencies, conveyancers, and town planners — pairing
              City of Cape Town open geodata with verifiable SHA-256 report fingerprints, multi-seat
              workspaces, and Enterprise white-label PDF exports.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Link
              to="/sign-up"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-bold text-surface-50 shadow-lg shadow-primary-600/20 transition-colors hover:bg-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Create firm workspace
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              to={hubPilotHref}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-surface-700 bg-surface-950 px-5 py-2.5 text-sm font-semibold text-surface-100 transition-colors hover:border-primary-500/60 hover:text-surface-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Request partner onboarding
            </Link>
            <a
              href={SAMPLE_SEA_POINT_PDF_HREF}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-surface-700 bg-surface-900 px-4 py-2.5 text-sm font-semibold text-surface-200 transition-colors hover:border-primary-500/60 hover:text-surface-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <FileDown className="h-4 w-4 shrink-0 text-primary-400" aria-hidden="true" />
              <span>Sea Point Sample PDF</span>
            </a>
            <Link
              to="/verify"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-surface-800 bg-surface-950/70 px-4 py-2.5 text-sm font-semibold text-primary-300 transition-colors hover:border-primary-500/60 hover:text-primary-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Verify a report seal</span>
            </Link>
          </div>
        </header>

        {/* Three Target Vertical Cards */}
        <section aria-labelledby="partner-verticals-heading" className="space-y-5">
          <div>
            <h2
              id="partner-verticals-heading"
              className="font-display text-2xl font-bold text-surface-50"
            >
              Choose your industry workflow
            </h2>
            <p className="mt-1 text-sm text-surface-300">
              Each vertical page details domain deliverables, sample outputs, and multi-seat ZAR
              economics.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            {PARTNER_VERTICAL_LIST.map((vertical) => {
              const Icon = VERTICAL_ICONS[vertical.slug];
              return (
                <article
                  key={vertical.slug}
                  className="flex flex-col justify-between rounded-3xl border border-surface-800 bg-surface-900/70 p-6 transition-colors hover:border-primary-500/50"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-primary-500/30 bg-primary-500/10 text-primary-300">
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="rounded-full border border-surface-700 bg-surface-950 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-surface-200">
                        {vertical.navLabel}
                      </span>
                    </div>
                    <h3 className="font-display text-lg font-bold text-surface-50">
                      {vertical.shortTitle}
                    </h3>
                    <p className="text-xs font-mono text-primary-300">{vertical.heroBadge}</p>
                    <p className="text-sm leading-relaxed text-surface-300">
                      {vertical.audienceSummary}
                    </p>
                  </div>
                  <div className="mt-6 pt-4 border-t border-surface-800">
                    <Link
                      to={vertical.path}
                      className="inline-flex min-h-[44px] w-full items-center justify-between rounded-xl border border-surface-700 bg-surface-950 px-4 py-2.5 text-xs font-bold text-surface-100 transition-colors hover:border-primary-500/60 hover:text-primary-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <span>Explore {vertical.navLabel}</span>
                      <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        {/* Live White-Label Preview */}
        <WhiteLabelDossierPreview
          defaultAgencyName="Cape Peninsula Property Group"
          defaultAccent="indigo"
          sampleSuffix="Erf_1042_Sea_Point_Dossier.pdf"
          defaultFilename="CapeWise_Erf_1042_Sea_Point_Dossier.pdf"
          documentLabel="Enterprise Partner Dossier"
          pilotHref="/pilot?intent=white_label_enterprise&source=partners_hub_preview"
        />

        {/* Canonical Plan Comparison Band */}
        <PartnerPlanComparisonBand
          pilotHref={hubPilotHref}
          pilotCtaLabel="Request partner onboarding"
        />

        {/* Advisory + POPIA Footer Strip */}
        <section
          aria-label="Advisory and POPIA notice"
          className="rounded-2xl border border-surface-800 bg-surface-900/60 p-5 space-y-2.5 text-xs leading-relaxed text-surface-300"
        >
          <p className="flex items-start gap-2">
            <Shield className="mt-0.5 h-4 w-4 shrink-0 text-primary-400" aria-hidden="true" />
            <span>{getPopiaWarrantyNotice()}</span>
          </p>
          <p>
            CapeWise is an independent urban property intelligence platform and is not endorsed by
            the City of Cape Town or the Surveyor-General. All municipal rates and zoning screening
            outputs are advisory and must be confirmed against official municipal records.
          </p>
        </section>
      </div>
    </div>
  );
};
