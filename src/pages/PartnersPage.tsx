/**
 * ============================================================
 * FILE: src/pages/PartnersPage.tsx
 * PURPOSE:
 *   Public B2B partners hub at /partners for Cape Town estate agencies,
 *   conveyancers, and town planners. Presents three vertical workflow
 *   sections with in-page anchor navigation, Enterprise white-label PDF
 *   branding overview, public /verify seal verification, redacted Sea Point
 *   sample PDF with POPIA notice, and canonical Team / Enterprise vs
 *   one-off dossier pricing sourced strictly from planCatalog and DOSSIER_TIERS.
 *
 * RESPONSIBILITIES:
 *   - Set route metadata via useRouteMeta
 *   - Render in-page anchor navigation for #estate-agencies, #conveyancers,
 *     #town-planners, and #partner-plans
 *   - Source Team and Enterprise plan figures strictly from listPublicPlans()
 *   - Source one-off parcel dossier figures strictly from DOSSIER_TIERS
 *   - Render getPopiaWarrantyNotice() directly next to SAMPLE_SEA_POINT_PDF_HREF
 *   - Frame all municipal rate and zoning outputs as advisory without implying
 *     City of Cape Town or Surveyor-General endorsement
 *
 * ARCHITECTURE ROLE:
 *   Public route ('/partners') mounted under PublicLayout in src/App.tsx.
 *   Linked from PublicLayout desktop/mobile/footer nav, sitemap.xml, and
 *   CustomerSolutionsSection.tsx.
 *
 * KEY ELEMENTS:
 *   - PartnersPage (exported React.FC)
 *   - PARTNER_VERTICALS: three concise B2B vertical definitions
 *   - formatZarCurrency / formatPerExportZar: arithmetic formatting helpers
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react icons
 *   - @/hooks/useRouteMeta
 *   - @/services/billing/planCatalog (listPublicPlans)
 *   - @/components/commercial/DossierTierComparisonTable
 *     (DOSSIER_TIERS, SAMPLE_SEA_POINT_PDF_HREF, getPopiaWarrantyNotice)
 *
 * DATA FLOW:
 *   Input: static catalog definitions from listPublicPlans() and DOSSIER_TIERS
 *   Output: rendered public B2B partners hub with links to /sign-up, /pilot,
 *     /verify, and SAMPLE_SEA_POINT_PDF_HREF
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unified /partners hub for estate agencies,
 *     conveyancers, and town planners.
 *
 * AI AGENT NOTES:
 *   - Never hardcode subscription prices or municipal rate tariffs; always
 *     read from listPublicPlans() and DOSSIER_TIERS.
 *   - Keep getPopiaWarrantyNotice() adjacent to every sample PDF link.
 *   - Use semantic tokens from src/index.css only (surface-*, primary-*,
 *     state-*, var(--focus-ring)). No raw hex, slate-*, zinc-*, or text-white.
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import {
  ArrowRight,
  Building2,
  Check,
  Compass,
  FileDown,
  Palette,
  Scale,
  Shield,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  listPublicPlans,
  type SubscriptionPlanDefinition,
} from '@/services/billing/planCatalog';
import {
  DOSSIER_TIERS,
  SAMPLE_SEA_POINT_PDF_HREF,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';

interface PartnerVertical {
  id: string;
  verticalParam: string;
  title: string;
  eyebrow: string;
  icon: React.ElementType;
  summary: string;
  highlights: readonly string[];
  whiteLabelNote: string;
}

const PARTNER_VERTICALS: readonly PartnerVertical[] = [
  {
    id: 'estate-agencies',
    verticalParam: 'estate_agency',
    title: 'Estate Agencies',
    eyebrow: 'Listing preparation & buyer packs',
    icon: Building2,
    summary:
      'Equip agents with structured City of Cape Town parcel fact packs, zoning summaries, and advisory rates estimates before listing or mandate sign-off.',
    highlights: [
      'Cadastral extent, DMS 2015 zoning code, and advisory GV2025 rates summaries per erf',
      'Enterprise white-label PDF branding with your agency logo, colours, and custom disclaimer',
      'Public cryptographic seal verification at /verify so buyers and bond originators can inspect the report record',
    ],
    whiteLabelNote:
      'Custom agency logos and white-label PDF exports are available on the Enterprise plan.',
  },
  {
    id: 'conveyancers',
    verticalParam: 'conveyancer',
    title: 'Conveyancers',
    eyebrow: 'Pre-transfer due diligence',
    icon: Scale,
    summary:
      'Assemble traceable parcel records for conveyancing files with explicit source provenance, advisory municipal rate modelling, and verifiable export seals.',
    highlights: [
      'Report preflight checks and SHA-256 content fingerprints of report data verified at /verify',
      'Clear separation between statutory factual records and advisory planning or rate estimates',
      'Enterprise white-label PDF headers and custom firm disclaimers for client-ready handover packs',
    ],
    whiteLabelNote:
      'Firm branding and white-label disclaimer controls are available on the Enterprise plan.',
  },
  {
    id: 'town-planners',
    verticalParam: 'town_planner',
    title: 'Town Planners',
    eyebrow: 'Zoning screening & spatial layers',
    icon: Compass,
    summary:
      'Screen Cape Town parcels against DMS 2015 scheme parameters, environmental overlays, and bring-your-own GeoJSON or ArcGIS REST layers in one workspace.',
    highlights: [
      'Buildable envelope, setback, and Section 42 departure screening as an advisory shortlist',
      'Client-side Turf.js buffers, custom GeoJSON layers, and partial Hartebeesthoek94 Lo19/Lo27 support',
      'Enterprise white-label PDF exports and public /verify seals for client feasibility submissions',
    ],
    whiteLabelNote:
      'Practice-branded feasibility PDFs and API access are available on the Enterprise plan.',
  },
];

function formatZarWhole(amount: number): string {
  const safe = Number.isFinite(amount) && amount > 0 ? Math.round(amount) : 0;
  return `R${safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

function formatZarPerExport(monthlyPriceZar: number, exportQuota: number): string {
  if (!Number.isFinite(monthlyPriceZar) || !Number.isFinite(exportQuota) || exportQuota <= 0) {
    return 'R0.00';
  }
  const perExport = monthlyPriceZar / exportQuota;
  return `R${perExport.toFixed(2)}`;
}

export const PartnersPage: React.FC = () => {
  useRouteMeta({
    title: 'Partners for Estate Agencies, Conveyancers & Town Planners — CapeWise GIS',
    description:
      'Multi-seat CapeWise workspaces, Enterprise white-label PDF branding, public /verify seals, and client-billable ZAR plans for Cape Town property firms.',
  });

  const publicPlans = listPublicPlans();
  const partnerPlans = publicPlans.filter(
    (plan): plan is SubscriptionPlanDefinition =>
      plan.id === 'team' || plan.id === 'enterprise'
  );
  const oneOffTiers = [DOSSIER_TIERS.TIER_1_FACTUAL, DOSSIER_TIERS.TIER_2_FEASIBILITY];
  const popiaNotice = getPopiaWarrantyNotice();

  return (
    <div className="public-editorial min-h-screen bg-surface-950 text-surface-100 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-6xl mx-auto space-y-14">
        {/* Breadcrumb */}
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-2 text-xs font-mono text-surface-200 uppercase tracking-wider"
        >
          <Link
            to="/"
            className="inline-flex min-h-[44px] items-center gap-1 hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <ArrowRight className="w-3 h-3 rotate-180" aria-hidden="true" /> Home
          </Link>
          <span aria-hidden="true">&rsaquo;</span>
          <span className="text-surface-200">Partners</span>
        </nav>

        {/* Hero */}
        <header className="space-y-6 border-b border-surface-800 pb-10">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary-500/40 bg-surface-900 px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wide text-primary-400">
            <Users className="h-4 w-4" aria-hidden="true" />
            CapeWise Partner Hub · Multi-Seat &amp; White-Label
          </div>

          <div className="space-y-4 max-w-3xl">
            <h1 className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-surface-50">
              Parcel intelligence built for Cape Town property firms.
            </h1>
            <p className="text-base sm:text-lg text-surface-300 leading-relaxed">
              Equip estate agencies, conveyancing practices, and town planning teams with shared
              workspaces, Enterprise white-label PDF branding, and publicly verifiable{' '}
              <span className="font-mono text-surface-100">/verify</span> report seals. All
              municipal rate and zoning outputs are advisory and must be confirmed with the City of
              Cape Town.
            </p>
          </div>

          {/* Primary CTAs */}
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/sign-up"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-bold text-surface-50 shadow-lg shadow-primary-600/20 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Start a workspace
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              to="/pilot?intent=white_label_enterprise&source=partners_page"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-700 bg-surface-900 px-5 py-2.5 text-sm font-semibold text-surface-100 hover:bg-surface-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Request Enterprise white-label rollout
            </Link>
            <Link
              to="/verify"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-800 bg-surface-950 px-4 py-2.5 text-sm font-medium text-surface-200 hover:border-primary-500/50 hover:text-primary-300 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <ShieldCheck className="h-4 w-4 text-state-success" aria-hidden="true" />
              Inspect /verify seal checker
            </Link>
          </div>

          {/* In-page anchor nav */}
          <nav
            aria-label="Partner verticals"
            className="flex flex-wrap items-center gap-2 pt-2"
          >
            <a
              href="#estate-agencies"
              className="inline-flex min-h-[44px] items-center rounded-lg border border-surface-800 bg-surface-900 px-3.5 text-xs font-mono font-bold uppercase tracking-wider text-surface-200 hover:border-primary-500/60 hover:text-primary-300 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Estate Agencies
            </a>
            <a
              href="#conveyancers"
              className="inline-flex min-h-[44px] items-center rounded-lg border border-surface-800 bg-surface-900 px-3.5 text-xs font-mono font-bold uppercase tracking-wider text-surface-200 hover:border-primary-500/60 hover:text-primary-300 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Conveyancers
            </a>
            <a
              href="#town-planners"
              className="inline-flex min-h-[44px] items-center rounded-lg border border-surface-800 bg-surface-900 px-3.5 text-xs font-mono font-bold uppercase tracking-wider text-surface-200 hover:border-primary-500/60 hover:text-primary-300 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Town Planners
            </a>
            <a
              href="#partner-plans"
              className="inline-flex min-h-[44px] items-center rounded-lg border border-primary-500/40 bg-primary-500/10 px-3.5 text-xs font-mono font-bold uppercase tracking-wider text-primary-300 hover:bg-primary-500/20 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Team &amp; Enterprise Plans
            </a>
          </nav>
        </header>

        {/* Three Vertical Workflow Sections */}
        <section aria-labelledby="partner-verticals-heading" className="space-y-6">
          <div className="space-y-2">
            <h2
              id="partner-verticals-heading"
              className="font-display text-2xl sm:text-3xl font-bold text-surface-50"
            >
              Workflows by practice area
            </h2>
            <p className="text-sm text-surface-300 max-w-3xl">
              Each workspace shares the same City of Cape Town open-data cadastre, advisory
              zoning and rates models, and SHA-256 report data verification — with white-label PDF
              branding available on Enterprise.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {PARTNER_VERTICALS.map((vertical) => {
              const Icon = vertical.icon;
              return (
                <article
                  key={vertical.id}
                  id={vertical.id}
                  aria-labelledby={`${vertical.id}-heading`}
                  className="scroll-mt-24 flex flex-col justify-between rounded-2xl border border-surface-800 bg-surface-900/80 p-6 space-y-6"
                >
                  <div className="space-y-4">
                    <div className="flex items-center gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-primary-500/30 bg-primary-500/10 text-primary-400">
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <div>
                        <p className="text-[11px] font-mono font-bold uppercase tracking-wider text-primary-400">
                          {vertical.eyebrow}
                        </p>
                        <h3
                          id={`${vertical.id}-heading`}
                          className="font-display text-xl font-bold text-surface-50"
                        >
                          {vertical.title}
                        </h3>
                      </div>
                    </div>

                    <p className="text-sm text-surface-300 leading-relaxed">{vertical.summary}</p>

                    <ul className="space-y-2.5">
                      {vertical.highlights.map((item) => (
                        <li
                          key={item}
                          className="flex items-start gap-2 text-xs sm:text-sm text-surface-200 leading-relaxed"
                        >
                          <Check
                            className="mt-0.5 h-4 w-4 shrink-0 text-state-success"
                            aria-hidden="true"
                          />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="space-y-3 border-t border-surface-800 pt-4">
                    <p className="flex items-start gap-2 text-xs text-surface-300 leading-relaxed">
                      <Palette
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary-400"
                        aria-hidden="true"
                      />
                      <span>{vertical.whiteLabelNote}</span>
                    </p>
                    <Link
                      to={`/pilot?intent=white_label_enterprise&vertical=${vertical.verticalParam}&source=partners_page`}
                      className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl border border-surface-700 bg-surface-800 px-4 text-xs font-bold text-surface-100 hover:bg-surface-700 hover:text-surface-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      Discuss {vertical.title} rollout
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        {/* Redacted Sea Point Sample PDF + POPIA Notice */}
        <section
          aria-labelledby="sample-dossier-heading"
          className="rounded-2xl border border-primary-500/30 bg-surface-900/90 p-6 sm:p-8 space-y-4"
        >
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="space-y-2 max-w-2xl">
              <p className="text-xs font-mono font-bold uppercase tracking-wider text-primary-400">
                Sample Output &amp; Seal Verification
              </p>
              <h2
                id="sample-dossier-heading"
                className="font-display text-xl sm:text-2xl font-bold text-surface-50"
              >
                Inspect a redacted Sea Point parcel dossier before committing
              </h2>
              <p className="text-sm text-surface-300 leading-relaxed">
                Download our redacted Sea Point example PDF to review the layout, statutory source
                attributions, advisory rates summary, and{' '}
                <Link
                  to="/verify"
                  className="text-primary-400 underline underline-offset-2 hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  /verify
                </Link>{' '}
                seal format. Enterprise tenants can apply their own logo, colour palette, and
                custom disclaimer to exported PDFs.
              </p>
            </div>

            <div className="flex flex-wrap gap-3 shrink-0">
              <a
                href={SAMPLE_SEA_POINT_PDF_HREF}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-bold text-surface-50 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <FileDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>View Sample PDF (Sea Point Example)</span>
              </a>
            </div>
          </div>

          <p
            data-testid="partners-popia-notice"
            className="flex items-start gap-2 rounded-xl border border-surface-800 bg-surface-950/80 p-3.5 text-xs leading-relaxed text-surface-300"
          >
            <Shield className="mt-0.5 h-4 w-4 shrink-0 text-primary-400" aria-hidden="true" />
            <span>{popiaNotice}</span>
          </p>
        </section>

        {/* Client-Billable Plan Summary (strictly from listPublicPlans() + DOSSIER_TIERS) */}
        <section
          id="partner-plans"
          aria-labelledby="partner-plans-heading"
          className="scroll-mt-24 space-y-6"
        >
          <div className="space-y-2 max-w-3xl">
            <p className="text-xs font-mono font-bold uppercase tracking-wider text-primary-400">
              Client-Billable Plan Economics
            </p>
            <h2
              id="partner-plans-heading"
              className="font-display text-2xl sm:text-3xl font-bold text-surface-50"
            >
              Compare multi-seat plans against one-off parcel dossiers
            </h2>
            <p className="text-sm text-surface-300 leading-relaxed">
              Every figure below is sourced directly from the CapeWise ZAR plan catalog and
              one-off dossier tiers (incl. 15% VAT). Per-export figures reflect full monthly quota
              utilisation.
            </p>
          </div>

          {/* Team & Enterprise cards */}
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2" data-testid="partner-plan-grid">
            {partnerPlans.map((plan) => {
              const isEnterprise = plan.id === 'enterprise';
              return (
                <div
                  key={plan.id}
                  data-testid={`partner-plan-${plan.id}`}
                  className={`flex flex-col justify-between rounded-2xl p-6 space-y-6 ${
                    isEnterprise
                      ? 'border-2 border-primary-500/70 bg-surface-900'
                      : 'border border-surface-800 bg-surface-900/70'
                  }`}
                >
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-display text-2xl font-bold text-surface-50">
                        {plan.name}
                      </h3>
                      <span className="rounded-full border border-primary-500/40 bg-primary-500/10 px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase text-primary-300">
                        {isEnterprise ? 'White-Label Ready' : 'Multi-Seat Team'}
                      </span>
                    </div>

                    <div className="flex items-baseline gap-1.5">
                      <span className="font-display text-3xl font-extrabold text-surface-50">
                        {formatZarWhole(plan.monthlyPriceZar)}
                      </span>
                      <span className="font-mono text-xs text-surface-300">/mo · ZAR incl. VAT</span>
                    </div>

                    <p className="text-sm text-surface-300 leading-relaxed">{plan.tagline}</p>

                    <dl className="grid grid-cols-3 gap-3 rounded-xl border border-surface-800 bg-surface-950/70 p-3.5 text-center">
                      <div>
                        <dt className="text-[11px] font-mono uppercase text-surface-400">Seats</dt>
                        <dd className="mt-1 font-mono text-base font-bold text-surface-50">
                          {plan.maxUsers}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-mono uppercase text-surface-400">
                          Exports / mo
                        </dt>
                        <dd className="mt-1 font-mono text-base font-bold text-surface-50">
                          {plan.exportQuota.toLocaleString('en-US')}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-mono uppercase text-surface-400">
                          At full quota
                        </dt>
                        <dd className="mt-1 font-mono text-base font-bold text-primary-400">
                          {formatZarPerExport(plan.monthlyPriceZar, plan.exportQuota)}/exp
                        </dd>
                      </div>
                    </dl>

                    <ul className="space-y-2">
                      {plan.features.map((feat) => (
                        <li
                          key={feat}
                          className="flex items-start gap-2 text-xs sm:text-sm text-surface-200"
                        >
                          <Check
                            className="mt-0.5 h-4 w-4 shrink-0 text-primary-400"
                            aria-hidden="true"
                          />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="flex flex-wrap gap-3 pt-2">
                    <Link
                      to="/sign-up"
                      className="inline-flex flex-1 min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 text-sm font-bold text-surface-50 hover:bg-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      Start {plan.name}
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                    <Link
                      to={
                        isEnterprise
                          ? '/pilot?intent=white_label_enterprise&source=partners_page'
                          : '/pilot?intent=team_workspace&source=partners_page'
                      }
                      className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-surface-700 bg-surface-800 px-4 text-xs font-semibold text-surface-100 hover:bg-surface-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      Talk to onboarding
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>

          {/* One-off parcel baseline comparison */}
          <div className="rounded-2xl border border-surface-800 bg-surface-900/60 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-lg font-bold text-surface-50">
                One-off guest parcel dossier reference
              </h3>
              <Link
                to="/pilot?intent=partner_program&source=partners_page"
                className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-semibold text-primary-400 hover:text-primary-300 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Ask about partner programme
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {oneOffTiers.map((tier) => (
                <div
                  key={tier.id}
                  data-testid={`partner-oneoff-${tier.id}`}
                  className="rounded-xl border border-surface-800 bg-surface-950/70 p-4 space-y-1.5"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-sm font-bold text-surface-50">{tier.title}</p>
                    <span className="shrink-0 font-mono text-base font-bold text-primary-400">
                      {formatZarWhole(tier.priceZar)}
                    </span>
                  </div>
                  <p className="text-xs text-surface-300 leading-relaxed">{tier.summary}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Advisory & independence disclosure */}
          <p className="text-xs text-surface-400 leading-relaxed">
            CapeWise is an independent urban property intelligence platform and is not affiliated
            with or endorsed by the City of Cape Town or the Office of the Surveyor-General. All
            municipal rate estimates, zoning envelopes, and spatial overlays are advisory and must
            be verified against current official municipal rolls and promulgated bylaws.
          </p>
        </section>
      </div>
    </div>
  );
};
