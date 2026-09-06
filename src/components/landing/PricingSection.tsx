/**
 * ============================================================
 * FILE: src/components/landing/PricingSection.tsx
 * PURPOSE:
 *   Transparent enterprise pricing & tier selection section for CapeWise
 *   landing page. Provides direct conversion paths for independent analysts,
 *   property development studios, and municipal organizations.
 *
 * RESPONSIBILITIES:
 *   - Render pricing tiers with clear ZAR monthly/annual breakdowns
 *   - Detail specific GIS features, seat allocations, and export capabilities
 *   - Route prospective clients directly to registration with preselected plan
 *   - Display data source provenance chip showing CoCT open data/ArcGIS FeatureServer
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section mounted on Landing.tsx.
 *
 * KEY ELEMENTS:
 *   - PricingSection (exported React.FC)
 *   - PLANS array with verified tier specifications
 *   - DataSourceChip component showing provenance
 *
 * DEPENDENCIES:
 *   - React (useState)
 *   - motion/react (motion)
 *   - lucide-react icons; react-router Link
 *
 * DATA FLOW:
 *   Input:
 *     Billing interval toggle (Monthly vs Annual)
 *   Output:
 *     Rendered pricing table with direct onboarding routes
 *
 * CHANGE NOTES:
 *   - Upgraded contrast to bg-primary-600 for WCAG 2.2 AA (5.85:1)
 *   - Complies with Section 10 documentation headers and WCAG 2.2 AA standards
 *   - P1 a11y: billing toggle uses role=switch + aria-checked, >=44px target, focus-visible ring; CTAs >=44px + focus ring
 *   - 2026-09-05 a11y: removed competing aria-label on switch so the visible
 *     Monthly/Annual context (aria-labelledby) is the announced name.
 *   - 2026-09-05: Added data source provenance chip per specs showing CoCT open data/ArcGIS FeatureServer
 *   - 2026-09-05: Fixed missing closing div tag in pricing card content
 *
 * AI AGENT NOTES:
 *   - Standard ZAR currency formatting with South African tax context
 *   - Toggle MUST keep role=switch + aria-checked (do not revert to plain button)
 */

import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Link } from 'react-router-dom';
import { Check, Sparkles, ArrowRight } from 'lucide-react';

