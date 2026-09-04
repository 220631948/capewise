# Decisions Log — CapeWise GIS + CRM Upgrade

1. **Integrated Deal Creation**: Enable deal creation directly inside RightDetailDrawer and CadastreDataTableModal so users never lose spatial context.
2. **Canonical 10-Stage Pipeline**: Fully wire the 10 stages in DealsPage to match domain.ts instead of the legacy 5 stages.
3. **Transparent Property Score**: In DealsPage cards and table, show explicit valuation and yield factors.
4. **Persistent Deal Creation**: Ensure capewise:create-deal and direct deal creation writes to Firestore safeFirestore or local state so events dispatched from the map are never dropped.
