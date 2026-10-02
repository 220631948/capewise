import { chromium } from '@playwright/test';
const b = await chromium.launch({ executablePath: process.env.CW_CHROME, args:['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://localhost:3000/', { waitUntil: 'load', timeout: 45000 });
await p.waitForTimeout(6000);
const out = await p.evaluate(() => {
  const lum = (c) => { const m = c.match(/\d+/g); if(!m) return null; const [r,g,bl]=m.slice(0,3).map(Number);
    const f=v=>{v/=255; return v<=0.03928? v/12.92 : Math.pow((v+0.055)/1.055,2.4)};
    return 0.2126*f(r)+0.7152*f(g)+0.0722*f(bl); };
  const bgOf = (el) => { let n=el; while(n){ const c=getComputedStyle(n).backgroundColor;
      if(c && c!=='rgba(0, 0, 0, 0)' && c!=='transparent') return c; n=n.parentElement; } return 'rgb(2,6,23)'; };
  const rows=[];
  const els=[...document.querySelectorAll('.landing-dark-editorial [class*="text-surface-"]')];
  for (const el of els.slice(0,40)) {
    const cs=getComputedStyle(el); const fg=cs.color; const bg=bgOf(el);
    const L1=lum(fg), L2=lum(bg); if(L1==null||L2==null) continue;
    const ratio=(Math.max(L1,L2)+0.05)/(Math.min(L1,L2)+0.05);
    rows.push({ cls: (el.className||'').toString().split(' ').filter(c=>c.startsWith('text-surface-')).join(' '), fg, bg, ratio: +ratio.toFixed(2), txt:(el.textContent||'').trim().slice(0,30) });
  }
  rows.sort((a,b)=>a.ratio-b.ratio);
  const failing = rows.filter(r=>r.ratio<4.5).length;
  return { total: rows.length, failing, worst: rows.slice(0,10), best: rows.slice(-3) };
});
console.log(JSON.stringify(out,null,2));
await b.close();