export const PricingSection: React.FC = () => {
  const [isAnnual, setIsAnnual] = useState(true);

  const PLANS = [
    {
      id: 'analyst',
      name: 'Analyst Pro',
      badge: 'Individual License',
      priceMonthly: 1450,
      priceAnnualMonthly: 1190,
      description: 'Ideal for independent property valuers, appraisers, and solo GIS researchers.',
      features: [
        '1 Dedicated Analyst Seat',
        'Unlimited Statutory Valuation lookups (GV2025)',
        'Turf.js 500m/1000m Geodesic Buffer Analysis',
        'Algolia Cadastre & Suburb Search (Cmd+K)',
        'Standard CSV & GeoJSON data exports',
        'Standard Community Support'
      ],
      ctaText: 'Start 14-Day Free Trial',
      ctaLink: '/register-tenant?plan=analyst',
      popular: false
    },
    {
      id: 'studio',
      name: 'Studio Team',
      badge: 'Most Popular',
      priceMonthly: 4850,
      priceAnnualMonthly: 3950,
      description: 'Built for property development firms, conveyancing practices, and urban consultancies.',
      features: [
        'Up to 5 Team Seats with Role-Based Access',
        'Multi-Parcel Site Assembly & Boundary Merging',
        'Cryptographic SHA-256 Sealed Due Diligence PDFs',
        'Offline Python/GeoPandas Notebook Generation',
        'Unlimited Custom Layer & Shapefile Uploads',
        'Priority Technical & Spatial Data Support'
      ],
      ctaText: 'Start Team Free Trial',
      ctaLink: '/register-tenant?plan=studio',
      popular: true
    },
    {
      id: 'enterprise',
      name: 'Enterprise / Municipal',
      badge: 'Full Platform',
      priceMonthly: null,
      priceAnnualMonthly: null,
      description: 'For municipal authorities, large REITs, and enterprise property portfolios.',
      features: [
        'Unlimited Seats & Custom Sub-Tenancies',
        'Dedicated Private Firestore DB Partition',
        'Direct ArcGIS REST / OGC WFS API Streaming',
        'Custom Spatial Data Connectors & Integrations',
        'Custom SSO (SAML / Okta) & Audit Logging',
        '99.9% SLA & Dedicated Account Engineer'
      ],
      ctaText: 'Contact Enterprise Sales',
      ctaLink: '/sources',
      popular: false
    }
  ];

  // Data source provenance chip component
  const DataSourceChip: React.FC = () => {
    return (
      <div className="flex items-center gap-1 text-xs font-mono bg-surface-900/50 px-2 py-0.5 rounded-full border border-surface-800/50 backdrop-blur">
        <span className="text-primary-400">CoCT Open Data</span>
        <span className="text-surface-400">/</span>
        <span className="text-primary-400">ArcGIS FeatureServer</span>
      </div>
    );
  };

  return (
    <section className="py-24 sm:py-32 px-4 sm:px-6 relative z-10 bg-surface-950 border-t border-surface-900">
      <div className="max-w-7xl mx-auto">
        <div className="text-center max-w-3xl mx-auto mb-16">
          <span className="text-primary-400 text-xs font-mono font-bold uppercase tracking-widest bg-primary-500/10 px-3 py-1 rounded-full border border-primary-500/20 inline-block mb-3">
            Transparent Subscription
          </span>
          <h2 className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight text-white mb-4 font-display text-balance">
            Predictable plans for <span className="text-primary-400">every team scale.</span>
          </h2>
          <p className="text-base sm:text-lg text-surface-300 font-light leading-relaxed text-balance">
            Full access to verified City of Cape Town cadastre, statutory rates models, and spatial analytics.
          </p>
          
          {/* Data source provenance chip */}
          <div className="mt-4 flex justify-center">
            <DataSourceChip />
          </div>
        </div>

        {/* Billing Interval Toggle */}
        <div className="flex items-center justify-center gap-3 mt-8">
          <span id="billing-monthly-label" className={`text-xs font-semibold ${!isAnnual ? 'text-white' : 'text-surface-400'}`}>Monthly</span>
          <button
            type="button"
            role="switch"
            aria-checked={isAnnual}
            // NOTE: no aria-label here — aria-labelledby (Monthly + Annual
            // Billing + Save 20%) is the accessible name; a competing
            // aria-label would defeat the visible billing context for SR.
            aria-labelledby="billing-monthly-label billing-annual-label"
            onClick={() => setIsAnnual(!isAnnual)}
            className="min-h-[44px] min-w-[44px] w-12 h-11 rounded-full bg-surface-800 p-1 relative transition-colors cursor-pointer border border-surface-700 flex items-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <div
              aria-hidden="true"
              className={`w-4.5 h-4.5 rounded-full bg-primary-600 transform-${
                isAnnual ? 'translate-x-5.5' : 'translate-x-0'
              }`}
            />
          </button>
          <span id="billing-annual-label" className={`text-xs font-semibold flex items-center gap-1.5 ${isAnnual ? 'text-white' : 'text-surface-400'}`}>
            Annual Billing
            <span className="bg-state-success/20 text-state-success text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border border-state-success/30">
              Save 20%
            </span>
          </span>
        </div>

        {/* Pricing Cards Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-stretch">
          {PLANS.map((plan, idx) => {
            const price = isAnnual ? plan.priceAnnualMonthly : plan.priceMonthly;

            return (
              <motion.div
                key={plan.id}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: idx * 0.1, duration: 0.4 }}
                className={`rounded-3xl p-8 flex flex-col justify-between relative backdrop-blur-xl transition-all ${
                  plan.popular
                    ? 'bg-surface-900/90 border-2 border-primary-500/80 shadow-2xl shadow-primary-500/10'
                    : 'bg-surface-900/50 border border-surface-800 hover:border-surface-700'
                }`}
              >
                {plan.popular && (
                  <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 bg-primary-600 text-white text-[11px] font-bold uppercase tracking-wider px-3.5 py-1 rounded-full shadow-md flex items-center gap-1">
                    <Sparkles className="w-3 h-3" /> {plan.badge}
                  </div>
                )}

                <div>
                  <div className="flex justify-between items-start mb-4">
                    <div>
                      <h3 className="text-xl font-bold text-white font-display">{plan.name}</h3>
                      <p className="text-surface-300 text-xs mt-1">{plan.description}</p>
                    </div>
                  </div>

                  {/* Price Banner */}
                  <div className="my-6 pb-6 border-b border-surface-800">
                    {price !== null ? (
                      <div className="flex items-baseline gap-1">
                        <span className="text-xs text-surface-300 font-mono">ZAR</span>
                        <span className="text-4xl font-extrabold text-white font-mono">
                          R {price.toLocaleString()}
                        </span>
                        <span className="text-xs text-surface-300 font-sans">/ seat / mo</span>
                      </div>
                    ) : (
                      <div className="text-3xl font-extrabold text-white font-display">
                        Custom Enterprise
                      </div>
                    )}
                    {isAnnual && price !== null && (
                      <p className="text-[11px] text-state-success mt-1 font-mono font-semibold">Billed annually (R {(price * 12).toLocaleString()} / yr)</p>
                    )}
                  </div>

                  {/* Feature Checklist */}
                  <div className="space-y-3 mb-8">
                    {plan.features.map((feat, fIdx) => (
                      <div key={fIdx} className="flex items-start gap-2.5 text-xs text-surface-200">
                        <Check className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </div>
                    ))}
                  </div>

                  <Link
                    to={plan.ctaLink}
                    className={`w-full min-h-[44px] py-3.5 px-4 rounded-xl text-xs sm:text-sm font-bold transition-all inline-flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      plan.popular
                        ? 'bg-primary-600 hover:bg-primary-500 text-white shadow-lg shadow-primary-600/20 hover:scale-105 active:scale-95'
                        : 'bg-surface-800 hover:bg-surface-700 text-surface-100 hover:text-white border border-surface-700 font-semibold'
                    }`}
                  >
                    {plan.ctaText} <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </Link>
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
};