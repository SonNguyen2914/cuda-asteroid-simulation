// Screenshots for the visual review (new page and the old page side by side).
// Output: tests/demo/shots/*.png (git-ignored); Firefox and WebKit files start with the engine's name.
// Run: npx playwright test shots.spec.js --project=chromium --workers=1   (or firefox / webkit)
const fs = require('fs');
const path = require('path');
const { test, expect, openDemo, canvasBox, AU } = require('./fixtures');

const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const shot = (page, name, opts = {}) => {
  const engine = test.info().project.name;
  return page.screenshot({ path: path.join(OUT, (engine === 'chromium' ? '' : engine + '-') + name + '.png'), ...opts });
};
const settle = (page) => page.waitForTimeout(350);     // hint fade
const OLD = '/tests/demo/fixtures/old_asteroid_demo.html';

test.describe('screenshots', () => {
  test.use({ viewport: { width: 880, height: 900 }, deviceScaleFactor: 2 });

  test('SHOT new 01 empty state', async ({ page }) => {
    await openDemo(page, { seed: 5 });
    await page.evaluate(() => window.__sim.step(290));
    await settle(page);
    await shot(page, 'new-01-empty');
  });

  test('SHOT new 02 mid-launch drag with arrow, km/s and predicted path', async ({ page }) => {
    await openDemo(page, { seed: 5 });
    await page.evaluate(() => window.__sim.step(290));
    const box = await canvasBox(page);
    await page.mouse.move(box.x + 610, box.y + 420);
    await page.mouse.down();
    await page.mouse.move(box.x + 470, box.y + 500, { steps: 8 });
    await settle(page);
    await shot(page, 'new-02-drag');
    await shot(page, 'new-02-drag-zoom', { clip: { x: box.x + 330, y: box.y + 330, width: 360, height: 240 } });
    await page.mouse.up();
  });

  test('SHOT new 03 Monte Carlo cloud', async ({ page }) => {
    await openDemo(page, { seed: 5 });
    await page.evaluate(() => { const S = window.__sim, A = 1.496e11; S.step(150); S.launch(-1.5 * A, 0.25 * A, 0.4 * A, 6000, -2500, -19000); S.step(60); S.monteCarlo(120); S.step(330); });
    await settle(page);
    await shot(page, 'new-03-montecarlo');
  });

  test('SHOT new 04 close approach turns red', async ({ page }) => {
    await openDemo(page, { seed: 9 });
    await page.evaluate(() => {
      const S = window.__sim; S.step(200);
      // a near miss: the impact course nudged so the cloud sweeps past Earth just outside the impact radius
      const a = S.physics.solveAim(); S.launch(a.x, a.y, a.z, a.vx + 55, a.vy + 75, a.vz); S.monteCarlo(60);
      S.step(1170);
    });
    await settle(page);
    await shot(page, 'new-04-close-red');
    const box = await canvasBox(page);
    const p = await page.evaluate(() => { const e = window.__sim.earth; return window.__sim.project(e.x, e.y, e.z); });
    await shot(page, 'new-04-close-red-zoom', { clip: { x: Math.max(box.x, box.x + p.x - 170), y: Math.max(box.y, box.y + p.y - 120), width: 340, height: 240 } });
  });

  test('SHOT new 05 Earth impact with explosion, flash and debris', async ({ page }) => {
    await openDemo(page, { seed: 9 });
    await page.evaluate(() => {
      const S = window.__sim; S.step(200);
      const a = S.physics.solveAim(); S.launch(a.x, a.y, a.z, a.vx, a.vy, a.vz); S.monteCarlo(150);
      for (let i = 0; i < 1300 && S.counts.impacts < 4; i++) S.step(1);
      S.step(30);
    });
    await settle(page);
    await shot(page, 'new-05-earth-impact');
    const box = await canvasBox(page);
    const p = await page.evaluate(() => { const e = window.__sim.earth; return window.__sim.project(e.x, e.y, e.z); });
    await shot(page, 'new-05-earth-impact-zoom', { clip: { x: Math.max(box.x, box.x + p.x - 170), y: Math.max(box.y, box.y + p.y - 120), width: 340, height: 240 } });
    await page.evaluate(() => window.__sim.step(700));
    await shot(page, 'new-05b-after-impacts');
  });

  test('SHOT new 06 Sun breakup', async ({ page }) => {
    await openDemo(page, { seed: 3 });
    await page.evaluate(() => {
      const S = window.__sim, A = 1.496e11; S.step(100);
      S.launch(-0.9 * A, 0.2 * A, -0.5 * A, 2500, 0, -5200); S.launch(0.7 * A, -0.1 * A, -0.8 * A, 3000, 500, 4500);
      for (let i = 0; i < 2500 && S.fx.total.sun === 0; i++) S.step(1);
      S.step(14);
    });
    await settle(page);
    await shot(page, 'new-06-sun-breakup');
    const box = await canvasBox(page);
    await shot(page, 'new-06-sun-breakup-zoom', { clip: { x: box.x + 230, y: box.y + 180, width: 340, height: 240 } });
    await page.evaluate(() => window.__sim.step(60));
    await shot(page, 'new-06b-sun-fragments-zoom', { clip: { x: box.x + 230, y: box.y + 180, width: 340, height: 240 } });
  });

  test('SHOT new 07 asteroid-asteroid collision', async ({ page }) => {
    await openDemo(page, { seed: 11 });
    await page.evaluate(() => {
      const S = window.__sim, A = 1.496e11; S.step(60);
      // two bodies that meet: fly A forward 220 steps, then find B by flying backward from the meeting point
      const a0 = [-1.3 * A, 0.15 * A, 0.9 * A, 9000, -500, 17000];
      const end = S.physics.propagate(a0, S.day, 220);
      const back = S.physics.propagate([end[0], end[1], end[2], 14000, 1500, 9000], S.day, 220);
      S.launch(...a0);
      S.launch(back[0], back[1], back[2], -back[3], -back[4], -back[5]);
      for (let i = 0; i < 400 && S.counts.collisions === 0; i++) S.step(1);
      S.step(20);
    });
    expect(await page.evaluate(() => window.__sim.counts.collisions)).toBe(1);
    await settle(page);
    await shot(page, 'new-07-collision');
    const box = await canvasBox(page);
    const p = await page.evaluate(() => { const e = window.__sim.fx.effects.find((x) => x.type === 'collision'); return window.__sim.project(e.x * 1.496e11, e.y * 1.496e11, e.z * 1.496e11); });
    await shot(page, 'new-07-collision-zoom', { clip: { x: Math.max(box.x, box.x + p.x - 170), y: Math.max(box.y, box.y + p.y - 120), width: 340, height: 240 } });
  });

  test.describe('phone', () => {
    // Playwright's Firefox has no isMobile mode; the narrow viewport and touch still apply there.
    test.use({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 3, hasTouch: true, isMobile: async ({ browserName }, use) => use(browserName !== 'firefox') });
    test('SHOT new 08 phone layout 360 px', async ({ page }) => {
      await openDemo(page, { seed: 9 });
      await page.evaluate(() => window.__sim.step(290));
      await settle(page);
      await shot(page, 'new-08-phone-360-empty', { fullPage: true });
      await page.evaluate(() => {
        const S = window.__sim; const a = S.physics.solveAim(); S.launch(a.x, a.y, a.z, a.vx, a.vy, a.vz); S.monteCarlo(200);
        for (let i = 0; i < 1300 && S.counts.impacts < 3; i++) S.step(1);
        S.step(24);
      });
      await settle(page);
      await shot(page, 'new-08-phone-360-impact', { fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    });
  });

  test('SHOT new 09 zoomed-in Earth and Sun (craft check)', async ({ page }) => {
    await openDemo(page, { seed: 5 });
    await page.evaluate(() => window.__sim.step(520));
    const box = await canvasBox(page);
    await page.mouse.move(box.x + 400, box.y + 300);
    await page.mouse.wheel(0, -400);
    await page.mouse.move(box.x + 400, box.y + 300); await page.mouse.down({ button: 'right' }); await page.mouse.move(box.x + 330, box.y + 250, { steps: 4 }); await page.mouse.up({ button: 'right' });
    await settle(page);
    await shot(page, 'new-09-zoomed');
  });

  test('SHOT new 10 keyboard focus ring and 768 px tablet width', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await openDemo(page, { seed: 5 });
    await page.evaluate(() => { const S = window.__sim; S.step(200); S.launch(0, 0.2 * 1.496e11, 1.6 * 1.496e11, -22000, 0, 0); S.step(120); });
    await page.locator('h1').click();
    for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
    await settle(page);
    await shot(page, 'new-10-tablet-focus');
  });

  // ---- the old page, for comparison ----
  test('SHOT old 01 empty state', async ({ page }) => {
    await page.goto(OLD);
    await page.waitForTimeout(1500);
    await shot(page, 'old-01-empty');
  });

  test('SHOT old 02 Monte Carlo cloud', async ({ page }) => {
    await page.goto(OLD);
    await page.waitForTimeout(700);
    await page.evaluate(() => { const A = 1.496e11; window.spawnAsteroid(-1.5 * A, 0.25 * A, 0.4 * A, 6000, -2500, -19000); window.lastLaunch = { wx: -1.5 * A, wy: 0.25 * A, wz: 0.4 * A, vx: 6000, vy: -2500, vz: -19000 }; document.getElementById('btn-mc').disabled = false; });
    await page.waitForTimeout(170);
    await page.locator('#mc-slider').fill('100');
    await page.locator('#btn-mc').click();
    await page.waitForTimeout(920);
    await shot(page, 'old-02-montecarlo');
  });

  test('SHOT old 03 close approach / impact near Earth', async ({ page }) => {
    await page.goto(OLD);
    await page.waitForTimeout(300);
    // the old page has no hook: drop a cloud right next to Earth so that some are red and some impact
    await page.evaluate(() => {
      const A = 1.496e11, e = window.getEarthPos(window.day), w = 2 * Math.PI / (365.25 * 86400);
      const evx = -A * w * Math.sin(window.day / 365.25 * 2 * Math.PI), evz = A * w * Math.cos(window.day / 365.25 * 2 * Math.PI);
      for (let i = 0; i < 60; i++) {
        const a = i / 60 * 2 * Math.PI, r = (0.08 + 0.1 * ((i * 7) % 10) / 10) * A;
        window.spawnAsteroid(e.x + r * Math.cos(a), r * 0.4 * Math.sin(3 * a), e.z + r * Math.sin(a), evx - 9000 * Math.cos(a), 0, evz - 9000 * Math.sin(a));
      }
    });
    await page.waitForTimeout(260);
    await shot(page, 'old-03-close-impact');
    const box = await page.locator('#canvas-container canvas').boundingBox();
    await shot(page, 'old-03-close-impact-zoom', { clip: { x: box.x + 380, y: box.y + 180, width: 340, height: 240 } });
  });
});
