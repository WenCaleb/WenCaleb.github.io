const { chromium } = require('playwright');

const BASE = 'http://127.0.0.1:8777';
const pages = [
  { url: '/index.html', name: 'index' },
  { url: '/resources.html', name: 'resources' },
  { url: '/recite.html', name: 'recite' },
];

(async () => {
  const browser = await chromium.launch({ channel: 'msedge' });
  const out = [];
  for (const vp of [
    { name: 'desk', width: 1440, height: 900 },
    { name: 'phone', width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  ]) {
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      isMobile: !!vp.isMobile,
      hasTouch: !!vp.hasTouch,
      deviceScaleFactor: vp.deviceScaleFactor || 1,
    });
    for (const p of pages) {
      const page = await ctx.newPage();
      const errs = [];
      page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
      page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
      page.on('requestfailed', (r) => errs.push('reqfail: ' + r.url() + ' ' + (r.failure() || {}).errorText));
      const t0 = Date.now();
      await page.goto(BASE + p.url, { waitUntil: 'load', timeout: 45000 });
      const loadMs = Date.now() - t0;
      await page.waitForTimeout(2600);
      // full page
      await page.screenshot({ path: `.audit/${p.name}-${vp.name}-full.png`, fullPage: true });
      // viewport only
      await page.screenshot({ path: `.audit/${p.name}-${vp.name}-fold.png` });
      const metrics = await page.evaluate(() => {
        const d = document.documentElement;
        const perf = performance.getEntriesByType('resource');
        const bytes = perf.filter((r) => r.transferSize > 0).reduce((a, r) => a + r.transferSize, 0);
        const big = perf
          .filter((r) => r.transferSize > 40000)
          .sort((a, b) => b.transferSize - a.transferSize)
          .slice(0, 8)
          .map((r) => `${(r.transferSize / 1024).toFixed(0)}KB ${r.name.split('/').pop()}`);
        const overflowX = d.scrollWidth > d.clientWidth + 1 ? d.scrollWidth - d.clientWidth : 0;
        // find elements overflowing right edge
        const bad = [];
        document.querySelectorAll('body *').forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.right > d.clientWidth + 2 && r.left < d.clientWidth) {
            const cs = getComputedStyle(el);
            if (cs.position === 'fixed') return;
            bad.push(el.tagName.toLowerCase() + '.' + (el.className || '').toString().split(' ')[0] + ' right=' + Math.round(r.right));
          }
        });
        return {
          docH: d.scrollHeight,
          bytes,
          big,
          overflowX,
          bad: bad.slice(0, 10),
          fonts: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family + ' ' + f.weight),
          fontStatus: document.fonts.status,
        };
      });
      out.push({ page: p.name, vp: vp.name, loadMs, ...metrics, errs });
      await page.close();
    }
    await ctx.close();
  }
  await browser.close();
  console.log(JSON.stringify(out, null, 2));
})();
