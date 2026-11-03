<!--
FILE: docs/qa/landing-page-test-findings-20261102.md
PURPOSE: Testing findings for Landing page (/) route.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES: Initial findings from functionality, UI/UX, accessibility, console errors review.
-->
# Landing Page (/) Testing Findings

**Route**: `/` (LandingPage)  
**Component**: `src/pages/Landing.tsx`  
**Test Date**: 2026-11-02  
**Environment**: https://capewise-fd-dev.web.app  

## Functionality
- **Route loads**: Landing page is publicly accessible without auth (confirmed by live-public-routes.spec.ts - PASS)
- **Cinematic engine**: Uses WebGL MapLibre canvas with GSAP ScrollTrigger for cinematic scrolling (Acts I-VI). Canvas is lazy-loaded after window load + idle for performance.
- **Hero section**: Has HeroCopy with h1 "Cape Town, mapped." and CTA buttons to `/app/map` and `/sources`
- **Scroll behavior**: Implements scroll-directed cinematic experience with pinned/unpinned containers
- **Reduced motion support**: Respects `prefers-reduced-motion` via `useReducedMotion()`
- **Lazy loading**: Below-fold sections (CustomerSolutionsSection, FeatureCards, PricingSection, SpatialStorySection, SpatialWorkflowStrip, CTASection) are lazy-loaded with Suspense

## UI/UX
- **Hero Copy**: Clear headline, value proposition, two CTAs with good visual hierarchy
- **CTAs**: Primary CTA to `/app/map` (Explore Live Map) - accessible, has proper focus states with min-height 48px
- **Secondary CTA**: To `/sources` (Data Catalog & Provenance)
- **Animations**: Uses motion/react with staggered animations on hero elements
- **Responsive**: Mobile-first with responsive breakpoints (sm, lg, xl)
- **Loading states**: SectionSkeleton for lazy-loaded sections
- **Error boundaries**: SectionErrorBoundary wraps lazy sections
- **Design system**: Uses surface tokens, primary colors as per design system

## Accessibility
- **Heading structure**: Has h1 in HeroCopy ("Cape Town, mapped.") ✓
- **Focus states**: Links have `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]` ✓
- **Touch targets**: Min-height 48px on CTAs ✓ good for mobile
- **Reduced motion**: Respects prefers-reduced-motion ✓
- **ARIA**: Some components have ARIA attributes (role, aria-labelledby in AppScreensExplorer)
- **Known issue**: Lighthouse mobile audit on landing failed heading-order audit on an h4 in parcel/cadastral search section (from QA report) - needs investigation
- **Map accessibility**: Map has screen reader text in MapShell

## Console Errors
- **Public route smoke test**: live-public-routes.spec.ts showed zero page errors, unhandled rejections, and non-ignored failed responses for all 6 public routes including landing (/) ✓

## SEO
- **Meta tags**: Has title, description, keywords, canonical URL, Open Graph tags, Twitter cards ✓
- **Title**: "CapeWise GIS — Urban Property Intelligence" 
- **Description**: Mentions Cape Town cadastral, zoning, infrastructure layers
- **Canonical**: https://capewise.co.za/

## Performance
- **Code splitting**: CinematicMapCanvas lazy loaded, all below-fold sections lazy loaded
- **Font preloading**: Preloads Inter, Space Grotesk, JetBrains Mono fonts
- **Lighthouse** (from QA report): Mobile performance 49, accessibility 98, SEO 92. LCP 5.5s, TBT 930ms, Speed Index 10.3s. Hero paragraph identified as LCP node with ~6.45s element render delay
- **Canvas strategy**: Defers heavy WebGL canvas until after window load + idle to improve initial load

## Issues Found
1. **Performance**: Poor mobile performance (49) - large LCP (5.5s), high TBT (930ms), slow speed index (10.3s). LCP element render delay ~6.45s
2. **Heading hierarchy**: Potential heading order issue with h4 appearing before proper h3/h2 structure in some sections (parcel/cadastral search area per Lighthouse)  
3. **Canvas weight**: Heavy WebGL dependencies (maplibre-gl ~291KB gzip) even with lazy loading

## Recommendations
- Optimize LCP - hero paragraph is LCP element; consider preloading/optimizing
- Fix heading hierarchy issues for better accessibility
- Consider reducing JavaScript bundle size/TBT
- Review third-party script loading
