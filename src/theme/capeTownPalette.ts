/**
 * CapeWise Urban Property Intelligence — Official Design System Color Palette
 * Inspired by Cape Town's natural landscapes and urban architectural elements.
 */

export const CAPE_TOWN_PALETTE = {
  // Ocean & Coastline (Table Bay, Atlantic Ocean, False Bay)
  ocean: {
    50: '#f0f9ff',
    100: '#e0f2fe',
    200: '#bae6fd',
    300: '#7dd3fc',
    400: '#38bdf8',
    500: '#0284c7', // Primary Ocean Blue
    600: '#0369a1',
    700: '#075985',
    800: '#0c4a6e', // Deep Atlantic Navy
    900: '#082f49',
    950: '#031424',
    teal: '#0e7490', // False Bay Teal
  },

  // Mountain & Granite Slate (Table Mountain, Devil's Peak, Lion's Head)
  mountain: {
    abyss: '#090d16',   // Deepest Map Canvas Slate
    slate900: '#0f172a', // Card Canvas Dark Mode
    slate800: '#1e293b', // Primary Surface Dark Mode
    slate700: '#334155', // Border / Neutral Dark Mode
    slate600: '#475569', // Muted Text Dark / Subdued Gray
    slate400: '#94a3b8', // Body Secondary Text
    granite: '#64748b',  // Table Mountain Granite Text
    sandstone: '#f8fafc', // Salt White Light Mode Canvas
  },

  // Fynbos & Flora (Cape Protea, Gold, Disa Flower)
  fynbos: {
    proteaPink: '#e11d48',  // Protea Rose Highlight
    proteaRose: '#f43f5e',  // Active Drawing Accent
    gold: '#f59e0b',        // Fynbos Gold / Warning Accent
    amber: '#d97706',       // Valuation Accent
    disaPurple: '#8b5cf6',   // High Density Zone Accent
  },

  // Winelands & Nature (Constantia, Stellenbosch, Kirstenbosch Greenery)
  winelands: {
    olive: '#15803d',       // Vineyard Olive Green
    emerald: '#047857',     // Cape Emerald GIS Success
    foliage: '#065f46',     // Parks & Open Space Zone
    lime: '#84cc16',        // Low-Density Residential
    mint: '#10b981',        // OSINT Verified Badge
  },

  // Urban Architecture & Sandstone (Bo-Kaap Terracotta, Sandstone, Copper)
  urban: {
    terracotta: '#ea580c',  // Heritage & Special Zone
    sandstone: '#fef3c7',   // Sandstone Warm Tint
    copper: '#c2410c',       // Commercial Mixed-Use Accent
    harbor: '#2563eb',      // Port & Maritime Logistics Zone
  }
} as const;

export type CapeTownPalette = typeof CAPE_TOWN_PALETTE;

/**
 * CSS Variable declaration snippet or Tailwind reference object
 */
export const CAPE_TOWN_CSS_TOKENS = `
  --ct-ocean-primary: #0284c7;
  --ct-ocean-deep: #0c4a6e;
  --ct-ocean-teal: #0e7490;
  --ct-mountain-slate: #0f172a;
  --ct-mountain-granite: #475569;
  --ct-fynbos-rose: #e11d48;
  --ct-fynbos-gold: #f59e0b;
  --ct-winelands-emerald: #047857;
  --ct-urban-terracotta: #ea580c;
`;
