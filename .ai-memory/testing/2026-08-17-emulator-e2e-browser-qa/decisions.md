# Decisions: Full Emulator-First E2E & Browser QA

## Decision 1: Execution Strategy
- Focus on end-to-end verification starting with local environment audit (Firebase emulators on standard ports, seed user verification, dev server running on port 3000).
- Run real browser automation testing using seeded identities (`fdavids0214@gmail.com` super admin, `admin@companya.com` tenant admin, `user@companya.com` standard user).
- Validate full route matrix, GIS canvas (MapLibre + Deck.gl), valuation tiers, tenant isolation, and console/network integrity.
