/**
 * ============================================================
 * FILE: src/pages/PartnerVerticalPage.tsx
 * PURPOSE:
 *   Public vertical partner page mounted at /partners/estate-agencies,
 *   /partners/conveyancers, and /partners/town-planners under PublicLayout.
 *   Resolves vertical metadata, sets unique document title and meta
 *   description via useRouteMeta, and renders PartnerVerticalLayout.
 *
 * RESPONSIBILITIES:
 *   - Register vertical-specific document.title and meta description
 *   - Render PartnerVerticalLayout with the matching PartnerVerticalConfig
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded public route component mounted in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - PartnerVerticalPage (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react
 *   - @/hooks/useRouteMeta
 *   - @/components/partners/partnerVerticals
 *   - @/components/partners/PartnerVerticalLayout
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial vertical partner route page.
 * ============================================================
 */

import React from 'react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  PARTNER_VERTICALS,
  type PartnerVerticalSlug,
} from '@/components/partners/partnerVerticals';
import { PartnerVerticalLayout } from '@/components/partners/PartnerVerticalLayout';

export interface PartnerVerticalPageProps {
  vertical: PartnerVerticalSlug;
}

export const PartnerVerticalPage: React.FC<PartnerVerticalPageProps> = ({ vertical }) => {
  const config = PARTNER_VERTICALS[vertical];

  useRouteMeta({
    title: config.metaTitle,
    description: config.metaDescription,
  });

  return <PartnerVerticalLayout vertical={config} />;
};
