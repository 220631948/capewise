/**
 * ============================================================
 * FILE: src/components/partners/PartnerVerticalLayout.tsx
 * PURPOSE:
 *   Shared layout for vertical B2B partner pages (/partners/estate-agencies,
 *   /partners/conveyancers, /partners/town-planners). Renders vertical-specific
 *   workflows, deliverables, interactive white-label dossier preview,
 *   canonical plan comparison band, sample PDF download, /verify link, and
 *   WD-STAT-01 POPIA warranty notice.
 *
 * RESPONSIBILITIES:
 *   - Provide consistent breadcrumb, hero, workflow, preview, pricing, and
 *     cross-navigation structure across all three target verticals
 *   - Keep all copy explicitly advisory with zero municipal/SG endorsement
 *   - Preserve >=44px touch targets and semantic design tokens throughout
 *
 * ARCHITECTURE ROLE:
 *   Shared presentation shell consumed by PartnerVerticalPage.
 *
 * KEY ELEMENTS:
 *   - PartnerVerticalLayout (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react (ArrowRight, CheckCircle2, FileDown, Shield, ShieldCheck)
 *   - ./partnerVerticals
 *   - ./WhiteLabelDossierPreview
 *   - ./PartnerPlanComparisonBand
 *   - @/components/commercial/DossierTierComparisonTable
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial shared vertical partner page layout.
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import { ArrowRight, CheckCircle2, FileDown, Shield, ShieldCheck } from 'lucide-react';
import {
  PARTNER_VERTICAL_LIST,
  type PartnerVerticalConfig,
} from '@/components/partners/partnerVerticals';
import { WhiteLabelDossierPreview } from '@/components/partners/WhiteLabelDossierPreview';
import { PartnerPlanComparisonBand } from '@/components/partners/PartnerPlanComparisonBand';
import {
  SAMPLE_SEA_POINT_PDF_HREF,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';

export interface PartnerVerticalLayoutProps {
  vertical: PartnerVerticalConfig;
}

export const PartnerVerticalLayout: React.FC<PartnerVerticalLayoutProps> = ({ vertical }) => {
  const pilotHref = `/pilot?intent=${vertical.pilotIntent}&vertical=${vertical.slug}&source=${vertical.pilotSource}`;
  const siblingVerticals = PARTNER_VERTICAL_LIST.filter((item) => item.slug !== vertical.slug);

  return (
    <div className="public-editorial min-h-screen bg-surface-950 text-surface-100 py-10 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl space-y-12">
        {/* Breadcrumb */}
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-2 font-mono text-xs uppercase tracking-wider text-surface-200"
        >
          <Link
            to="/"
            className="inline-flex min-h-[44px] items-center gap-1 transition-colors hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Home
          </Link>
          <span aria-hidden="true">&rsaquo;</span>
          <Link
            to="/partners"
            className="inline-flex min-h-[44px] items-center gap-1 transition-colors hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Partners
          </Link>
          <span aria-hidden="true">&rsaquo;</span>
          <span className="text-primary-300">{vertical.navLabel}</span>
        </nav>

        {/* Hero */}
        <header className="space-y-6 rounded-3xl border border-surface-800 bg-surface-900/70 p-6 sm:p-10">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center rounded-full border border-primary-500/40 bg-primary-500/10 px-3 py-1 font-mono text-xs font-bold uppercase tracking-wider text-primary-300">
              {vertical.eyebrow}
            </span>
            <span className="inline-flex items-center rounded-full border border-surface-700 bg-surface-950 px-3 py-1 font-mono text-xs font-semibold text-surface-200">
              {vertical.heroBadge}
            </span>
          </div>

          <div className="max-w-3xl space-y-3">
            <h1 className="font-display text-3xl font-extrabold tracking-tight text-surface-50 sm:text-5xl">
              {vertical.headline}
            </h1>
            <p className="text-base leading-relaxed text-surface-200 sm:text-lg">
              {vertical.subheadline}
            </p>
            <p className="text-sm leading-relaxed text-surface-300">{vertical.audienceSummary}</p>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Link
              to="/sign-up"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-bold text-surface-50 shadow-lg shadow-primary-600/20 transition-colors hover:bg-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Start self-serve workspace
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link
              to={pilotHref}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-surface-700 bg-surface-950 px-5 py-2.5 text-sm font-semibold text-surface-100 transition-colors hover:border-primary-500/60 hover:text-surface-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {vertical.pilotCtaLabel}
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
              <span>Inspect /verify Seal</span>
            </Link>
          </div>
        </header>

        {/* Deliverables + 3-Step Workflow */}
        <section
          aria-labelledby="vertical-workflow-heading"
          className="grid grid-cols-1 gap-8 lg:grid-cols-12"
        >
          <div className="lg:col-span-6 rounded-3xl border border-surface-800 bg-surface-900/60 p-6 sm:p-8 space-y-5">
            <h2
              id="vertical-workflow-heading"
              className="font-display text-xl font-bold text-surface-50 sm:text-2xl"
            >
              {vertical.deliverablesHeading}
            </h2>
            <ul className="space-y-3.5">
              {vertical.deliverables.map((item) => (
                <li
                  key={item}
                  className="flex items-start gap-2.5 text-sm leading-relaxed text-surface-200"
                >
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0 text-state-success"
                    aria-hidden="true"
                  />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <p className="rounded-xl border border-surface-800 bg-surface-950/70 p-3.5 text-xs leading-relaxed text-surface-300">
              {vertical.advisoryNote}
            </p>
          </div>

          <div className="lg:col-span-6 rounded-3xl border border-surface-800 bg-surface-900/60 p-6 sm:p-8 space-y-5">
            <h2 className="font-display text-xl font-bold text-surface-50 sm:text-2xl">
              How Cape Town teams run this workflow
            </h2>
            <ol className="space-y-4">
              {vertical.workflowSteps.map((step) => (
                <li
                  key={step.step}
                  className="rounded-2xl border border-surface-800 bg-surface-950/80 p-4"
                >
                  <div className="flex items-center gap-3">
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-primary-500/40 bg-primary-500/10 font-mono text-xs font-bold text-primary-300">
                      {step.step}
                    </span>
                    <h3 className="font-display text-base font-bold text-surface-50">
                      {step.title}
                    </h3>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-surface-300">{step.detail}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Interactive Client-Side White-Label Preview */}
        <WhiteLabelDossierPreview
          defaultAgencyName={vertical.previewDefaultAgency}
          defaultAccent={vertical.previewDefaultAccent}
          sampleSuffix={vertical.previewSampleSuffix}
          defaultFilename={vertical.previewDefaultFilename}
          documentLabel={vertical.previewDocumentLabel}
          pilotHref={pilotHref}
        />

        {/* Client-Billable Unit Economics & Plan Comparison Band */}
        <PartnerPlanComparisonBand
          verticalSlug={vertical.slug}
          pilotHref={pilotHref}
          pilotCtaLabel={vertical.pilotCtaLabel}
        />

        {/* Sample Dossier Verification & POPIA Notice */}
        <section
          aria-label="Sample dossier verification and compliance notice"
          className="rounded-2xl border border-surface-800 bg-surface-900/60 p-5 sm:p-6 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-surface-50">
                Inspect a redacted Sea Point dossier before subscribing
              </h2>
              <p className="mt-0.5 text-xs text-surface-300">
                Download the static Sea Point example PDF or test public seal verification at /verify.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <a
                href={SAMPLE_SEA_POINT_PDF_HREF}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-primary-500/40 bg-primary-500/10 px-4 py-2 text-xs font-bold text-primary-200 transition-colors hover:bg-primary-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <FileDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Download Sea Point Sample PDF</span>
              </a>
              <Link
                to="/pilot"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-surface-700 bg-surface-950 px-4 py-2 text-xs font-semibold text-surface-100 transition-colors hover:border-primary-500/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Buy single dossier or enquire
              </Link>
            </div>
          </div>
          <p className="flex items-start gap-2 text-xs leading-relaxed text-surface-300">
            <Shield className="mt-0.5 h-4 w-4 shrink-0 text-primary-400" aria-hidden="true" />
            <span>{getPopiaWarrantyNotice()}</span>
          </p>
        </section>

        {/* Cross-navigation to sibling verticals */}
        <section aria-labelledby="other-verticals-heading" className="space-y-4">
          <h2
            id="other-verticals-heading"
            className="font-display text-lg font-bold text-surface-50"
          >
            Explore other Cape Town partner workflows
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {siblingVerticals.map((sibling) => (
              <Link
                key={sibling.slug}
                to={sibling.path}
                className="flex min-h-[44px] items-center justify-between gap-4 rounded-2xl border border-surface-800 bg-surface-900/60 p-5 transition-colors hover:border-primary-500/60 hover:bg-surface-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <div>
                  <p className="font-mono text-xs font-bold uppercase tracking-wider text-primary-300">
                    {sibling.navLabel}
                  </p>
                  <p className="mt-1 font-display text-base font-bold text-surface-50">
                    {sibling.shortTitle}
                  </p>
                  <p className="mt-1 text-xs text-surface-300">{sibling.heroBadge}</p>
                </div>
                <ArrowRight className="h-5 w-5 shrink-0 text-primary-400" aria-hidden="true" />
              </Link>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
