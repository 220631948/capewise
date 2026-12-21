import { queryDevelopmentPrecedent } from '../../src/services/planning/developmentPrecedentService.ts';

const CASES = [
  { sg26: 'C0670013000204880000000000', erf: '20488-RE', suburb: 'HUNTERS CREEK' },
  { sg26: 'C0670020000012930000000000', erf: '1293', suburb: 'SCOTTSDENE' },
  { sg26: 'C0670007000107370000000000', erf: '1737', suburb: 'WOODSTOCK' },
];

for (const c of CASES) {
  const r = await queryDevelopmentPrecedent({
    parcelSg26: c.sg26,
    erfNumber: c.erf,
    suburb: c.suburb,
  });
  console.log(
    JSON.stringify({
      input: c,
      tier: r.evidenceTier,
      records: r.records.length,
      summary: r.summary,
      firstCase: r.records[0] ?? null,
      unavailableReason: r.unavailableReason,
    })
  );
}
