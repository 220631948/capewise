/**
 * ============================================================
 * FILE: src/data/pricing.ts
 * PURPOSE:
 *   Single source of truth for CapeWise public pricing. Holds tier
 *   definitions (ZAR) and derives every displayed annual total and saving
 *   percentage at runtime so no component can publish a contradictory or
 *   stale number. Pricing is presentational only — no billing backend exists.
 *
 * RESPONSIBILITIES:
 *   - Define the ordered PRICING_TIERS array (Explorer -> Enterprise)
 *   - Derive annual totals and saving percentages arithmetically
 *   - Tag every feature with the feature-registry ID that proves it
 *
 * ARCHITECTURE ROLE:
 *   Consumed exclusively by the landing PricingSection (presentation).
 *   Deliberately NOT imported by server.ts or any entitlement code, so the
 *   marketing layer can never become the source of truth for authorisation.
 *
 * KEY ELEMENTS:
 *   - PricingFeature, PricingTier, PricingTierId
 *   - PRICING_TIERS
 *   - computeAnnualTotal, computeAnnualSavingPercent
 *
 * DEPENDENCIES:
 *   - none (pure data + arithmetic)
 *
 * DATA FLOW:
 *   Input: static tier definitions from docs/product/feature-registry.md and
 *     docs/ai/landing-page-pricing-research.md (market anchors)
 *   Output: tier objects + derived figures rendered by PricingSection
 *
 * CHANGE NOTES:
 *   - 2026-10-02: created. Replaces the hardcoded PLANS array that advertised
 *     "Save 20%" while the real figures were 17.9% and 18.6%, and listed
 *     unverifiable features (private Firestore partition, SAML/Okta SSO,
 *     99.9% SLA, OGC WFS, Python/GeoPandas notebooks).
 *   - Saving percentages are COMPUTED, never authored, so they cannot drift.
 *
 * AI AGENT NOTES:
 *   - Never hardcode a saving percentage or annual total in a component.
 *   - Every features[] entry needs a feature-registry ID, or it moves to
 *     comingSoon[]. Never advertise unimplemented capabilities.
 *   - Currency is ZAR. Do not add VAT wording without a product decision.
 * ============================================================
 */

export type PricingTierId = "explorer" | "professional" | "team" | "enterprise";

export interface PricingFeature {
  /** Human-readable benefit shown on the tier card. */
  label: string;
  /** Feature-registry ID (CW-XXX-NNN) evidencing the capability. */
  registryId?: string;
}

export interface PricingTier {
  id: PricingTierId;
  name: string;
  badge?: string;
  highlighted?: boolean;
  description: string;
  /** ZAR per seat per month, billed monthly. null = custom pricing. */
  monthlyPriceZar: number | null;
  /** ZAR per seat per month when billed annually. null = custom. */
  annualMonthlyPriceZar: number | null;
  seats: number | "custom";
  features: PricingFeature[];
  /** Honest disclosures for capabilities not yet generally available. */
  comingSoon: string[];
  cta: { label: string; href: string };
}

