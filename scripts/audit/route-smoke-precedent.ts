import express from 'express';
import { createDevelopmentPrecedentRouter } from '../../src/server/routes/developmentPrecedentRoutes.ts';

const authed = (_req: any, _res: any, next: any) => {
  _req.user = { uid: 'u1' };
  next();
};
const app = express();
app.use(createDevelopmentPrecedentRouter(authed as any)); // router carries full internal path

const server = app.listen(0, async () => {
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}/api/planning/parcels`;
  const get = async (url: string) => {
    const r = await fetch(base + url);
    return { status: r.status, body: await r.json().catch(() => null) };
  };

  const missing = await get(
    '/C0670013000204880000000000/development-precedent?suburb=HUNTERS%20CREEK'
  );
  console.log('MISSING_ERF', missing.status, JSON.stringify(missing.body).slice(0, 200));

  const live = await get(
    '/C0670013000204880000000000/development-precedent?erfNumber=20488-RE&suburb=HUNTERS%20CREEK'
  );
  console.log(
    'LIVE',
    live.status,
    'tier=',
    live.body?.data?.evidenceTier,
    'records=',
    live.body?.data?.records?.length,
    'summary=',
    JSON.stringify(live.body?.data?.summary)
  );

  const none = await get(
    '/C0670007000107370000000000/development-precedent?erfNumber=1737&suburb=WOODSTOCK'
  );
  console.log(
    'NO_RECORD',
    none.status,
    'tier=',
    none.body?.data?.evidenceTier,
    'records=',
    none.body?.data?.records?.length
  );

  // unauthenticated path: mount a second app without auth middleware hitting handler directly
  const bare = express();
  bare.get('/api/planning/parcels/:sg26/development-precedent', (req, res) => {
    void (async () => {
      const { handleDevelopmentPrecedentRequest } =
        await import('../../src/server/routes/developmentPrecedentRoutes.ts');
      await handleDevelopmentPrecedentRequest(req, res);
    })();
  });
  const s2 = bare.listen(0, async () => {
    const p2 = (s2.address() as any).port;
    const r2 = await fetch(
      `http://127.0.0.1:${p2}/api/planning/parcels/X/development-precedent?erfNumber=1&suburb=Y`
    );
    console.log('UNAUTH', r2.status, JSON.stringify(await r2.json()).slice(0, 120));
    s2.close();
    server.close();
    process.exit(0);
  });
});
