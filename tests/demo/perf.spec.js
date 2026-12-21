// Frame-time measurement, old page vs new page, with 100 and 400 live asteroids.
// Run alone: DEMO_PERF=1 npx playwright test perf.spec.js --project=chromium --workers=1
// Writes tests/demo/results/perf.json (git-ignored). Numbers depend on the machine and GPU.
const fs = require('fs');
const path = require('path');
const { test, expect, AU } = require('./fixtures');

const OLD = '/tests/demo/fixtures/old_asteroid_demo.html';
const OUT = path.join(__dirname, 'results');

// Stable, non-interacting orbits between 1.3 and 2.9 AU, well away from Earth and the Sun.
function bodies(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const r = (1.3 + 1.6 * ((i * 0.618034) % 1)) * AU, a = i * 2.399963, inc = ((i * 0.37) % 1 - 0.5) * 0.5;
    const v = Math.sqrt(6.6743e-11 * 1.98892e30 / r);
    out.push([r * Math.cos(a), r * Math.sin(inc) * 0.3, r * Math.sin(a), -v * Math.sin(a), v * Math.sin(inc) * 0.2, v * Math.cos(a)]);
  }
  return out;
}
const stats = (a) => { const s = a.slice().sort((x, y) => x - y); const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))]; return { median: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2), max: +s[s.length - 1].toFixed(2), n: s.length }; };

async function measure(page, frames) {
  return await page.evaluate(async (n) => {
    window.__perf = { dt: [], cpu: [] };
    await new Promise((res) => { const t = setInterval(() => { if (window.__perf.dt.length >= n) { clearInterval(t); res(); } }, 50); });
    const r = window.__perf; window.__perf = null;
    return { dt: r.dt.slice(5), cpu: r.cpu.slice(5) };
  }, frames + 5);
}
// Wrap requestAnimationFrame: frame interval (what the user sees) and script time per frame (what the page costs).
const instrument = () => {
  const raf = window.requestAnimationFrame.bind(window); let last = 0;
  window.requestAnimationFrame = (cb) => raf((t) => {
    const t0 = performance.now(); cb(t); const t1 = performance.now();
    if (window.__perf) { if (last) window.__perf.dt.push(t - last); window.__perf.cpu.push(t1 - t0); }
    last = t;
  });
};

test.describe('performance', () => {
  test.skip(!process.env.DEMO_PERF, 'set DEMO_PERF=1 and run with --workers=1');
  test.describe.configure({ mode: 'serial' });
  test.setTimeout(180000);
  const results = {};

  for (const n of [100, 400]) {
    test('PERF old page, ' + n + ' asteroids', async ({ page }) => {
      await page.addInitScript(instrument);
      await page.goto(OLD);
      await page.waitForTimeout(500);
      await page.evaluate((list) => { for (const b of list) window.spawnAsteroid(...b); }, bodies(n));
      await page.waitForTimeout(2500);                            // trails fill to their 400 points
      const m = await measure(page, 300);
      results['old_' + n] = { frame: stats(m.dt), script: stats(m.cpu), active: await page.evaluate(() => window.asteroids.filter((a) => a.alive).length) };
      console.log('old', n, JSON.stringify(results['old_' + n]));
    });

    test('PERF new page, ' + n + ' asteroids', async ({ page }) => {
      await page.addInitScript(instrument);
      await page.goto('/asteroid_demo.html?seed=1');
      await page.waitForFunction(() => window.__sim && window.__sim.ready === true);
      await page.evaluate((list) => window.__sim.spawnBatch(list, 1), bodies(n));
      await page.waitForTimeout(2500);
      const m = await measure(page, 300);
      const info = await page.evaluate(() => ({ active: window.__sim.counts.active, gl: window.__sim.glInfo.renderer, size: window.__sim.size, calls: window.__sim.renderInfo.calls }));
      results['new_' + n] = { frame: stats(m.dt), script: stats(m.cpu), ...info };
      console.log('new', n, JSON.stringify(results['new_' + n]));
      expect(info.active).toBe(n);
      expect(results['new_' + n].frame.median).toBeLessThan(17.5);            // 60 fps
      expect(results['new_' + n].script.median).toBeLessThan(6);
    });
  }

  test('PERF new page, 400 asteroids + debris + explosions (Monte Carlo cloud hitting Earth)', async ({ page }) => {
    await page.addInitScript(instrument);
    await page.goto('/asteroid_demo.html?seed=1');
    await page.waitForFunction(() => window.__sim && window.__sim.ready === true);
    await page.evaluate((list) => { const S = window.__sim; S.spawnBatch(list, 1); const a = S.physics.solveAim(S.day, 700); S.launch(a.x, a.y, a.z, a.vx, a.vy, a.vz); S.monteCarlo(100); }, bodies(300));
    await page.waitForTimeout(1300);                              // impacts start about 1.9 s after launch
    const m = await measure(page, 240);
    const c = await page.evaluate(() => window.__sim.counts);
    results.new_busy = { frame: stats(m.dt), script: stats(m.cpu), counts: c };
    console.log('new busy', JSON.stringify(results.new_busy));
    expect(c.impacts).toBeGreaterThan(5);
    expect(results.new_busy.frame.median).toBeLessThan(17.5);
  });

  test.afterAll(() => {
    if (!Object.keys(results).length) return;
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, 'perf.json'), JSON.stringify(results, null, 2));
    if (results.old_400 && results.new_400) expect(results.new_400.script.median).toBeLessThan(results.old_400.script.median);
  });
});