export const PRICING_TIERS: PricingTier[] = [
  {
    id: "explorer",
    name: "Explorer",
    badge: "Free",
    description:
      "For anyone evaluating a property: search it, read the statutory position, export what you find.",
    monthlyPriceZar: 0,
    annualMonthlyPriceZar: 0,
    seats: 1,
    features: [
      { label: "Interactive map workspace (MapLibre)", registryId: "CW-EXP-002" },
      { label: "Address, ERF & cadastre search", registryId: "CW-PAR-001" },
      { label: "Parcel identity card — ERF, SG26, ward, extent", registryId: "CW-PAR-002" },
      { label: "Zoning lookup against DMS 2015", registryId: "CW-PLN-001" },
      { label: "Statutory municipal rates (FY2024–FY2026)", registryId: "CW-VAL-001" },
      { label: "CSV & GeoJSON export", registryId: "CW-PAR-004" },
      { label: "1 project · 5 saved drawings", registryId: "CW-COL-001" },
      { label: "Keyboard & focus-accessible UI (WCAG 2.2 AA)", registryId: "CW-EXP-001" },
    ],
    comingSoon: ["Property dossier PDF export (in preview)"],
    cta: { label: "Start free", href: "/register-tenant" },
  },
  {
    id: "professional",
    name: "Professional",
    badge: "Most Popular",
    highlighted: true,
    description:
      "For valuers, planners and conveyancers who need the analysis behind the erf, not just the record.",
    monthlyPriceZar: 699,
    annualMonthlyPriceZar: 599,
    seats: 1,
    features: [
      { label: "Everything in Explorer", registryId: "CW-EXP-002" },
      { label: "Zoning envelope — FAR, coverage, height, setbacks", registryId: "CW-PLN-002" },
      { label: "Development rights card", registryId: "CW-PLN-003" },
      { label: "Comparable-sales CMA with distance weighting", registryId: "CW-VAL-002" },
      { label: "UDZ tax incentive simulator", registryId: "CW-VAL-003" },
      { label: "AI-assisted market valuation with confidence", registryId: "CW-VAL-004" },
      { label: "Statutory badge bar (zoning, extent, rates, FAR, height)", registryId: "CW-PAR-003" },
      { label: "Bookmarks & property watchlists", registryId: "CW-PAR-005" },
      { label: "Unlimited projects & drawings", registryId: "CW-COL-002" },
      { label: "E-mail support", registryId: "CW-EXP-005" },
    ],
    comingSoon: [
      "Heritage overlay detection (in beta)",
      "Site assembly studio (experimental)",
      "Transaction history (in beta)",
    ],
    cta: { label: "Start 14-day trial", href: "/register-tenant" },
  },
  {
    id: "team",
    name: "Team",
    badge: "5 seats",
    description:
      "For development, conveyancing and planning practices working the same pipeline together.",
    monthlyPriceZar: 1999,
    annualMonthlyPriceZar: 1749,
    seats: 5,
    features: [
      { label: "Everything in Professional", registryId: "CW-VAL-004" },
      { label: "5 seats with role-based access", registryId: "CW-ENT-001" },
      { label: "Tenant admin — users, roles & permissions", registryId: "CW-ENT-002" },
      { label: "Multi-parcel portfolio summary", registryId: "CW-PAR-006" },
      { label: "Tasks & workflow management", registryId: "CW-COL-003" },
      { label: "Team collaboration panel", registryId: "CW-COL-004" },
      { label: "Data status & source health dashboard", registryId: "CW-DAT-004" },
      { label: "Priority support", registryId: "CW-EXP-005" },
    ],
    comingSoon: ["Advanced BigQuery analytics (partial)"],
    cta: { label: "Start team trial", href: "/register-tenant" },
  },
  {
    id: "enterprise",
    name: "Enterprise",
    badge: "Custom",
    description:
      "For municipalities, REITs and large portfolios that need bespoke data and contract terms.",
    monthlyPriceZar: null,
    annualMonthlyPriceZar: null,
    seats: "custom",
    features: [
      { label: "Custom seat count & sub-tenancies", registryId: "CW-ENT-001" },
      { label: "Custom spatial data connectors", registryId: "CW-DAT-001" },
      { label: "Private Azure Blob storage for your uploads", registryId: "CW-DAT-002" },
      { label: "Dedicated onboarding & named support contact", registryId: "CW-EXP-005" },
      { label: "Contracted service levels", registryId: "CW-ENT-001" },
    ],
    comingSoon: ["Single sign-on (not yet available)"],
    cta: { label: "Talk to us", href: "/sources" },
  },
];

/** Annual total (ZAR) for a tier billed annually. 0 for free/custom. */
export function computeAnnualTotal(monthlyPriceZar: number): number {
  return monthlyPriceZar * 12;
}

/**
 * Percentage saved by paying annually — derived, never authored.
 * Returns 0 when the figures do not represent a real discount.
 */
export function computeAnnualSavingPercent(
  monthlyPriceZar: number,
  annualMonthlyPriceZar: number,
): number {
  if (!monthlyPriceZar || !annualMonthlyPriceZar) return 0;
  if (annualMonthlyPriceZar >= monthlyPriceZar) return 0;
  const full = computeAnnualTotal(monthlyPriceZar);
  const discounted = computeAnnualTotal(annualMonthlyPriceZar);
  return Math.round(((full - discounted) / full) * 100);
}

