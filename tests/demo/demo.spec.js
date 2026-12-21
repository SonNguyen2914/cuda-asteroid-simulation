// Browser tests for asteroid_demo.html. Test names start with the requirement IDs of
// FEATURES-INVENTORY.md (R1-R5, P1-P14, C1-C8, V1-V13, S1-S5) or with a tag for the
// extra requirements (ADD = additions, Q = quality/robustness).
const fs = require('fs');
const path = require('path');
const { test, expect, openDemo, canvasBox, readPixel, readMax, cameraBasis, loadOldPhysics, ROOT, PAGE_FILE, CDN, AU } = require('./fixtures');

const HTML = fs.readFileSync(PAGE_FILE, 'utf8');
const sim = (page, fn, arg) => page.evaluate(fn, arg);
const counts = (page) => page.evaluate(() => window.__sim.counts);
const bodies = (page) => page.evaluate(() => window.__sim.asteroids);
const near = (a, b, tol) => Math.abs(a - b) <= tol;

/** Real mouse drag inside the canvas (canvas-relative CSS px). */
async function drag(page, from, to, opts = {}) {
  const box = await canvasBox(page);
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down({ button: opts.button || 'left' });
  await page.mouse.move(box.x + to[0], box.y + to[1], { steps: opts.steps || 6 });
  if (opts.hold) return box;
  await page.mouse.up({ button: opts.button || 'left' });
  return box;
}
/** Synthetic touch pointer event on the canvas (works in every engine). */
async function touch(page, type, id, x, y) {
  await page.evaluate(([t, pid, cx, cy]) => {
    const c = document.querySelector('#canvas-container canvas'), r = c.getBoundingClientRect();
    c.dispatchEvent(new PointerEvent(t, { pointerId: pid, pointerType: 'touch', isPrimary: pid === 11, clientX: r.left + cx, clientY: r.top + cy,
      bubbles: true, cancelable: true, button: t === 'pointermove' ? -1 : 0, buttons: t === 'pointerup' ? 0 : 1 }));
  }, [type, id, x, y]);
}
/** Launch a body that rides along with Earth at `offset` (AU) plus a relative velocity (m/s). */
async function launchNearEarth(page, offset, relVel = [0, 0, 0]) {
  await page.evaluate(([o, v, au]) => {
    const e = window.__sim.earth;
    window.__sim.launch(e.x + o[0] * au, e.y + o[1] * au, e.z + o[2] * au, e.vx + v[0], e.vy + v[1], e.vz + v[2]);
  }, [offset, relVel, AU]);
}
/** Step one substep at a time until pred(sim) is true; returns the number of steps taken. */
async function stepUntil(page, predSrc, max = 3000) {
  return await page.evaluate(([src, m]) => {
    const pred = new Function('s', 'return (' + src + ');');
    for (let i = 0; i < m; i++) { if (pred(window.__sim)) return i; window.__sim.step(1); }
    return pred(window.__sim) ? m : -1;
  }, [predSrc, max]);
}

// ===========================================================================
test.describe('R: README promises', () => {
  test('R1 opens from file:// with no build step; only the pinned CDN script is requested', async ({ page, guard }) => {
    await page.goto('file://' + PAGE_FILE + '?seed=1');
    await page.waitForFunction(() => window.__sim && window.__sim.ready === true);
    const f0 = await sim(page, () => window.__sim.frames);
    await expect.poll(() => sim(page, () => window.__sim.frames)).toBeGreaterThan(f0 + 5);
    const external = guard.requests.filter((u) => !u.startsWith('file:') && !u.startsWith('data:') && !u.startsWith('blob:'));
    expect(external).toEqual([CDN]);
    expect(await page.title()).toBe('GPU Asteroid Monte Carlo - 3D Demo');
  });

  test('R1 scripts/asteroid_demo.html is identical to the root file; single file, no build inputs', async () => {
    const copy = fs.readFileSync(path.join(ROOT, 'scripts', 'asteroid_demo.html'), 'utf8');
    expect(copy === HTML).toBe(true);
    const srcs = [...HTML.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
    expect(srcs).toEqual([CDN]);                                  // exactly one external script, exact version
    expect(HTML).toMatch(/three\.js\/r128\/three\.min\.js" integrity="sha512-[A-Za-z0-9+/=]+" crossorigin="anonymous"/);
    expect(HTML).not.toMatch(/<link[^>]+rel="stylesheet"/);
    expect(HTML).not.toMatch(/\bimport\s+[\w{*]/);
    expect(HTML).not.toMatch(/type="module"/);
    expect([...HTML.matchAll(/https?:\/\/[^\s"')]+/g)].map((m) => m[0]).filter((u) => u !== CDN)).toEqual([]);
  });

  test('R1 the real CDN file loads (no cache) and matches the pinned integrity hash', async ({ page, context }) => {
    await context.unroute(CDN);
    await openDemo(page);
    const hash = await page.evaluate(async (url) => {
      const buf = await (await fetch(url)).arrayBuffer();
      const h = await crypto.subtle.digest('SHA-512', buf);
      return 'sha512-' + btoa(String.fromCharCode(...new Uint8Array(h)));
    }, CDN);
    expect(HTML).toContain('integrity="' + hash + '"');
    expect(await sim(page, () => THREE.REVISION)).toBe('128');
  });

  test('R1 Q clear message when three.js cannot be loaded (no blank box)', async ({ page, context, guard, browserName }) => {
    guard.allow(/requestfailed|Failed to load resource|ERR_FAILED|ERR_BLOCKED/);
    // Firefox reports the blocked script (blocked by this test) in its own words: a CORS and an integrity message.
    if (browserName === 'firefox') guard.allow(/(Cross-Origin Request Blocked|integrity attribute match)[\s\S]*three\.js\/r128\/three\.min\.js/);
    await context.unroute(CDN);
    await context.route(CDN, (r) => r.abort());
    await page.goto('/asteroid_demo.html');
    await expect(page.locator('#stage-msg')).toBeVisible();
    await expect(page.locator('#stage-msg')).toContainText('three.js');
    expect(await sim(page, () => window.__sim.ready)).toBe(false);
    const box = await page.locator('#canvas-container').boundingBox();
    expect(box.height).toBeGreaterThan(300);
  });

  test('R1 Q clear message when WebGL is unavailable', async ({ page }) => {
    await page.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type) { return /webgl/.test(type) ? null : orig.apply(this, arguments); };
    });
    await page.goto('/asteroid_demo.html');
    await expect(page.locator('#stage-msg')).toBeVisible();
    await expect(page.locator('#stage-msg')).toContainText('WebGL');
    expect(await sim(page, () => window.__sim.ready)).toBe(false);
  });

  test('R2 C1 P14 left-drag launches: launch point under the pointer, 80 m/s per pixel along camera right/up', async ({ page }) => {
    await openDemo(page);
    await drag(page, [250, 200], [370, 150]);                     // 120 px right, 50 px up
    const s = await sim(page, () => ({ c: window.__sim.counts, l: window.__sim.lastLaunch, a: window.__sim.asteroids, cam: window.__sim.camera }));
    expect(s.c.active).toBe(1);
    expect(s.a).toHaveLength(1);
    const b = cameraBasis(s.cam.lon, s.cam.lat, s.cam.dist);
    const want = [0, 1, 2].map((i) => b.right[i] * 120 * 80 + b.up[i] * 50 * 80);
    for (let i = 0; i < 3; i++) expect(Math.abs([s.l.vx, s.l.vy, s.l.vz][i] - want[i])).toBeLessThan(1e-6 * 80 * 130);
    expect(near(Math.hypot(s.l.vx, s.l.vy, s.l.vz), 80 * 130, 1e-6)).toBe(true);
    // launch point: on the plane through the origin facing the camera, under the mouse-down point
    expect(Math.abs(s.l.x * b.forward[0] + s.l.y * b.forward[1] + s.l.z * b.forward[2]) / AU).toBeLessThan(1e-9);
    const p = await sim(page, (l) => window.__sim.project(l.x, l.y, l.z), s.l);
    expect(Math.hypot(p.x - 250, p.y - 200)).toBeLessThan(0.75);
    expect(s.a[0].vx).toBe(s.l.vx);
  });

  test('R3 C5 P12 Monte Carlo button: disabled until a launch, then sprays N samples around the last launch', async ({ page }) => {
    await openDemo(page);
    const mc = page.locator('#btn-mc');
    await expect(mc).toBeDisabled();
    await sim(page, () => window.__sim.launch(1.5 * 1.496e11, 0.1 * 1.496e11, 0, 1000, 2000, 3000));
    await expect(mc).toBeEnabled();
    await mc.click();
    expect((await counts(page)).active).toBe(51);
    const list = await bodies(page);
    const batch = list.filter((b) => b.batch > 0);
    expect(batch).toHaveLength(50);
    expect(new Set(batch.map((b) => b.batch)).size).toBe(1);
    expect(list.filter((b) => b.batch === -1)).toHaveLength(1);
  });

  test('R4 collisions, Sun breakup and Earth impact each happen and each has its own visual effect', async ({ page }) => {
    await openDemo(page);
    // Earth impact
    await launchNearEarth(page, [0, 0.02, 0]);
    await sim(page, () => window.__sim.step(1));
    // collision: two separately launched asteroids 0.005 AU apart
    await sim(page, () => { const A = 1.496e11; window.__sim.launch(0, 2 * A, 0, 15000, 0, 0); window.__sim.launch(0, 2.005 * A, 0, 15000, 0, 0); window.__sim.step(1); });
    // Sun breakup: dropped at rest just outside the breakup radius
    await sim(page, () => { window.__sim.launch(0.081 * 1.496e11, 0, 0, 0, 0, 0); });
    expect(await stepUntil(page, 's.fx.total.sun > 0', 60)).toBeGreaterThanOrEqual(0);
    const s = await sim(page, () => ({ c: window.__sim.counts, fx: window.__sim.fx }));
    expect(s.c.impacts).toBe(1);
    expect(s.c.collisions).toBe(1);
    expect(s.fx.total).toEqual({ sun: 1, earth: 1, collision: 1 });
  });

  test('R5 P3 full 3D state: out-of-plane position and velocity evolve under gravity', async ({ page }) => {
    await openDemo(page);
    await sim(page, () => window.__sim.launch(1.5 * 1.496e11, 0.4 * 1.496e11, 0.2 * 1.496e11, 500, 6000, 21000));
    const before = (await bodies(page))[0];
    await sim(page, () => window.__sim.step(300));
    const after = (await bodies(page))[0];
    for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz']) expect(after[k]).not.toBe(before[k]);
    expect(Math.abs(after.y - before.y) / AU).toBeGreaterThan(0.05);
    // and it matches the pure integrator exactly
    const want = await sim(page, (b) => window.__sim.physics.propagate([b.x, b.y, b.z, b.vx, b.vy, b.vz], 0, 300), before);
    for (let i = 0; i < 6; i++) expect([after.x, after.y, after.z, after.vx, after.vy, after.vz][i]).toBe(want[i]);
  });
});

// ===========================================================================
test.describe('P: physics in the page', () => {
  test('P1 P2 the page runs with the project constants', async ({ page }) => {
    await openDemo(page);
    const c = await sim(page, () => window.__sim.constants);
    expect(c).toMatchObject({ G: 6.6743e-11, M_SUN: 1.98892e30, M_EARTH: 5.97219e24, AU: 1.496e11, DAY: 86400, DT: 8640,
      CLOSE_THRESHOLD: 0.05 * AU, EARTH_HIT: 0.04 * AU, SUN_KILL: 0.08 * AU, COLLISION_DIST: 0.008 * AU, SOFT: 0.005 * AU,
      POS_SIGMA: 0.02 * AU, VEL_SIGMA: 500, SPEED_PER_PX: 80, RING: 400, EARTH_TRAIL_POINTS: 2000 });
  });

  test('P2 self-check in the browser: circular orbit radius 0.1%, energy 1e-6 over a year; impact course hits', async ({ page }) => {
    await openDemo(page);
    const r = await sim(page, () => {
      const S = window.__sim, c = S.constants, R = c.AU, GM = c.G * c.M_SUN;
      const v = Math.sqrt(GM * R * R / Math.pow(R * R + c.SOFT * c.SOFT, 1.5));
      let s = [R, 0, 0, 0, 0, v], d = 0, maxDr = 0, maxDe = 0;
      const e0 = S.physics.energySun(s);
      for (let i = 0; i < 3653; i++) {
        s = S.physics.propagate(s, d, 1, false); d = s[6];
        maxDr = Math.max(maxDr, Math.abs(Math.hypot(s[0], s[1], s[2]) - R) / R);
        maxDe = Math.max(maxDe, Math.abs((S.physics.energySun(s) - e0) / e0));
      }
      return { maxDr, maxDe };
    });
    expect(r.maxDr).toBeLessThan(1e-3);
    expect(r.maxDe).toBeLessThan(1e-6);
    // impact course, flown by the real simulation loop
    await sim(page, () => { const a = window.__sim.physics.solveAim(); window.__sim.launch(a.x, a.y, a.z, a.vx, a.vy, a.vz); });
    const n = await stepUntil(page, 's.counts.impacts > 0', 1200);
    expect(n).toBeGreaterThan(600);
  });

  test('OLDvsNEW the live page follows the old page physics to 1e-9 after 1000 substeps', async ({ page }) => {
    const OLD = loadOldPhysics();
    await openDemo(page);
    const L = [-0.8 * AU, 0.3 * AU, 1.1 * AU, 12000, -3000, 9000];
    const got = await sim(page, (l) => { window.__sim.launch(...l); window.__sim.step(1000); const b = window.__sim.asteroids[0]; return { b, day: window.__sim.day }; }, L);
    let o = { x: L[0], y: L[1], z: L[2], vx: L[3], vy: L[4], vz: L[5] }, day = 0;
    for (let i = 0; i < 1000; i++) { day += OLD.DT / OLD.DAY; const ep = OLD.getEarthPos(day); o = OLD.rk4Step(o.x, o.y, o.z, o.vx, o.vy, o.vz, ep.x, ep.y, ep.z, OLD.DT); }
    expect(got.day).toBe(day);
    expect(Math.hypot(got.b.x - o.x, got.b.y - o.y, got.b.z - o.z) / Math.hypot(o.x, o.y, o.z)).toBeLessThan(1e-9);
    expect(Math.hypot(got.b.vx - o.vx, got.b.vy - o.vy, got.b.vz - o.vz) / Math.hypot(o.vx, o.vy, o.vz)).toBeLessThan(1e-9);
  });

  test('P4 Earth moves on its 1 AU circle in the x-z plane', async ({ page }) => {
    await openDemo(page);
    const e0 = await sim(page, () => window.__sim.earth);
    await sim(page, () => window.__sim.step(913));               // 91.3 days = a quarter orbit
    const e1 = await sim(page, () => ({ e: window.__sim.earth, day: window.__sim.day }));
    expect(near(Math.hypot(e0.x, e0.z) / AU, 1, 1e-9)).toBe(true);
    expect(near(Math.hypot(e1.e.x, e1.e.z) / AU, 1, 1e-9)).toBe(true);
    expect(e1.e.y).toBe(0);
    expect(near(e1.day, 91.3, 1e-6)).toBe(true);
    expect(near(Math.atan2(e1.e.z, e1.e.x), 2 * Math.PI * 91.3 / 365.25, 1e-6)).toBe(true);
  });

  for (const hz of [0, 30, 144]) {
    test('P5 pace is 360 substeps (36 days) per second at ' + (hz || 'native') + ' Hz refresh', async ({ page }) => {
      // Record every frame's timestamp; for 30/144 Hz replace requestAnimationFrame with a timer at that rate.
      await page.addInitScript((rate) => {
        window.__ts = [];
        if (rate) {
          let id = 0; const timers = new Map();
          window.requestAnimationFrame = (cb) => { const i = ++id; timers.set(i, setTimeout(() => { timers.delete(i); const n = performance.now(); window.__ts.push(n); cb(n); }, 1000 / rate)); return i; };
          window.cancelAnimationFrame = (i) => { clearTimeout(timers.get(i)); timers.delete(i); };
        } else {
          const raf = window.requestAnimationFrame.bind(window);
          window.requestAnimationFrame = (cb) => raf((t) => { window.__ts.push(t); cb(t); });
        }
      }, hz);
      await openDemo(page, { paused: false });
      await page.waitForTimeout(300);
      const r = await page.evaluate(async () => {
        const i0 = window.__ts.length, s0 = window.__sim.substeps;
        await new Promise((res) => setTimeout(res, 2000));
        const ts = window.__ts.slice(i0 - 1), sub = window.__sim.substeps - s0;
        let credited = 0, slow = 0;
        for (let i = 1; i < ts.length; i++) { const dt = ts[i] - ts[i - 1]; credited += Math.min(100, dt); if (dt > 100) slow++; }
        return { sub, frames: ts.length - 1, seconds: (ts[ts.length - 1] - ts[0]) / 1000, credited: credited / 1000, slow };
      });
      // exact: substeps follow elapsed time (frames longer than 100 ms are clamped so a stall cannot cause a burst)
      expect(Math.abs(r.sub - 360 * r.credited)).toBeLessThanOrEqual(2);
      // and in wall-clock terms it is 360 per second, whatever the frame rate
      if (r.slow === 0) { expect(r.sub / r.seconds).toBeGreaterThan(360 * 0.98); expect(r.sub / r.seconds).toBeLessThan(360 * 1.02); }
      expect(r.slow).toBeLessThan(r.frames / 3);                  // (a busy test machine may stall a few timer frames)
      const fps = r.frames / r.seconds;
      if (hz === 30) expect(fps).toBeLessThan(34);
      if (hz === 144) expect(fps).toBeGreaterThan(80);
    });
  }

  test('P6 V7 close approach: < 0.05 AU turns the asteroid red for good and is counted; minimum distance is tracked', async ({ page }) => {
    await openDemo(page);
    await launchNearEarth(page, [0, 0.045, 0], [0, 20000, 0]);    // starts inside the zone, leaving at 20 km/s
    let b = (await bodies(page))[0];
    expect(b.close).toBe(false);
    expect(b.trailOpacity).toBeCloseTo(0.5, 5);
    await sim(page, () => window.__sim.step(2));
    b = (await bodies(page))[0];
    expect(b.close).toBe(true);
    expect(b.color[0]).toBeCloseTo(1, 5); expect(b.color[1]).toBeCloseTo(0x44 / 255, 2); expect(b.color[2]).toBeCloseTo(0x44 / 255, 2);
    expect(b.trailOpacity).toBeCloseTo(0.7, 5);
    let c = await counts(page);
    expect(c.close).toBe(1);
    const min = b.minDist;
    expect(min / AU).toBeGreaterThan(0.04); expect(min / AU).toBeLessThan(0.05);
    await sim(page, () => window.__sim.step(150));                // now ~0.2 AU away
    b = (await bodies(page))[0];
    const far = await sim(page, () => { const e = window.__sim.earth, a = window.__sim.asteroids[0]; return Math.hypot(a.x - e.x, a.y - e.y, a.z - e.z); });
    expect(far / AU).toBeGreaterThan(0.1);
    expect(b.close).toBe(true);                                   // stays red
    expect(b.minDist).toBe(min);                                  // minimum kept for its whole life
    c = await counts(page);
    expect(c.close).toBe(1);
    expect(await sim(page, () => window.__sim.closest)).toBe(min);
    // a body that never comes near stays un-flagged
    await sim(page, () => { window.__sim.launch(0, 2.5 * 1.496e11, 0, 10000, 0, 0); window.__sim.step(5); });
    const other = (await bodies(page))[1];
    expect(other.close).toBe(false);
    expect((await counts(page)).close).toBe(1);
  });

  test('P7 V8 Earth impact: inside 0.04 AU the asteroid dies, Impacts +1, its trail turns red and is eaten from the tail', async ({ page }) => {
    await openDemo(page);
    await launchNearEarth(page, [0, 0.3, 0], [0, -30000, 0]);     // falls onto Earth from above
    const n = await stepUntil(page, 's.counts.impacts > 0', 400);
    expect(n).toBeGreaterThan(50);
    const s = await sim(page, () => ({ c: window.__sim.counts, a: window.__sim.asteroids, e: window.__sim.earth }));
    expect(s.c.impacts).toBe(1);
    const dead = s.a.find((b) => !b.debris);
    expect(dead.alive).toBe(false);
    expect(dead.impact).toBe(true);
    expect(Math.hypot(dead.x - s.e.x, dead.y - s.e.y, dead.z - s.e.z)).toBeLessThan(0.04 * AU);
    expect(dead.color[0]).toBeCloseTo(1, 5); expect(dead.color[1]).toBeCloseTo(0x22 / 255, 2); expect(dead.color[2]).toBe(0);   // 0xff2200
    expect(dead.trailOpacity).toBeCloseTo(0.1, 5);
    // eaten from the tail, 2 points per substep, then removed
    const len0 = dead.trailLen;
    expect(len0).toBeGreaterThan(50);
    await sim(page, () => window.__sim.step(10));
    const dead2 = (await bodies(page)).find((b) => b.id === dead.id);
    expect(dead2.trailLen).toBe(len0 - 20);
    await sim(page, () => window.__sim.step(400));
    expect((await bodies(page)).find((b) => b.id === dead.id)).toBeUndefined();
    expect((await counts(page)).impacts).toBe(1);                 // its own ejecta did not re-impact
    await expect(page.locator('#s-impacts')).toHaveText('1');
  });

  test('P8 Sun breakup: inside 0.08 AU the asteroid dies', async ({ page }) => {
    await openDemo(page);
    await sim(page, () => { const A = 1.496e11; window.__sim.launch(0.3 * A, 0.1 * A, 0, 0, 0, 0); window.__sim.launch(0, 0.14 * A, 0, 30000, 0, 0); });
    // second body: 0.14 AU out, far slower than circular speed there, so it drops inside the breakup radius first
    const n = await stepUntil(page, 's.fx.total.sun > 0', 200);
    expect(n).toBeGreaterThan(0);
    const list = await bodies(page);
    const dead = list.filter((b) => !b.alive && !b.debris);
    expect(dead).toHaveLength(1);
    expect(Math.hypot(dead[0].x, dead[0].y, dead[0].z)).toBeLessThan(0.08 * AU);
    expect(dead[0].impact).toBe(false);
    expect(dead[0].trailOpacity).toBeCloseTo(0.1, 5);
    expect((await counts(page)).impacts).toBe(0);
    // the first one (dropped at rest from 0.32 AU) also ends in the Sun
    expect(await stepUntil(page, 's.fx.total.sun >= 2 && !s.asteroids.some(b => b.alive && !b.debris)', 400)).toBeGreaterThan(0);
  });

  test('P9 escape and blow-up kills: > 8 AU, speed > 1e7 m/s, NaN; all silent (no explosion, no debris)', async ({ page }) => {
    await openDemo(page);
    await sim(page, () => {
      const A = 1.496e11, S = window.__sim;
      S.launch(7.999 * A, 0, 0, 60000, 0, 0);       // crosses 8 AU
      S.launch(0, 3 * A, 0, 0, 2e7, 0);             // too fast
      S.launch(NaN, 0, 0, 0, 0, 0);                 // not a number
      S.launch(7.9 * A, 0, 0, 0, 0, 0);             // control: inside 8 AU, stays
      S.step(3);
    });
    const list = await bodies(page);
    expect(list.filter((b) => b.alive)).toHaveLength(1);
    expect(list.find((b) => b.alive).x / AU).toBeCloseTo(7.9, 2);
    const s = await sim(page, () => ({ fx: window.__sim.fx, c: window.__sim.counts }));
    expect(s.fx.total).toEqual({ sun: 0, earth: 0, collision: 0 });
    expect(list.some((b) => b.debris)).toBe(false);
    expect(s.c.active).toBe(1);
    await sim(page, () => window.__sim.step(300));
    expect((await counts(page)).total).toBe(1);
    await expect(page.locator('#s-active')).toHaveText('1');
  });

  test('P10 collision: two asteroids closer than 0.008 AU both die, Collisions +1', async ({ page }) => {
    await openDemo(page);
    await sim(page, () => { const A = 1.496e11; window.__sim.launch(0, 2 * A, 0, 15000, 0, 0); window.__sim.launch(0, 2.0079 * A, 0, 15000, 0, 0); window.__sim.launch(0, -2 * A, 0, 15000, 0, 0); window.__sim.launch(0, -2.0085 * A, 0, 15000, 0, 0); window.__sim.step(1); });
    const list = await bodies(page);
    const main = list.filter((b) => !b.debris);
    expect(main.filter((b) => b.alive)).toHaveLength(2);          // the pair 0.0085 AU apart survives
    for (const b of main.filter((x) => x.alive)) expect(b.y).toBeLessThan(0);
    expect(main.filter((b) => b.alive && b.y > 0)).toHaveLength(0);   // the pair 0.0079 AU apart is gone (both)
    expect((await counts(page)).collisions).toBe(1);
    expect(await sim(page, () => window.__sim.fx.total.collision)).toBe(1);
    await expect(page.locator('#s-collisions')).toHaveText('1');
  });

  test('P10 never between two samples of the same Monte Carlo batch; different batches do collide', async ({ page }) => {
    await openDemo(page);
    const pair = [[0, 2 * AU, 0, 15000, 0, 0], [0, 2.004 * AU, 0, 15000, 0, 0]];
    await sim(page, (p) => { window.__sim.spawnBatch(p, 5); window.__sim.step(20); }, pair);
    expect((await counts(page)).collisions).toBe(0);
    expect((await counts(page)).active).toBe(2);
    await sim(page, (p) => { window.__sim.clear(); window.__sim.spawnBatch([p[0]], 5); window.__sim.spawnBatch([p[1]], 6); window.__sim.step(1); }, pair);
    expect((await counts(page)).collisions).toBe(1);
    // a real Monte Carlo cloud (sigma 0.02 AU, many pairs within 0.008 AU) never collides with itself
    await sim(page, () => window.__sim.clear());
    const r = await sim(page, () => {
      const S = window.__sim; S.launch(0, 2.5 * 1.496e11, 0, 14000, 0, 0);
      S.step(200);                                  // the launched one moves away from the launch point
      S.monteCarlo(200);
      const list = S.asteroids.filter((b) => b.batch > 0);
      let closePairs = 0;
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (Math.hypot(list[i].x - list[j].x, list[i].y - list[j].y, list[i].z - list[j].z) < S.constants.COLLISION_DIST) closePairs++;
      S.step(50);
      return { closePairs, c: S.counts };
    });
    expect(r.closePairs).toBeGreaterThan(5);
    expect(r.c.collisions).toBe(0);
    expect(r.c.active).toBe(201);
  });

  test('P10 debris never collides (with debris or with asteroids)', async ({ page }) => {
    await openDemo(page);
    await sim(page, () => { const A = 1.496e11; window.__sim.launch(0, 2 * A, 0, 15000, 0, 0); window.__sim.launch(0, 2.004 * A, 0, 15000, 0, 0); window.__sim.step(1); });
    let list = await bodies(page);
    const debris = list.filter((b) => b.debris);
    expect(debris.length).toBeGreaterThanOrEqual(3);
    // all fragments are born at the same point, i.e. well inside the collision distance of each other
    expect(Math.hypot(debris[0].x - debris[1].x, debris[0].y - debris[1].y, debris[0].z - debris[1].z)).toBe(0);
    // put a fresh asteroid right on top of a fragment
    await sim(page, (d) => { window.__sim.launch(d.x, d.y, d.z, d.vx, d.vy, d.vz); window.__sim.step(3); }, debris[0]);
    const c = await counts(page);
    expect(c.collisions).toBe(1);
    expect(c.active).toBe(debris.length + 1);
  });

  test('P10 collisions are skipped while 500 or more bodies are alive', async ({ page }) => {
    await openDemo(page);
    const ring = (n) => Array.from({ length: n }, (_, i) => { const a = i / n * 2 * Math.PI; return [2.6 * AU * Math.cos(a), 0.6 * AU, 2.6 * AU * Math.sin(a), -17000 * Math.sin(a), 0, 17000 * Math.cos(a)]; });
    const pair = [[0, 2 * AU, 0, 15000, 0, 0], [0, 2.004 * AU, 0, 15000, 0, 0]];
    await sim(page, ([r, p]) => { window.__sim.spawnBatch(r, 3); window.__sim.spawnBatch(p); window.__sim.step(5); }, [ring(498), pair]);   // 500 alive
    expect((await counts(page)).collisions).toBe(0);
    expect((await counts(page)).active).toBe(500);
    await sim(page, ([r, p]) => { window.__sim.clear(); window.__sim.spawnBatch(r, 3); window.__sim.spawnBatch(p); window.__sim.step(1); }, [ring(497), pair]);  // 499 alive
    expect((await counts(page)).collisions).toBe(1);
  });

  test('P11 V9 debris: 3-5 fragments per event, 0.3 x parent velocity + 3-11 km/s kick, smaller/dimmer orange-brown look', async ({ page }) => {
    await openDemo(page);
    const seen = new Set();
    for (let k = 0; k < 12; k++) {
      const r = await sim(page, () => {
        const A = 1.496e11, S = window.__sim; S.clear();
        S.launch(0, 2 * A, 0, 15000, 1000, -2000); S.launch(0, 2.004 * A, 0, 17000, 1000, -2000); S.step(1);
        return S.asteroids.filter((b) => b.debris);
      });
      seen.add(r.length);
      expect(r.length).toBeGreaterThanOrEqual(3); expect(r.length).toBeLessThanOrEqual(5);
      for (const d of r) {
        expect(d.alive).toBe(true);
        expect(d.batch).toBe(-1);
        const kick = Math.hypot(d.vx - 0.3 * 16000, d.vy - 0.3 * 1000, d.vz + 0.3 * 2000);
        expect(kick).toBeGreaterThanOrEqual(3000); expect(kick).toBeLessThanOrEqual(11000);
        expect(d.y / AU).toBeCloseTo(2.002, 3);                               // born at the midpoint
        expect(d.hue * 360).toBeGreaterThanOrEqual(15); expect(d.hue * 360).toBeLessThanOrEqual(35);   // orange-brown
        expect(d.trailOpacity).toBeCloseTo(0.3, 5);                           // dimmer than 0.5
        const mx = Math.max(...d.color), mn = Math.min(...d.color);
        expect((mx + mn) / 2).toBeCloseTo(0.45, 2);
        expect((mx - mn) / (1 - Math.abs(mx + mn - 1))).toBeCloseTo(0.5, 2);
      }
    }
    expect(seen.size).toBeGreaterThan(1);                                     // the count really varies
    // fragments are full gravitating bodies: they move on under the integrator
    const d0 = (await bodies(page)).filter((b) => b.debris)[0];
    await sim(page, () => window.__sim.step(40));
    const d1 = (await bodies(page)).find((b) => b.id === d0.id);
    const want = await sim(page, ([b, day]) => window.__sim.physics.propagate([b.x, b.y, b.z, b.vx, b.vy, b.vz], day, 40), [d0, (await sim(page, () => window.__sim.day)) - 4]);
    expect(Math.hypot(d1.x - want[0], d1.y - want[1], d1.z - want[2]) / AU).toBeLessThan(1e-6);
    expect(d1.trailLen).toBe(40);
  });

  test('P11 debris comes from Earth impacts and Sun breakups too, but never from debris, and not when 400+ bodies exist', async ({ page }) => {
    await openDemo(page);
    // Earth impact -> debris on the impact sphere, flying away; impact counted once
    await launchNearEarth(page, [0, 0.02, 0]);
    await sim(page, () => window.__sim.step(1));
    let s = await sim(page, () => ({ a: window.__sim.asteroids, e: window.__sim.earth, c: window.__sim.counts }));
    let deb = s.a.filter((b) => b.debris);
    expect(deb.length).toBeGreaterThanOrEqual(3); expect(deb.length).toBeLessThanOrEqual(5);
    for (const d of deb) {
      const rel = [d.x - s.e.x, d.y - s.e.y, d.z - s.e.z], rv = [d.vx - s.e.vx, d.vy - s.e.vy, d.vz - s.e.vz];
      expect(Math.hypot(...rel) / AU).toBeCloseTo(0.0408, 4);
      expect(rel[0] * rv[0] + rel[1] * rv[1] + rel[2] * rv[2]).toBeGreaterThan(0);       // moving away from Earth
    }
    await sim(page, () => window.__sim.step(120));
    expect((await counts(page)).impacts).toBe(1);
    // a fragment that later hits Earth is an impact but makes no further debris
    await sim(page, () => window.__sim.clear());
    await launchNearEarth(page, [0, 0.02, 0]);
    await sim(page, () => window.__sim.step(1));
    const before = (await bodies(page)).filter((b) => b.debris).length;
    // Sun breakup of a fast sun-grazer -> fragments on the far side, outside the breakup radius, moving outward
    await sim(page, () => { const S = window.__sim; S.clear(); S.launch(1.496e11, 0, 0, 0, 0, 7000); });
    expect(await stepUntil(page, 's.fx.total.sun > 0', 1500)).toBeGreaterThan(100);
    s = await sim(page, () => ({ a: window.__sim.asteroids }));
    deb = s.a.filter((b) => b.debris);
    const parent = s.a.find((b) => !b.debris);
    expect(deb.length).toBeGreaterThanOrEqual(3); expect(deb.length).toBeLessThanOrEqual(5);
    for (const d of deb) {
      expect(Math.hypot(d.x, d.y, d.z) / AU).toBeCloseTo(0.0816, 4);
      expect(d.x * d.vx + d.y * d.vy + d.z * d.vz).toBeGreaterThan(0);                  // outbound
      const kick = Math.abs(Math.hypot(d.vx, d.vy, d.vz) - Math.hypot(parent.vx, parent.vy, parent.vz));
      expect(kick).toBeLessThanOrEqual(11000);                                           // keeps the parent's speed
    }
    await sim(page, () => window.__sim.step(60));
    const later = (await bodies(page)).filter((b) => b.debris && b.alive);
    expect(later.length).toBe(deb.length);                                               // they got away
    for (const d of later) expect(Math.hypot(d.x, d.y, d.z) / AU).toBeGreaterThan(0.3);
    expect(before).toBeGreaterThanOrEqual(3);
    // debris falling into the Sun explodes but spawns nothing
    await sim(page, () => { const S = window.__sim; S.clear(); const A = 1.496e11; S.launch(0, 2 * A, 0, 0, 0, 0); S.launch(0, 2.004 * A, 0, 0, 0, 0); S.step(1); });
    const frag = (await bodies(page)).filter((b) => b.debris).length;
    const nSun = await stepUntil(page, '!s.asteroids.some(b => b.alive)', 3000);
    expect(nSun).toBeGreaterThan(0);
    const end = await sim(page, () => ({ fx: window.__sim.fx.total, c: window.__sim.counts }));
    expect(end.fx.sun).toBeGreaterThanOrEqual(1);
    expect(end.fx.sun).toBeLessThanOrEqual(frag);                                        // at most one each, no chain
    // cap: with 400 or more bodies no debris is made
    const ring = Array.from({ length: 400 }, (_, i) => { const a = i / 400 * 2 * Math.PI; return [2.6 * AU * Math.cos(a), 0.6 * AU, 2.6 * AU * Math.sin(a), -17000 * Math.sin(a), 0, 17000 * Math.cos(a)]; });
    await sim(page, (r) => { const S = window.__sim, A = 1.496e11; S.clear(); S.spawnBatch(r, 3); S.launch(0, 2 * A, 0, 15000, 0, 0); S.launch(0, 2.004 * A, 0, 15000, 0, 0); S.step(1); }, ring);
    const capped = await sim(page, () => ({ c: window.__sim.counts, deb: window.__sim.asteroids.filter((b) => b.debris).length }));
    expect(capped.c.collisions).toBe(1);
    expect(capped.deb).toBe(0);
  });

  test('P12 Monte Carlo samples: Gaussian, sigma 0.02 AU in position and 500 m/s in velocity around the last launch', async ({ page }) => {
    await openDemo(page, { seed: 12345 });
    const L = [1.5 * AU, 0.1 * AU, -0.3 * AU, 1000, 2000, 3000];
    const list = await sim(page, (l) => { const S = window.__sim; S.launch(...l); for (let i = 0; i < 10; i++) S.monteCarlo(200); return S.asteroids.filter((b) => b.batch > 0).map((b) => [b.x, b.y, b.z, b.vx, b.vy, b.vz]); }, L);
    expect(list).toHaveLength(2000);
    const sig = [0.02 * AU, 0.02 * AU, 0.02 * AU, 500, 500, 500];
    for (let k = 0; k < 6; k++) {
      const z = list.map((s) => (s[k] - L[k]) / sig[k]);
      const mean = z.reduce((a, b) => a + b, 0) / z.length;
      const sd = Math.sqrt(z.reduce((a, b) => a + (b - mean) ** 2, 0) / (z.length - 1));
      const kurt = z.reduce((a, b) => a + ((b - mean) / sd) ** 4, 0) / z.length;
      expect(Math.abs(mean)).toBeLessThan(0.08);        // 3.5 standard errors
      expect(sd).toBeGreaterThan(0.94); expect(sd).toBeLessThan(1.06);
      expect(kurt).toBeGreaterThan(2.6); expect(kurt).toBeLessThan(3.5);     // Gaussian tails, not uniform (1.8)
      expect(z.filter((v) => Math.abs(v) < 1).length / z.length).toBeGreaterThan(0.65);
      expect(z.filter((v) => Math.abs(v) < 1).length / z.length).toBeLessThan(0.72);
    }
    // axes are independent
    const zx = list.map((s) => (s[0] - L[0]) / sig[0]), zv = list.map((s) => (s[3] - L[3]) / sig[3]);
    expect(Math.abs(zx.reduce((a, b, i) => a + b * zv[i], 0) / zx.length)).toBeLessThan(0.08);
  });

  test('P13 a click without a drag (under 5 px) launches an asteroid at rest', async ({ page }) => {
    await openDemo(page);
    const box = await canvasBox(page);
    await page.mouse.click(box.x + 600, box.y + 150);
    await drag(page, [200, 400], [203, 404]);                     // 5 px: still a click
    await drag(page, [300, 450], [304, 454]);                     // 5.66 px: a drag
    const list = await bodies(page);
    expect(list).toHaveLength(3);
    expect([list[0].vx, list[0].vy, list[0].vz]).toEqual([0, 0, 0]);
    expect([list[1].vx, list[1].vy, list[1].vz]).toEqual([0, 0, 0]);
    expect(Math.hypot(list[2].vx, list[2].vy, list[2].vz)).toBeCloseTo(80 * Math.hypot(4, 4), 6);
    await expect(page.locator('#btn-mc')).toBeEnabled();
    const p = await sim(page, (b) => window.__sim.project(b.x, b.y, b.z), list[0]);
    expect(Math.hypot(p.x - 600, p.y - 150)).toBeLessThan(0.75);
  });
});

// ===========================================================================
test.describe('C: controls', () => {
  test('C2 right-drag rotates the camera 0.3 deg per px, latitude clamped to +-85; context menu suppressed', async ({ page }) => {
    await openDemo(page);
    await drag(page, [400, 300], [500, 350], { button: 'right' });
    let cam = await sim(page, () => window.__sim.camera);
    expect(cam.lon).toBeCloseTo(45 - 30, 6);
    expect(cam.lat).toBeCloseTo(30 + 15, 6);
    expect(cam.dist).toBe(4);
    expect((await counts(page)).total).toBe(0);                   // rotating never launches
    await drag(page, [400, 100], [400, 550], { button: 'right' });
    expect((await sim(page, () => window.__sim.camera)).lat).toBe(85);
    await drag(page, [400, 590], [400, 5], { button: 'right' });
    await drag(page, [400, 590], [400, 5], { button: 'right' });
    expect((await sim(page, () => window.__sim.camera)).lat).toBe(-85);
    const prevented = await page.evaluate(() => { const c = document.querySelector('#canvas-container canvas'); const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); c.dispatchEvent(e); return e.defaultPrevented; });
    expect(prevented).toBe(true);
    expect(await sim(page, () => window.__sim.interaction.mode)).toBe(null);
  });

  test('C3 wheel zooms, distance clamped to 1.5 - 15', async ({ page }) => {
    await openDemo(page);
    const box = await canvasBox(page);
    await page.mouse.move(box.x + 400, box.y + 300);
    await page.mouse.wheel(0, 100);
    await expect.poll(() => sim(page, () => window.__sim.camera.dist)).toBeCloseTo(4.5, 6);
    await page.mouse.wheel(0, -300);
    await expect.poll(() => sim(page, () => window.__sim.camera.dist)).toBeCloseTo(3.0, 6);
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -1000);
    await expect.poll(() => sim(page, () => window.__sim.camera.dist)).toBe(1.5);
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 1000);
    await expect.poll(() => sim(page, () => window.__sim.camera.dist)).toBe(15);
    const cam = await sim(page, () => window.__sim.camera);
    expect(cam.lon).toBe(45); expect(cam.lat).toBe(30);
  });

  test('C3 Q wheel over the canvas does not scroll the page; wheel elsewhere scrolls normally', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 500 });
    await openDemo(page);
    const box = await canvasBox(page);
    await page.mouse.move(box.x + 400, box.y + 200);
    await page.mouse.wheel(0, 200);
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await page.mouse.move(40, 20);                                // over the title, outside the canvas
    await page.mouse.wheel(0, 200);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(50);
    const r = await page.evaluate(() => {
      const mk = () => new WheelEvent('wheel', { deltaY: 50, bubbles: true, cancelable: true });
      const a = mk(), b = mk();
      document.querySelector('#canvas-container canvas').dispatchEvent(a);
      document.querySelector('.stats').dispatchEvent(b);
      return [a.defaultPrevented, b.defaultPrevented];
    });
    expect(r).toEqual([true, false]);
  });

  test('C4 touch: one finger launches; two fingers rotate and pinch-zoom; a second finger cancels the launch', async ({ page }) => {
    await openDemo(page);
    // one finger: launch
    await touch(page, 'pointerdown', 11, 300, 300);
    await touch(page, 'pointermove', 11, 360, 220);
    expect(await sim(page, () => window.__sim.interaction.mode)).toBe('launch');
    await touch(page, 'pointerup', 11, 400, 200);
    let list = await bodies(page);
    expect(list).toHaveLength(1);
    expect(Math.hypot(list[0].vx, list[0].vy, list[0].vz)).toBeCloseTo(80 * Math.hypot(100, 100), 4);
    // two fingers: rotate (centroid moves 60 px right, 30 px down), no launch
    await touch(page, 'pointerdown', 11, 300, 300);
    await touch(page, 'pointerdown', 12, 400, 300);
    expect(await sim(page, () => window.__sim.interaction)).toMatchObject({ mode: 'gesture', aidVisible: false });
    await touch(page, 'pointermove', 11, 360, 330);
    await touch(page, 'pointermove', 12, 460, 330);
    let cam = await sim(page, () => window.__sim.camera);
    expect(cam.lon).toBeCloseTo(45 - 18, 5); expect(cam.lat).toBeCloseTo(30 + 9, 5); expect(cam.dist).toBeCloseTo(4, 6);
    // pinch out to twice the spread: zoom in x2
    await touch(page, 'pointermove', 11, 310, 330);
    await touch(page, 'pointermove', 12, 510, 330);
    cam = await sim(page, () => window.__sim.camera);
    expect(cam.dist).toBeCloseTo(2, 5);
    // lifting one finger must not turn the other into a launch
    await touch(page, 'pointerup', 12, 510, 330);
    await touch(page, 'pointermove', 11, 100, 100);
    await touch(page, 'pointerup', 11, 100, 100);
    expect((await bodies(page))).toHaveLength(1);
    expect(await sim(page, () => window.__sim.interaction)).toMatchObject({ mode: null, pointers: 0 });
    // pinch clamps
    await touch(page, 'pointerdown', 11, 100, 300); await touch(page, 'pointerdown', 12, 700, 300);
    await touch(page, 'pointermove', 12, 105, 300);
    expect((await sim(page, () => window.__sim.camera)).dist).toBe(15);
    await touch(page, 'pointerup', 11, 100, 300); await touch(page, 'pointerup', 12, 105, 300);
    // touch-action is none on the canvas so the browser does not pan/zoom the page under the gesture
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('#canvas-container canvas')).touchAction)).toBe('none');
  });

  test('C4 real touch input (CDP touch events): one-finger launch and two-finger rotate', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'raw multi-touch injection needs the Chromium DevTools protocol');
    await openDemo(page);
    const box = await canvasBox(page);
    const cdp = await page.context().newCDPSession(page);
    const pt = (x, y, id) => ({ x: box.x + x, y: box.y + y, id, radiusX: 4, radiusY: 4, force: 1 });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt(300, 300, 0)] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [pt(350, 260, 0)] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [pt(400, 220, 0)] });
    expect(await sim(page, () => window.__sim.interaction.mode)).toBe('launch');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    let list = await bodies(page);
    expect(list).toHaveLength(1);
    expect(Math.hypot(list[0].vx, list[0].vy, list[0].vz)).toBeCloseTo(80 * Math.hypot(100, 80), 0);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt(300, 300, 0)] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt(300, 300, 0), pt(400, 300, 1)] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [pt(350, 320, 0), pt(450, 320, 1)] });
    const cam = await sim(page, () => window.__sim.camera);
    expect(cam.lon).toBeCloseTo(45 - 15, 3); expect(cam.lat).toBeCloseTo(30 + 6, 3);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    expect((await bodies(page))).toHaveLength(1);
    expect(await sim(page, () => window.__sim.interaction)).toMatchObject({ mode: null, pointers: 0 });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  test('C6 Samples slider: 10-200, step 10, default 50, live number; Monte Carlo uses it', async ({ page }) => {
    await openDemo(page);
    const slider = page.locator('#mc-slider');
    expect(await slider.evaluate((e) => [e.min, e.max, e.step, e.value])).toEqual(['10', '200', '10', '50']);
    await expect(page.locator('#mc-val')).toHaveText('50');
    await expect(page.locator('label[for="mc-slider"]')).toHaveText('Samples:');
    await slider.fill('200');
    await expect(page.locator('#mc-val')).toHaveText('200');
    await sim(page, () => window.__sim.launch(0, 2.5 * 1.496e11, 0, 14000, 0, 0));
    await page.locator('#btn-mc').click();
    expect((await counts(page)).active).toBe(201);
    await slider.fill('10');
    await expect(page.locator('#mc-val')).toHaveText('10');
    await page.locator('#btn-mc').click();
    expect((await counts(page)).active).toBe(211);
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#mc-val')).toHaveText('20');
    await page.keyboard.press('End');
    await expect(page.locator('#mc-val')).toHaveText('200');
    await page.keyboard.press('Home');
    await expect(page.locator('#mc-val')).toHaveText('10');
  });

  test('C7 Clear removes all asteroids and effects, resets Impacts/Collisions, forgets the last launch, disables Monte Carlo', async ({ page }) => {
    await openDemo(page);
    await launchNearEarth(page, [0, 0.02, 0]);
    await sim(page, () => { const A = 1.496e11, S = window.__sim; S.step(1); S.launch(0, 2 * A, 0, 15000, 0, 0); S.launch(0, 2.004 * A, 0, 15000, 0, 0); S.step(1); S.monteCarlo(50); S.step(3); });
    let s = await sim(page, () => ({ c: window.__sim.counts, fx: window.__sim.fx, day: window.__sim.day }));
    expect(s.c.impacts).toBe(1); expect(s.c.collisions).toBe(1); expect(s.c.total).toBeGreaterThan(50); expect(s.fx.active).toBe(2); expect(s.fx.flash).toBeGreaterThan(0);
    await page.locator('#btn-clear').click();
    s = await sim(page, () => ({ c: window.__sim.counts, fx: window.__sim.fx, day: window.__sim.day, last: window.__sim.lastLaunch, list: window.__sim.asteroids, mc: window.__sim.monteCarloStats, closest: window.__sim.closest }));
    expect(s.c).toMatchObject({ active: 0, total: 0, close: 0, impacts: 0, collisions: 0 });
    expect(s.list).toEqual([]);
    expect(s.fx).toMatchObject({ active: 0, flash: 0, shakeT: 0, shakeX: 0, shakeY: 0, effects: [] });
    expect(s.last).toBe(null); expect(s.mc).toBe(null); expect(s.closest).toBe(null);
    await expect(page.locator('#btn-mc')).toBeDisabled();
    for (const [id, v] of [['s-active', '0'], ['s-close', '0'], ['s-closest', '-'], ['s-impacts', '0'], ['s-collisions', '0']]) await expect(page.locator('#' + id)).toHaveText(v);
    await expect(page.locator('#s-impacts')).not.toHaveClass(/stat-danger/);
    await expect(page.locator('#mc-line')).toHaveText('');
    await expect(page.locator('#hint')).not.toHaveClass(/off/);
    expect(await sim(page, () => window.__sim.monteCarlo(50))).toBe(0);       // nothing to sample from
    expect(s.day).toBeGreaterThan(0);                                           // the clock keeps running, as in the old 3D page
    // and the simulation still works afterwards
    await sim(page, () => { window.__sim.launch(0, 2 * 1.496e11, 0, 15000, 0, 0); window.__sim.step(10); });
    expect((await counts(page)).active).toBe(1);
  });

  test('C8 resize: canvas height = min(width, 600), aspect and buffer follow the container', async ({ page }) => {
    await openDemo(page);
    let s = await sim(page, () => window.__sim.size);
    expect(s).toMatchObject({ width: 800, height: 600, bufferWidth: 800, bufferHeight: 600 });
    for (const vw of [700, 520, 380, 1400]) {
      await page.setViewportSize({ width: vw, height: 900 });
      const w = Math.min(800, (await page.evaluate(() => document.documentElement.clientWidth)) - (vw <= 640 ? 24 : 40)), h = Math.min(w, 600);
      await expect.poll(() => sim(page, () => window.__sim.size.width)).toBe(w);
      s = await sim(page, () => window.__sim.size);
      expect(s.height).toBe(h);
      expect(s.bufferWidth).toBe(w * s.pixelRatio); expect(s.bufferHeight).toBe(h * s.pixelRatio);
      const box = await canvasBox(page);
      expect(Math.round(box.width)).toBe(w); expect(Math.round(box.height)).toBe(h);
      // projection uses the new aspect: the Sun stays in the middle
      const p = await sim(page, () => window.__sim.project(0, 0, 0));
      expect(p.x).toBeCloseTo(w / 2, 3); expect(p.y).toBeCloseTo(h / 2, 3);
    }
    // pointer mapping is still right after a resize
    await page.setViewportSize({ width: 520, height: 900 });
    await expect.poll(() => sim(page, () => window.__sim.size.width)).toBeLessThan(500);
    await drag(page, [100, 120], [180, 120]);
    const b = (await bodies(page))[0];
    const p = await sim(page, (o) => window.__sim.project(o.x, o.y, o.z), b);
    expect(Math.hypot(p.x - 100, p.y - 120)).toBeLessThan(0.75);
  });
});

// ===========================================================================
test.describe('V: visuals', () => {
  test('V1 dark space background #060610 with 600 stars', async ({ page }) => {
    await openDemo(page);
    const samples = [];
    for (const [x, y] of [[20, 580], [780, 20], [400, 590], [15, 300], [785, 590], [60, 60], [740, 540]]) samples.push(await readPixel(page, x, y));
    const dark = samples.filter((p) => Math.abs(p[0] - 6) <= 5 && Math.abs(p[1] - 6) <= 5 && Math.abs(p[2] - 16) <= 6);
    expect(dark.length).toBeGreaterThanOrEqual(5);
    const info = await sim(page, () => { window.__sim.render(); return { r: window.__sim.renderInfo, n: window.__sim.constants.STARS }; });
    expect(info.n).toBe(600);
    expect(info.r.points).toBe(600);                              // only the stars are points in an empty scene
    expect(await page.evaluate(() => getComputedStyle(document.getElementById('canvas-container')).backgroundColor)).toBe('rgb(6, 6, 16)');
    // some stars are actually visible
    const bright = await page.evaluate(() => {
      window.__sim.render();
      const gl = document.querySelector('#canvas-container canvas'), c = document.createElement('canvas'); c.width = gl.width; c.height = gl.height;
      const ctx = c.getContext('2d'); ctx.drawImage(gl, 0, 0);
      const d = ctx.getImageData(0, 0, c.width, 120).data; let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 110) n++;
      return n;
    });
    expect(bright).toBeGreaterThan(8);
  });

  test('V2 Sun: bright core with a soft glow that fades outward', async ({ page }) => {
    await openDemo(page);
    const core = await readPixel(page, 400, 300);
    expect(core[0]).toBeGreaterThan(240); expect(core[1]).toBeGreaterThan(215);
    const g1 = await readPixel(page, 400 + 20, 300), g2 = await readPixel(page, 400 + 34, 300), g3 = await readPixel(page, 400 + 60, 300), far = await readPixel(page, 400 + 130, 300 - 60);
    expect(g1[0]).toBeGreaterThan(g2[0]); expect(g2[0]).toBeGreaterThan(g3[0]); expect(g3[0]).toBeGreaterThan(far[0]);
    expect(g1[0]).toBeGreaterThan(g1[2] + 40);                    // warm
    expect(g2[0]).toBeGreaterThan(25);
  });

  test('V3 orbit rings at 1, 2, 3 AU (1 AU tinted blue) with "1 AU / 2 AU / 3 AU" labels', async ({ page }) => {
    await openDemo(page);
    // zoom out so that all three rings and labels are in view
    const box = await canvasBox(page);
    await page.mouse.move(box.x + 400, box.y + 300);
    await page.mouse.wheel(0, 1200);
    await expect.poll(() => sim(page, () => window.__sim.camera.dist)).toBeCloseTo(10, 5);
    await sim(page, () => window.__sim.render());
    for (const r of [1, 2, 3]) {
      const el = page.locator('#lbl-r' + r);
      await expect(el).toHaveText(r + ' AU');
      const lb = await el.boundingBox();
      // the label sits just right of the ring's right-most point on screen
      const b = cameraBasis(45, 30, 10), n = Math.hypot(b.right[0], b.right[2]);
      const p = await sim(page, (q) => window.__sim.project(q[0], 0, q[1]), [b.right[0] / n * r * AU, b.right[2] / n * r * AU]);
      expect(lb.x - box.x).toBeGreaterThan(p.x); expect(lb.x - box.x).toBeLessThan(p.x + 12);
      expect(Math.abs(lb.y + lb.height / 2 - box.y - p.y)).toBeLessThan(16);
      // the ring itself is drawn through that point
      const px = await readMax(page, p.x - 1, p.y, 2);
      const bg = await readPixel(page, p.x + 1 + (r === 3 ? 30 : 14), p.y + 20);
      expect(px[0] + px[1] + px[2]).toBeGreaterThan(bg[0] + bg[1] + bg[2] + 4);
      if (r === 1) expect(px[2]).toBeGreaterThan(px[0] + 10);     // Earth-blue tint
    }
    // labels do not overlap each other
    const bs = [];
    for (const r of [1, 2, 3]) bs.push(await page.locator('#lbl-r' + r).boundingBox());
    expect(bs[0].x + bs[0].width).toBeLessThan(bs[1].x); expect(bs[1].x + bs[1].width).toBeLessThan(bs[2].x);
  });

  test('V4 Earth: blue lit sphere with a faint red close-approach zone and an "Earth" label that follows it', async ({ page }) => {
    await openDemo(page);
    for (const steps of [0, 400, 900]) {
      await sim(page, (n) => window.__sim.step(n), steps);
      const p = await sim(page, () => { const e = window.__sim.earth; return window.__sim.project(e.x, e.y, e.z); });
      const px = await readPixel(page, p.x, p.y);
      expect(px[2]).toBeGreaterThan(60); expect(px[2]).toBeGreaterThan(px[0] + 20);      // blue
      const lb = await page.locator('#lbl-earth').boundingBox(), box = await canvasBox(page);
      await expect(page.locator('#lbl-earth')).toHaveText('Earth');
      expect(lb.x - box.x).toBeGreaterThan(p.x + 6); expect(lb.x - box.x).toBeLessThan(p.x + 20);
      expect(Math.abs(lb.y + lb.height / 2 - box.y - p.y)).toBeLessThan(18);
    }
    // lit: the side facing the Sun is brighter than the far side
    await sim(page, () => window.__sim.clear());
    const q = await sim(page, () => { const e = window.__sim.earth, S = window.__sim; const c = S.project(e.x, e.y, e.z), s = S.project(e.x * 0.972, 0, e.z * 0.972), f = S.project(e.x * 1.028, 0, e.z * 1.028); return { c, s, f }; });
    const sunSide = await readPixel(page, q.s.x, q.s.y), farSide = await readPixel(page, q.f.x, q.f.y);
    expect(sunSide[0] + sunSide[1] + sunSide[2]).toBeGreaterThan(farSide[0] + farSide[1] + farSide[2] + 60);
    expect(farSide[2]).toBeGreaterThan(farSide[0]);
    const fx = await sim(page, () => window.__sim.fx);
    expect(fx.zoneOpacity).toBeCloseTo(0.05, 6);                  // faint when nothing is happening
    expect(fx.earthColor).toBe(0x4488ff);
  });

  test('V5 Earth trail: the last 2000 points of its orbit, fading', async ({ page }) => {
    await openDemo(page);
    expect((await sim(page, () => window.__sim.earth)).trailPoints).toBe(0);
    await sim(page, () => window.__sim.step(150));
    expect((await sim(page, () => window.__sim.earth)).trailPoints).toBe(150);
    await sim(page, () => window.__sim.step(2350));
    expect((await sim(page, () => window.__sim.earth)).trailPoints).toBe(2000);
    // the arc behind Earth is brighter than the bare ring ahead of it, and it ends 200 days back
    const pts = await sim(page, () => {
      const S = window.__sim, A = S.constants.AU, d = S.day, at = (day) => { const a = day / 365.25 * 2 * Math.PI; return S.project(A * Math.cos(a), 0, A * Math.sin(a)); };
      return { behind: at(d - 25), ahead: at(d + 25), ahead2: at(d + 60), ahead3: at(d + 100), old: at(d - 150), gone: at(d - 215) };
    });
    const sum = (p) => p[0] + p[1] + p[2];
    const at = async (q) => sum(await readMax(page, q.x, q.y, 2));
    const ring = Math.max(await at(pts.ahead), await at(pts.ahead2), await at(pts.ahead3));     // the bare 1 AU ring
    const behind = await at(pts.behind), old = await at(pts.old), gone = await at(pts.gone);
    expect(behind).toBeGreaterThan(ring + 20);
    expect(old).toBeGreaterThan(ring + 6);                        // still there 150 days back, fainter
    expect(behind).toBeGreaterThan(old + 8);                      // fades with age
    expect(gone).toBeLessThanOrEqual(ring + 4);                   // older than 2000 points: nothing but the ring
  });

  test('V6 each asteroid has a head and a fading 400-point trail in a random warm hue', async ({ page }) => {
    await openDemo(page);
    await sim(page, () => { const A = 1.496e11, S = window.__sim; for (let i = 0; i < 40; i++) S.launch(0, (1.2 + i * 0.02) * A, 0, 20000, 0, 0); });
    const list = await bodies(page);
    for (const b of list) {
      expect(b.hue).toBeGreaterThanOrEqual(0.05); expect(b.hue).toBeLessThanOrEqual(0.2);
      const mx = Math.max(...b.color), mn = Math.min(...b.color);
      expect((mx + mn) / 2).toBeCloseTo(0.5, 2); expect((mx - mn) / (1 - Math.abs(mx + mn - 1))).toBeCloseTo(0.6, 2);
      expect(b.color[0]).toBeGreaterThan(b.color[2]);            // warm: red above blue
      expect(b.trailOpacity).toBeCloseTo(0.5, 5);
      expect(b.trailLen).toBe(0);
    }
    expect(new Set(list.map((b) => b.hue.toFixed(4))).size).toBeGreaterThan(30);         // random per asteroid
    await sim(page, () => { window.__sim.clear(); window.__sim.launch(0, 1.3 * 1.496e11, 0, 26000, 0, 0); window.__sim.step(150); });
    expect((await bodies(page))[0].trailLen).toBe(150);
    // head: a bright warm dot at the body's position
    const b = (await bodies(page))[0];
    const hp = await sim(page, (o) => window.__sim.project(o.x, o.y, o.z), b);
    const head = await readMax(page, hp.x, hp.y, 1);
    expect(head[0]).toBeGreaterThan(150); expect(head[0]).toBeGreaterThan(head[2] + 50);
    // trail: drawn along the path it flew, brighter near the head than near the tail, nothing beyond the tail
    const trail = await sim(page, (o) => { const S = window.__sim, P = S.physics; const at = (n) => { const s = P.propagate([0, 1.3 * 1.496e11, 0, 26000, 0, 0], 0, n); return S.project(s[0], s[1], s[2]); }; return { young: at(125), old: at(12) }; }, b);
    const sum = (p) => p[0] + p[1] + p[2], bg = sum(await readPixel(page, hp.x + 40, hp.y - 60));
    const young = sum(await readMax(page, trail.young.x, trail.young.y, 1)), old = sum(await readMax(page, trail.old.x, trail.old.y, 1));
    expect(young).toBeGreaterThan(bg + 60);
    expect(old).toBeGreaterThan(bg + 15);
    expect(young).toBeGreaterThan(old + 20);                      // fading toward the tail
    await sim(page, () => window.__sim.step(600));
    expect((await bodies(page))[0].trailLen).toBe(400);           // capped at 400 points
    const start = await sim(page, () => window.__sim.project(0, 1.3 * 1.496e11, 0));
    const gone = sum(await readMax(page, start.x, start.y, 1));
    expect(gone).toBeLessThan(bg + 25);                           // the start of the path has left the 400-point trail
  });

  test('V7 close-approach asteroids are drawn red (head, trail) with a soft red halo', async ({ page }) => {
    await openDemo(page);
    // zoom in and compare a close body's surroundings with a normal one
    await launchNearEarth(page, [0, 0.047, 0], [0, 4000, 0]);
    await sim(page, () => { window.__sim.launch(0, 0.6 * 1.496e11, 0, 5000, 0, 0); window.__sim.step(40); });
    const list = await bodies(page);
    expect(list[0].close).toBe(true); expect(list[1].close).toBe(false);
    const pc = await sim(page, (o) => window.__sim.project(o.x, o.y, o.z), list[0]), pn = await sim(page, (o) => window.__sim.project(o.x, o.y, o.z), list[1]);
    const headC = await readMax(page, pc.x, pc.y, 1), headN = await readMax(page, pn.x, pn.y, 1);
    expect(headC[0]).toBeGreaterThan(220); expect(headC[1]).toBeLessThan(110); expect(headC[2]).toBeLessThan(110);   // 0xff4444
    expect(headN[1]).toBeGreaterThan(90);                                                                        // warm, not red
    // halo: 9 px out from the head centre (outside the 5 px head) there is a red glow on the close one
    const sum = (p) => p[0] + p[1] + p[2];
    const haloC = await readPixel(page, pc.x + 9, pc.y - 2), haloN = await readPixel(page, pn.x + 9, pn.y - 2), bg = await readPixel(page, pn.x + 60, pn.y - 40);
    expect(haloC[0]).toBeGreaterThan(bg[0] + 25);
    expect(haloC[0]).toBeGreaterThan(haloC[2] + 20);
    expect(sum(haloC) - sum(bg)).toBeGreaterThan(2 * (sum(haloN) - sum(bg)));
  });

  test('V8 dead asteroids: head hidden at once, trail dims to 0.1 and shrinks from the tail until the body is removed', async ({ page }) => {
    await openDemo(page);
    await sim(page, () => { window.__sim.launch(7.2 * 1.496e11, 0, 0, 40000, 0, 0); });
    const n = await stepUntil(page, 's.asteroids.length && !s.asteroids[0].alive', 600);
    expect(n).toBeGreaterThan(200);
    const b = (await bodies(page))[0];
    expect(b.alive).toBe(false); expect(b.impact).toBe(false);
    expect(b.trailOpacity).toBeCloseTo(0.1, 5);
    expect(b.color[1]).toBeGreaterThan(0.3);                      // keeps its own colour (only impacts go red)
    expect(b.trailLen).toBeGreaterThan(200);
    expect((await counts(page)).active).toBe(0);
    await expect(page.locator('#s-active')).toHaveText('0');
    const info = await sim(page, () => { window.__sim.render(); return window.__sim.renderInfo; });
    expect(info.points).toBe(600);                                // no head drawn any more (stars only)
    const lens = await sim(page, () => { const out = []; for (let i = 0; i < 4; i++) { window.__sim.step(1); out.push(window.__sim.asteroids[0].trailLen); } return out; });
    expect(lens).toEqual([b.trailLen - 2, b.trailLen - 4, b.trailLen - 6, b.trailLen - 8]);
    const left = await stepUntil(page, 's.counts.total === 0', 300);
    expect(left).toBe(Math.ceil((b.trailLen - 8) / 2));
  });

  test('V10 launch aid: marker, line, arrow head, live km/s readout and predicted path while dragging', async ({ page }) => {
    await openDemo(page);
    const box = await drag(page, [300, 300], [303, 303], { hold: true });
    let it = await sim(page, () => window.__sim.interaction);
    expect(it).toMatchObject({ mode: 'launch', aidVisible: true, arrowHead: false });
    await expect(page.locator('#lbl-speed')).toHaveText('0.0 km/s');          // under 5 px = launch at rest
    await page.mouse.move(box.x + 420, box.y + 250, { steps: 4 });
    it = await sim(page, () => window.__sim.interaction);
    expect(it).toMatchObject({ mode: 'launch', aidVisible: true, arrowHead: true });
    await expect(page.locator('#lbl-speed')).toHaveText((Math.hypot(120, 50) * 0.08).toFixed(1) + ' km/s');     // 10.4 km/s
    const lb = await page.locator('#lbl-speed').boundingBox();
    expect(lb.x - box.x).toBeGreaterThan(420); expect(lb.x - box.x).toBeLessThan(450);                         // next to the cursor
    expect(lb.y - box.y).toBeLessThan(250);
    // marker at the start, white line to the cursor
    const mid = await readMax(page, 360, 275, 1), marker = await readMax(page, 300, 300, 1), tip = await readMax(page, 414, 252.5, 2);
    for (const p of [mid, marker, tip]) expect(p[0] + p[1] + p[2]).toBeGreaterThan(330);
    await expect.poll(() => sim(page, () => window.__sim.interaction.previewPoints)).toBeGreaterThan(20);
    await expect(page.locator('#hint')).toHaveClass(/off/);
    // moving further updates it live
    await page.mouse.move(box.x + 600, box.y + 300, { steps: 3 });
    await expect(page.locator('#lbl-speed')).toHaveText('24.0 km/s');
    await page.mouse.up();
    it = await sim(page, () => window.__sim.interaction);
    expect(it).toMatchObject({ mode: null, aidVisible: false, previewPoints: 0 });
    await expect(page.locator('#lbl-speed')).toBeHidden();
    const b = (await bodies(page))[0];
    expect(Math.hypot(b.vx, b.vy, b.vz)).toBeCloseTo(24000, 4);
  });

  test('V11 explosions: three kinds with their own colour, particle count and life; particles fly out, slow down and fade', async ({ page }) => {
    await openDemo(page);
    await launchNearEarth(page, [0, 0.02, 0]);
    await sim(page, () => { const A = 1.496e11, S = window.__sim; S.launch(0, 1.2 * A, 0, 15000, 0, 0); S.launch(0, 1.204 * A, 0, 15000, 0, 0); S.launch(0.0795 * A, 0, 0, 0, 0, 0); S.step(1); });
    let fx = await sim(page, () => window.__sim.fx);
    const by = (t) => fx.effects.find((e) => e.type === t);
    expect(fx.effects).toHaveLength(3);
    expect(by('sun')).toMatchObject({ particles: 12, maxLife: 25, life: 25 });
    expect(by('earth')).toMatchObject({ particles: 30, maxLife: 50, life: 50 });
    expect(by('collision')).toMatchObject({ particles: 20, maxLife: 35, life: 35 });
    expect(by('earth').glowRadius).toBeGreaterThan(by('sun').glowRadius * 1.8);          // bigger glow for Earth
    expect(by('sun').glowRadius).toBeCloseTo(by('collision').glowRadius, 6);
    // colours on screen: orange/yellow at the Sun, red at Earth, blue-white at the collision
    await sim(page, () => window.__sim.step(18));                 // 3 effect ticks
    fx = await sim(page, () => window.__sim.fx);
    const at = async (e) => { const p = await sim(page, (q) => window.__sim.project(q.x * 1.496e11, q.y * 1.496e11, q.z * 1.496e11), e); return p; };
    const pe = await at(by('earth')), pc = await at(by('collision'));
    const glowE = await readPixel(page, pe.x + 22, pe.y - 22), glowC = await readPixel(page, pc.x + 9, pc.y - 9);
    expect(glowE[0]).toBeGreaterThan(60); expect(glowE[0]).toBeGreaterThan(glowE[2] * 2);                     // red
    expect(glowC[2]).toBeGreaterThan(40); expect(glowC[2]).toBeGreaterThanOrEqual(glowC[0]);                  // blue-white
    // spread grows but decelerates (x0.94 per tick), and everything is gone after `life` ticks
    const spread = await sim(page, () => { const out = []; for (let i = 0; i < 20; i++) { window.__sim.step(6); const e = window.__sim.fx.effects.find((x) => x.type === 'earth'); out.push(e ? e.spread : null); } return out; });
    const d = spread.slice(1).map((v, i) => v - spread[i]);
    for (let i = 1; i < d.length; i++) { expect(d[i]).toBeGreaterThan(0); expect(d[i] / d[i - 1]).toBeCloseTo(0.94, 3); }
    fx = await sim(page, () => window.__sim.fx);
    expect(fx.effects.filter((e) => e.type !== 'sun').map((e) => e.type).sort()).toEqual(['collision', 'earth']);
    expect(by('earth').life).toBe(50 - 23);
    await sim(page, () => window.__sim.step(6 * 30));
    fx = await sim(page, () => window.__sim.fx);
    const leftover = fx.effects.filter((e) => e.type === 'earth' && e.maxLife - e.life > 40);
    expect(leftover).toEqual([]);
  });

  test('V11 Sun explosion is orange/yellow on screen', async ({ page }) => {
    await openDemo(page);
    // break up away from the glare of the Sun's own glow is impossible, so compare the same pixel before/after
    const p = await sim(page, () => window.__sim.project(0.07 * 1.496e11, 0.02 * 1.496e11, 0));
    const before = await readPixel(page, p.x + 3, p.y - 16);
    await sim(page, () => { window.__sim.launch(0.07 * 1.496e11, 0.02 * 1.496e11, 0, 0, 0, 0); window.__sim.step(1); });
    expect(await sim(page, () => window.__sim.fx.total.sun)).toBe(1);
    const after = await readPixel(page, p.x + 3, p.y - 16);
    expect(after[0] + after[1]).toBeGreaterThan(before[0] + before[1] + 30);
    expect(after[1] - before[1]).toBeGreaterThan(after[2] - before[2]);                 // adds red+green, not blue
  });

  test('V12 Earth flash: red-orange Earth + growing flash on impact (40 ticks), shorter flash (15) on first close entry, zone ring brightens', async ({ page }) => {
    await openDemo(page);
    // close entry: short flash
    await launchNearEarth(page, [0, 0.047, 0], [0, 3000, 0]);
    await sim(page, () => window.__sim.step(1));
    let fx = await sim(page, () => window.__sim.fx);
    expect(fx.flash).toBe(15);
    expect(fx.zoneOpacity).toBeCloseTo(0.05 + 0.3 * 15 / 40, 6);
    expect(fx.flashVisible).toBe(true);
    // a second body entering while the flash is still running does not restart it below its value
    await sim(page, () => window.__sim.step(6 * 15 + 5));
    fx = await sim(page, () => window.__sim.fx);
    expect(fx.flash).toBe(0); expect(fx.zoneOpacity).toBeCloseTo(0.05, 6); expect(fx.flashVisible).toBe(false); expect(fx.earthColor).toBe(0x4488ff);
    // impact: full flash, Earth turns red-orange
    await sim(page, () => window.__sim.clear());
    await launchNearEarth(page, [0, 0.02, 0]);
    await sim(page, () => window.__sim.step(1));
    fx = await sim(page, () => window.__sim.fx);
    expect(fx.flash).toBe(40);
    expect(fx.earthColor).toBe(0xff4422);
    expect(fx.zoneOpacity).toBeCloseTo(0.35, 6);
    const p = await sim(page, () => { const e = window.__sim.earth; return window.__sim.project(e.x, e.y, e.z); });
    const px = await readPixel(page, p.x, p.y);
    expect(px[0]).toBeGreaterThan(200); expect(px[0]).toBeGreaterThan(px[2] + 100);      // red, not blue
    // the flash ring grows and fades
    const seq = await sim(page, () => { const out = []; for (let i = 0; i < 8; i++) { window.__sim.step(30); const f = window.__sim.fx; out.push([f.flash, f.flashSize, f.flashOpacity, f.earthColor]); } return out; });
    expect(seq.map((s) => s[0])).toEqual([35, 30, 25, 20, 15, 10, 5, 0]);
    for (let i = 1; i < 7; i++) { expect(seq[i][1]).toBeGreaterThan(seq[i - 1][1]); expect(seq[i][2]).toBeLessThan(seq[i - 1][2]); }
    expect(seq[0][3]).toBe(0xff4422);                             // still red early on
    expect(seq[7][3]).toBe(0x4488ff);                             // back to blue
    // red for roughly half a second (the old 3D page: 500 ms)
    const redTicks = await sim(page, () => { const S = window.__sim; S.clear(); const e = S.earth; S.launch(e.x, e.y + 0.02 * 1.496e11, e.z, e.vx, e.vy, e.vz); S.step(1); let n = 0; for (let i = 0; i < 40; i++) { const c = S.fx.earthColor; if ((c >> 16) > 200 && (c & 255) < 120) n++; S.step(6); } return n; });
    expect(redTicks * 1000 / 60).toBeGreaterThan(380); expect(redTicks * 1000 / 60).toBeLessThan(600);
  });

  test('V13 screen shake on an Earth impact: 30 ticks, starts within 8 px and decays to nothing', async ({ page }) => {
    await openDemo(page);
    await launchNearEarth(page, [0, 0.02, 0]);
    const seq = await sim(page, () => { const S = window.__sim; S.step(1); const out = [[S.fx.shakeT, 0, 0]]; S.step(5); for (let i = 0; i < 34; i++) { const f = S.fx; out.push([f.shakeT, f.shakeX, f.shakeY]); S.step(6); } return out; });
    expect(seq[0][0]).toBe(30);
    const amp = seq.slice(1).map((s) => Math.max(Math.abs(s[1]), Math.abs(s[2])));
    expect(Math.max(...amp)).toBeGreaterThan(1.5);
    expect(Math.max(...amp)).toBeLessThanOrEqual(4);              // +-intensity/2, intensity starts at 8 px
    for (let i = 0; i < 30; i++) expect(amp[i]).toBeLessThanOrEqual(((30 - i) / 30) * 4 + 1e-9);
    expect(amp.slice(0, 10).reduce((a, b) => a + b)).toBeGreaterThan(amp.slice(20, 30).reduce((a, b) => a + b));   // decays
    expect(amp.slice(30)).toEqual([0, 0, 0, 0]);
    expect(seq[33][0]).toBe(0);
    // the picture really moves: the Sun's bright core shifts while shaking, and is back afterwards
    await sim(page, () => window.__sim.clear());
    await launchNearEarth(page, [0, 0.02, 0]);
    const off = await sim(page, () => { const S = window.__sim; S.step(1); S.step(6); return [S.fx.shakeX, S.fx.shakeY]; });
    expect(Math.hypot(off[0], off[1])).toBeGreaterThan(0.5);
    const shaken = await page.evaluate(() => {
      const S = window.__sim; S.render();
      const gl = document.querySelector('#canvas-container canvas'), c = document.createElement('canvas'); c.width = gl.width; c.height = gl.height;
      const ctx = c.getContext('2d'); ctx.drawImage(gl, 0, 0);
      const d = ctx.getImageData(380, 280, 40, 40).data; let sx = 0, sy = 0, n = 0;
      for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) { const i = (y * 40 + x) * 4; if (d[i] > 250 && d[i + 1] > 225 && d[i + 2] > 150) { sx += x; sy += y; n++; } }
      return [380 + sx / n, 280 + sy / n];
    });
    expect(shaken[0] - 400).toBeCloseTo(-off[0], 0); expect(shaken[1] - 300).toBeCloseTo(-off[1], 0);
    // labels are not left behind, and pointer mapping ignores the shake
    const lp = await sim(page, () => window.__sim.project(0, 0, 0));
    expect(lp.x).toBeCloseTo(400, 6); expect(lp.y).toBeCloseTo(300, 6);
  });
});

// ===========================================================================
test.describe('S: readouts', () => {
  test('S1 stat cards: Active, Close approaches, Closest (4 decimals + AU, "-" when none), Impacts (red when > 0), Collisions', async ({ page }) => {
    await openDemo(page);
    const labels = await page.locator('.stat-card .stat-label').allTextContents();
    expect(labels).toEqual(['Active', 'Close approaches', 'Closest', 'Impacts', 'Collisions']);
    for (const [id, v] of [['s-active', '0'], ['s-close', '0'], ['s-closest', '-'], ['s-impacts', '0'], ['s-collisions', '0']]) await expect(page.locator('#' + id)).toHaveText(v);
    await expect(page.locator('#s-impacts')).not.toHaveClass(/stat-danger/);
    await launchNearEarth(page, [0, 0.045, 0], [0, 20000, 0]);
    await sim(page, () => { window.__sim.launch(0, 2.5 * 1.496e11, 0, 14000, 0, 0); window.__sim.step(3); });
    const closest = await sim(page, () => window.__sim.closest);
    await expect(page.locator('#s-active')).toHaveText('2');
    await expect(page.locator('#s-close')).toHaveText('1');
    await expect(page.locator('#s-closest')).toHaveText((closest / AU).toFixed(4) + ' AU');
    expect(await page.locator('#s-closest').textContent()).toMatch(/^0\.04\d\d AU$/);
    await launchNearEarth(page, [0, 0.02, 0]);
    await sim(page, () => { const A = 1.496e11; window.__sim.launch(0, 2 * A, 0, 15000, 0, 0); window.__sim.launch(0, 2.004 * A, 0, 15000, 0, 0); window.__sim.step(1); });
    await expect(page.locator('#s-impacts')).toHaveText('1');
    await expect(page.locator('#s-impacts')).toHaveClass(/stat-danger/);
    expect(await page.locator('#s-impacts').evaluate((e) => getComputedStyle(e).color)).toBe('rgb(226, 75, 74)');
    await expect(page.locator('#s-collisions')).toHaveText('1');
    expect(await page.locator('#s-collisions').evaluate((e) => getComputedStyle(e).color)).not.toBe('rgb(226, 75, 74)');
  });

  test('S1 Q stat cards do not jump when numbers change (tabular digits, fixed card size)', async ({ page }) => {
    await openDemo(page);
    const geom = () => page.evaluate(() => [...document.querySelectorAll('.stat-card')].map((c) => { const r = c.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }));
    const g0 = await geom();
    expect(await page.locator('#s-active').evaluate((e) => getComputedStyle(e).fontVariantNumeric)).toContain('tabular-nums');
    await launchNearEarth(page, [0, 0.045, 0], [0, 20000, 0]);
    await sim(page, () => { window.__sim.launch(0, 2.5 * 1.496e11, 0, 14000, 0, 0); window.__sim.monteCarlo(200); window.__sim.step(3); });
    expect(await geom()).toEqual(g0);
    // digits all have the same advance width, so 111 and 888 take the same room
    const w = await page.evaluate(() => { const e = document.getElementById('s-active'); const m = (t) => { const s = document.createElement('span'); s.textContent = t; e.appendChild(s); const r = s.getBoundingClientRect().width; s.remove(); return r; }; return [m('111'), m('888'), m('407')]; });
    expect(w[0]).toBeCloseTo(w[1], 1); expect(w[0]).toBeCloseTo(w[2], 1);
    // the controls row and everything below the view also stay put when the Monte Carlo line appears
    const top = await page.locator('.stats').boundingBox();
    await sim(page, () => window.__sim.clear());
    await page.waitForTimeout(50);
    expect((await page.locator('.stats').boundingBox()).y).toBe(top.y);
    expect((await page.locator('.info').boundingBox()).y).toBeGreaterThan(0);
  });

  test('S2 on-canvas HUD: Day, Active, Closest, Close (green at 0, red above), Impacts and Collisions when > 0', async ({ page }) => {
    await openDemo(page);
    const hud = page.locator('#hud');
    await expect(hud).toHaveText('Day 0\nActive: 0\nClose: 0');
    expect(await hud.locator('.ok').evaluate((e) => getComputedStyle(e).color)).toMatch(/rgba\(110, 255, 130/);
    await sim(page, () => window.__sim.step(127));
    await expect(hud).toHaveText('Day 12\nActive: 0\nClose: 0');
    await launchNearEarth(page, [0, 0.045, 0], [0, 20000, 0]);
    await sim(page, () => window.__sim.step(6));
    const closest = ((await sim(page, () => window.__sim.closest)) / AU).toFixed(4);
    await expect(hud).toHaveText('Day 13\nActive: 1\nClosest: ' + closest + ' AU\nClose: 1');
    expect(await hud.locator('.bad').evaluate((e) => getComputedStyle(e).color)).toMatch(/rgba\(255, 112, 104/);
    await expect(hud.locator('.ok')).toHaveCount(0);
    await sim(page, () => { const A = 1.496e11; window.__sim.launch(0, 2 * A, 0, 15000, 0, 0); window.__sim.launch(0, 2.004 * A, 0, 15000, 0, 0); window.__sim.step(1); });
    await expect(hud).toContainText('Collisions: 1');
    await expect(hud).not.toContainText('Impacts');
    await launchNearEarth(page, [0, 0.02, 0]);
    await sim(page, () => window.__sim.step(1));
    const text = await hud.textContent();
    expect(text).toMatch(/^Day 13\nActive: \d+\nClosest: 0\.0\d+ AU\nClose: \d+\nImpacts: 1\nCollisions: 1$/);
    // it sits in the top-left corner of the view, readable (monospace, not tiny)
    const hb = await hud.boundingBox(), box = await canvasBox(page);
    expect(hb.x - box.x).toBeLessThan(20); expect(hb.y - box.y).toBeLessThan(20);
    expect(await hud.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(13);
    expect(await hud.evaluate((e) => getComputedStyle(e).pointerEvents)).toBe('none');
  });

  test('S3 empty-state hint in the middle of the view; hidden once anything exists', async ({ page }) => {
    await openDemo(page);
    const hint = page.locator('#hint');
    await expect(hint).toBeVisible();
    await expect(hint).toContainText('Click and drag to launch an asteroid');
    await expect(hint).toContainText('Then hit Monte Carlo to simulate uncertainty');
    await expect(hint).toContainText('Aim at Earth for impact!');
    await expect(hint).not.toHaveClass(/off/);
    const hb = await hint.boundingBox(), box = await canvasBox(page);
    expect(Math.abs(hb.x + hb.width / 2 - (box.x + box.width / 2))).toBeLessThan(2);     // centred
    expect(hb.y + hb.height).toBeLessThan(box.y + box.height / 2 - 20);                  // just above the Sun, not on it
    expect(hb.y).toBeGreaterThan(box.y + box.height / 2 - 140);
    await drag(page, [200, 450], [260, 430]);
    await expect(hint).toHaveClass(/off/);
    await expect.poll(() => hint.evaluate((e) => getComputedStyle(e).opacity)).toBe('0');
    // stays hidden while effects are still playing even if no body is left, then comes back
    await sim(page, () => window.__sim.clear());
    await expect(hint).not.toHaveClass(/off/);
    await launchNearEarth(page, [0, 0.02, 0]);
    await sim(page, () => { window.__sim.step(1); });
    await sim(page, () => { window.__sim.step(280); });           // bodies may remain (debris)
    await expect(hint).toHaveClass(/off/);
    await sim(page, () => window.__sim.clear());
    await expect.poll(() => hint.evaluate((e) => getComputedStyle(e).opacity)).toBe('1');
  });

  test('S4 one-line instructions under the view', async ({ page }) => {
    await openDemo(page);
    const info = page.locator('p.info');
    for (const s of ['Left-click + drag to launch asteroids', 'direction and speed from drag', 'Right-click drag to rotate', 'Scroll to zoom',
      'Monte Carlo sprays from last launch point with random perturbations', 'RK4 Newtonian gravity (Sun + Earth)', 'same physics as the CUDA project',
      'Asteroids collide with each other', 'near the Sun', 'impact Earth', 'two fingers rotate']) await expect(info).toContainText(s);
    const ib = await info.boundingBox(), sb = await page.locator('.stats').boundingBox();
    expect(ib.y).toBeGreaterThan(sb.y + sb.height);
  });

  test('S5 titles', async ({ page }) => {
    await openDemo(page);
    await expect(page.locator('h1')).toHaveText('GPU-Accelerated Asteroid Orbit Simulation — 3D Interactive Demo');
    expect(await page.title()).toBe('GPU Asteroid Monte Carlo - 3D Demo');
    await expect(page.locator('h1')).toHaveCount(1);
  });
});

// ===========================================================================
test.describe('Q: quality and robustness', () => {
  test('Q default first view equals the old page: camera lon 45, lat 30, distance 4, empty, running at 1x', async ({ page }) => {
    await openDemo(page, { paused: false, seed: null });
    const s = await sim(page, () => ({ cam: window.__sim.camera, c: window.__sim.counts, paused: window.__sim.paused, speed: window.__sim.speed, seed: window.__sim.seed, running: window.__sim.running }));
    expect(s.cam).toEqual({ lon: 45, lat: 30, dist: 4 });
    expect(s.c).toMatchObject({ active: 0, total: 0, impacts: 0, collisions: 0 });
    expect(s).toMatchObject({ paused: false, speed: 1, seed: null, running: true });
    await expect(page.locator('#btn-pause')).toHaveText('Pause');
    await expect(page.locator('#btn-speed')).toHaveText('1×');
    await expect.poll(() => sim(page, () => window.__sim.day)).toBeGreaterThan(1);
  });

  test('Q release outside the canvas still completes the launch (pointer capture); nothing gets stuck', async ({ page }) => {
    await openDemo(page);
    const box = await canvasBox(page);
    await page.mouse.move(box.x + 700, box.y + 500);
    await page.mouse.down();
    await page.mouse.move(box.x + 850, box.y + 660, { steps: 5 });      // outside: right of and below the view
    expect(await sim(page, () => window.__sim.interaction.mode)).toBe('launch');
    await expect(page.locator('#lbl-speed')).toHaveText((Math.hypot(150, 160) * 0.08).toFixed(1) + ' km/s');
    const lb = await page.locator('#lbl-speed').boundingBox();
    expect(lb.x + lb.width).toBeLessThanOrEqual(box.x + box.width); expect(lb.y + lb.height).toBeLessThanOrEqual(box.y + box.height);   // readout stays inside the view
    await page.mouse.up();
    let s = await sim(page, () => ({ it: window.__sim.interaction, a: window.__sim.asteroids }));
    expect(s.it).toMatchObject({ mode: null, pointers: 0, aidVisible: false });
    expect(s.a).toHaveLength(1);
    expect(Math.hypot(s.a[0].vx, s.a[0].vy, s.a[0].vz)).toBeCloseTo(80 * Math.hypot(150, 160), 4);
    // moving the mouse afterwards does nothing; the next drag works normally
    await page.mouse.move(box.x + 300, box.y + 300);
    expect(await sim(page, () => window.__sim.interaction.aidVisible)).toBe(false);
    await drag(page, [300, 300], [340, 300]);
    expect((await bodies(page))).toHaveLength(2);
    // the page text was not selected by the drag
    expect(await page.evaluate(() => String(window.getSelection()))).toBe('');
  });

  test('Q a launch is cancelled cleanly by pointercancel, Escape, window blur and by Clear', async ({ page }) => {
    await openDemo(page);
    await page.evaluate(() => { window.__pid = null; document.querySelector('#canvas-container canvas').addEventListener('pointerdown', (e) => { window.__pid = e.pointerId; }); });
    const start = async () => { const box = await drag(page, [300, 300], [380, 260], { hold: true }); expect(await sim(page, () => window.__sim.interaction.mode)).toBe('launch'); return box; };
    const idle = async () => { expect(await sim(page, () => window.__sim.interaction)).toMatchObject({ mode: null, aidVisible: false, previewPoints: 0 }); await expect(page.locator('#lbl-speed')).toBeHidden(); };
    // pointercancel
    await start();
    await page.evaluate(() => document.querySelector('#canvas-container canvas').dispatchEvent(new PointerEvent('pointercancel', { pointerId: window.__pid, bubbles: true })));
    await idle(); await page.mouse.up();
    // Escape
    await start();
    await page.keyboard.press('Escape');
    await idle(); await page.mouse.up();
    // window blur
    await start();
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await idle(); await page.mouse.up();
    // Clear (keyboard) while dragging
    await start();
    await sim(page, () => window.__sim.clear());
    await idle(); await page.mouse.up();
    expect((await counts(page)).total).toBe(0);
    await expect(page.locator('#btn-mc')).toBeDisabled();
    await drag(page, [300, 300], [380, 260]);                     // and it still works
    expect((await counts(page)).total).toBe(1);
  });

  test('Q keyboard: every control reachable and operable, visible focus ring', async ({ page, browserName }) => {
    await openDemo(page);
    await sim(page, () => window.__sim.launch(0, 2.5 * 1.496e11, 0, 14000, 0, 0));
    await page.locator('h1').click();
    const order = [];
    if (browserName !== 'webkit') {                               // Safari only tabs to buttons with a system setting
      for (let i = 0; i < 8; i++) { await page.keyboard.press('Tab'); order.push(await page.evaluate(() => document.activeElement.id || document.activeElement.tagName)); }
      expect(order).toEqual(['CANVAS', 'btn-mc', 'mc-slider', 'btn-clear', 'btn-aim', 'btn-pause', 'btn-speed', 'btn-view']);
    }
    for (const id of ['btn-mc', 'mc-slider', 'btn-clear', 'btn-aim', 'btn-pause', 'btn-speed', 'btn-view']) expect(await page.locator('#' + id).evaluate((e) => e.tabIndex)).toBe(0);
    expect(await page.locator('#canvas-container canvas').evaluate((e) => [e.tabIndex, e.getAttribute('role'), (e.getAttribute('aria-label') || '').length > 40])).toEqual([0, 'application', true]);
    // visible focus when reached by keyboard
    await page.locator('h1').click();
    for (const id of ['CANVAS', 'btn-mc', 'mc-slider', 'btn-clear']) {
      await page.keyboard.press('Tab');
      if (browserName === 'webkit') await page.evaluate((i) => (i === 'CANVAS' ? document.querySelector('canvas') : document.getElementById(i)).focus(), id);
      const st = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return [s.outlineStyle, parseFloat(s.outlineWidth)]; });
      if (browserName !== 'webkit') { expect(st[0]).toBe('solid'); expect(st[1]).toBeGreaterThanOrEqual(2); }
    }
    // operate with the keyboard only
    await page.locator('#btn-mc').focus(); await page.keyboard.press('Enter');
    expect((await counts(page)).active).toBe(51);
    await page.locator('#btn-clear').focus(); await page.keyboard.press('Space');
    expect((await counts(page)).active).toBe(0);
    await page.locator('#btn-aim').focus(); await page.keyboard.press('Enter');
    expect((await counts(page)).active).toBe(1);
    await page.locator('#btn-pause').focus(); await page.keyboard.press('Enter');
    expect(await sim(page, () => window.__sim.paused)).toBe(false);
    await page.keyboard.press('Space');
    expect(await sim(page, () => window.__sim.paused)).toBe(true);
    await expect(page.locator('#btn-pause')).toHaveAttribute('aria-pressed', 'true');
    // the view itself: arrows rotate, +/- zoom
    await page.locator('#canvas-container canvas').focus();
    await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('+');
    expect(await sim(page, () => window.__sim.camera)).toEqual({ lon: 50, lat: 35, dist: 3.5 });
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('-');
    expect(await sim(page, () => window.__sim.camera)).toEqual({ lon: 45, lat: 30, dist: 4 });
    for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowUp');
    expect((await sim(page, () => window.__sim.camera)).lat).toBe(85);
    for (let i = 0; i < 40; i++) await page.keyboard.press('-');
    expect((await sim(page, () => window.__sim.camera)).dist).toBe(15);
    // arrow keys on the focused view do not scroll the page
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  for (const vw of [360, 768, 1280]) {
    test('Q layout at ' + vw + ' px: no sideways scroll, everything inside the viewport, canvas min(width, 600)', async ({ page }) => {
      await page.setViewportSize({ width: vw, height: 900 });
      await openDemo(page);
      await launchNearEarth(page, [0, 0.045, 0], [0, 20000, 0]);
      await sim(page, () => { window.__sim.monteCarlo(200); window.__sim.step(3); });          // long values in every card
      const m = await page.evaluate(() => {
        const de = document.documentElement, out = { sw: de.scrollWidth, cw: de.clientWidth, bodySw: document.body.scrollWidth, over: [], clipped: [] };
        for (const e of document.querySelectorAll('h1, #canvas-container, .controls button, .controls input, .controls label, .mc-val, .stat-card, .mc-line, .info, .hud')) {
          const r = e.getBoundingClientRect();
          if (r.width && (r.right > de.clientWidth + 0.5 || r.left < -0.5)) out.over.push((e.id || e.className) + ' ' + r.left.toFixed(0) + '-' + r.right.toFixed(0));
        }
        for (const e of document.querySelectorAll('.stat-value, .stat-label, .controls button')) if (e.scrollWidth > e.clientWidth + 1) out.clipped.push((e.id || e.textContent) + ' ' + e.scrollWidth + '>' + e.clientWidth);
        return out;
      });
      expect(m.sw).toBeLessThanOrEqual(m.cw);
      expect(m.bodySw).toBeLessThanOrEqual(m.cw);
      expect(m.over).toEqual([]);
      expect(m.clipped).toEqual([]);
      const s = await sim(page, () => window.__sim.size);
      const pad = vw <= 640 ? 12 : 20, w = Math.min(800, m.cw - 2 * pad);
      expect(s.width).toBe(w); expect(s.height).toBe(Math.min(w, 600));
      const cb = await page.locator('#canvas-container').boundingBox();
      expect(Math.round(cb.width)).toBe(w); expect(Math.round(cb.height)).toBe(Math.min(w, 600));
      expect(await page.locator('#canvas-container').evaluate((e) => getComputedStyle(e).borderRadius)).toBe('12px');
      // readable text: nothing under 10 px
      const small = await page.evaluate(() => [...document.querySelectorAll('h1, button, label, .stat-label, .stat-value, .info, .hud, .lbl, .hint, .mc-line')].filter((e) => parseFloat(getComputedStyle(e).fontSize) < 10).map((e) => e.className));
      expect(small).toEqual([]);
      // HUD and hint do not collide at this size
      await sim(page, () => window.__sim.clear());
      // HUD at its tallest (impacts + collisions on record) next to the empty-state hint: no overlap
      await launchNearEarth(page, [0, 0.02, 0]);
      await sim(page, () => { const A = 1.496e11, S = window.__sim; S.launch(0, 1.2 * A, 0, 15000, 0, 0); S.launch(0, 1.204 * A, 0, 15000, 0, 0); S.step(2); });
      const hud = await page.locator('#hud').boundingBox(), hint = await page.locator('#hint').boundingBox();
      expect((await page.locator('#hud').textContent()).split('\n').length).toBe(6);
      const apart = hud.y + hud.height <= hint.y || hint.y + hint.height <= hud.y || hud.x + hud.width <= hint.x || hint.x + hint.width <= hud.x;
      expect(apart).toBe(true);
      const cbox = await canvasBox(page);
      expect(hint.y).toBeGreaterThanOrEqual(cbox.y); expect(hint.y + hint.height).toBeLessThanOrEqual(cbox.y + cbox.height);
      // touch targets are not tiny
      for (const b of await page.locator('.controls button').all()) expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(30);
    });
  }

  test.describe('high-DPI', () => {
    test.use({ deviceScaleFactor: 3 });
    test('Q devicePixelRatio is capped at 2', async ({ page }) => {
      await openDemo(page);
      expect(await page.evaluate(() => window.devicePixelRatio)).toBe(3);
      const s = await sim(page, () => window.__sim.size);
      expect(s.pixelRatio).toBe(2);
      expect(s.bufferWidth).toBe(1600); expect(s.bufferHeight).toBe(1200);
      // pointer mapping is in CSS pixels regardless
      await drag(page, [250, 200], [330, 200]);
      const b = (await bodies(page))[0];
      const p = await sim(page, (o) => window.__sim.project(o.x, o.y, o.z), b);
      expect(Math.hypot(p.x - 250, p.y - 200)).toBeLessThan(0.75);
      expect(Math.hypot(b.vx, b.vy, b.vz)).toBeCloseTo(6400, 4);
    });
  });

  test('Q works inside an iframe (portfolio embed): sizes to the frame, input works, follows frame resizes', async ({ page }) => {
    await page.goto('/asteroid_demo.html?seed=1');
    await page.evaluate(() => { document.body.innerHTML = '<div id="host" style="width:500px"><iframe id="f" src="/asteroid_demo.html?seed=3&paused=1" style="width:100%;height:860px;border:0;display:block"></iframe></div>'; });
    const frame = page.frame({ url: /seed=3/ }) || await (await page.waitForSelector('#f')).contentFrame();
    await frame.waitForFunction(() => window.__sim && window.__sim.ready === true);
    expect(await frame.evaluate(() => window.top !== window)).toBe(true);
    let s = await frame.evaluate(() => window.__sim.size);
    const fw = await frame.evaluate(() => document.documentElement.clientWidth);
    expect(fw).toBeLessThanOrEqual(500);
    expect(s.width).toBe(fw - 24); expect(s.height).toBe(fw - 24);
    expect(await frame.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    const fb = await page.locator('#f').boundingBox();
    const cb = await frame.locator('#canvas-container canvas').boundingBox();
    await page.mouse.move(cb.x + 100, cb.y + 100); await page.mouse.down(); await page.mouse.move(cb.x + 160, cb.y + 100, { steps: 4 });
    // release outside the iframe: the launch still ends cleanly (completed or cancelled, never stuck)
    await page.mouse.move(fb.x + fb.width + 80, cb.y + 100, { steps: 4 }); await page.mouse.up();
    await expect.poll(() => frame.evaluate(() => window.__sim.interaction.mode)).toBe(null);
    await page.mouse.move(cb.x + 200, cb.y + 200); await page.mouse.down(); await page.mouse.move(cb.x + 260, cb.y + 200, { steps: 4 }); await page.mouse.up();
    const n = await frame.evaluate(() => window.__sim.counts.total);
    expect(n).toBeGreaterThanOrEqual(1); expect(n).toBeLessThanOrEqual(2);
    await page.evaluate(() => { document.getElementById('host').style.width = '900px'; });
    await expect.poll(() => frame.evaluate(() => window.__sim.size.width)).toBe(800);
    expect((await frame.evaluate(() => window.__sim.size)).height).toBe(600);
    // the page never reaches for the top window
    expect(/window\.top|window\.parent|top\.location|parent\.location/.test(HTML)).toBe(false);
  });

  test('Q hidden tab pauses the loop; no catch-up burst when it comes back', async ({ page }) => {
    await openDemo(page, { paused: false });
    await page.waitForTimeout(200);
    const setHidden = (h) => page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
      document.dispatchEvent(new Event('visibilitychange'));
    }, h);
    await setHidden(true);
    const a = await sim(page, () => ({ sub: window.__sim.substeps, frames: window.__sim.frames, running: window.__sim.running }));
    expect(a.running).toBe(false);
    await page.waitForTimeout(700);
    const b = await sim(page, () => ({ sub: window.__sim.substeps, frames: window.__sim.frames }));
    expect(b).toEqual({ sub: a.sub, frames: a.frames });
    await setHidden(false);
    expect(await sim(page, () => window.__sim.running)).toBe(true);
    await page.waitForTimeout(250);
    const c = await sim(page, () => window.__sim.substeps);
    expect(c).toBeGreaterThan(a.sub);
    expect(c - a.sub).toBeLessThan(360 * 0.6);                    // about 0.25 s worth, not the 0.7 s that was skipped
  });

  test('Q WebGL context loss: message shown, state kept, picture and loop come back on restore', async ({ page, guard }) => {
    guard.allow(/CONTEXT_LOST|context lost|WebGL context was lost|Context Lost|Context Restored|loseContext|restoreContext/i);
    await openDemo(page, { paused: false });
    await sim(page, () => { window.__sim.setPaused(true); window.__sim.launch(0, 1.3 * 1.496e11, 0, 26000, 0, 0); window.__sim.step(150); });
    const before = await sim(page, () => ({ h: window.__sim.hash(), c: window.__sim.counts }));
    await page.evaluate(() => { const c = document.querySelector('#canvas-container canvas'); window.__lose = (c.getContext('webgl2') || c.getContext('webgl')).getExtension('WEBGL_lose_context'); window.__lose.loseContext(); });
    await expect.poll(() => sim(page, () => window.__sim.contextLost)).toBe(true);
    await expect(page.locator('#stage-msg')).toBeVisible();
    await expect(page.locator('#stage-msg')).toContainText('graphics context was lost');
    expect(await sim(page, () => window.__sim.running)).toBe(false);
    // controls keep working on the simulation state while the picture is gone
    await sim(page, () => window.__sim.step(10));
    await page.locator('#btn-mc').click();
    expect((await counts(page)).active).toBe(51);
    await page.evaluate(() => window.__lose.restoreContext());
    await expect.poll(() => sim(page, () => window.__sim.contextLost)).toBe(false);
    await expect(page.locator('#stage-msg')).toBeHidden();
    expect(await sim(page, () => window.__sim.running)).toBe(true);
    const f0 = await sim(page, () => window.__sim.frames);
    await expect.poll(() => sim(page, () => window.__sim.frames)).toBeGreaterThan(f0 + 5);
    // picture is back: Sun core, and the asteroid's trail drawn from re-uploaded buffers
    const core = await readPixel(page, 400, 300);
    expect(core[0]).toBeGreaterThan(240);
    const tp = await sim(page, () => { const s = window.__sim.physics.propagate([0, 1.3 * 1.496e11, 0, 26000, 0, 0], 0, 140); return window.__sim.project(s[0], s[1], s[2]); });
    const px = await readMax(page, tp.x, tp.y, 1), bg = await readPixel(page, tp.x + 30, tp.y - 50);
    expect(px[0] + px[1] + px[2]).toBeGreaterThan(bg[0] + bg[1] + bg[2] + 40);
    expect(before.c.active).toBe(1);
  });

  test('Q prefers-reduced-motion: no shake, gentler flashes; everything else unchanged', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openDemo(page);
    await expect.poll(() => sim(page, () => window.__sim.reducedMotion)).toBe(true);
    await launchNearEarth(page, [0, 0.02, 0]);
    const calm = await sim(page, () => { const S = window.__sim; S.step(1); const out = { c: S.counts, first: S.fx, seq: [] }; for (let i = 0; i < 12; i++) { S.step(6); const f = S.fx; out.seq.push([f.shakeT, f.shakeX, f.shakeY, f.flashOpacity, f.flashSize]); } return out; });
    expect(calm.c.impacts).toBe(1);
    expect(calm.first.shakeT).toBe(0);
    for (const s of calm.seq) expect(s.slice(0, 3)).toEqual([0, 0, 0]);
    expect(calm.first.flash).toBe(40);                             // the flash still happens...
    expect(calm.first.effects).toHaveLength(1);                    // ...and so does the explosion
    expect(new Set(calm.seq.map((s) => s[4])).size).toBe(1);       // ...but the flash does not grow
    // same event with motion allowed: brighter flash and a shake
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect.poll(() => sim(page, () => window.__sim.reducedMotion)).toBe(false);   // Firefox updates the media query on the next frame
    await sim(page, () => window.__sim.clear());
    await launchNearEarth(page, [0, 0.02, 0]);
    const full = await sim(page, () => { const S = window.__sim; S.step(1); const first = S.fx; S.step(6); const f = S.fx; return { first, next: [f.shakeT, f.flashOpacity] }; });
    expect(full.first.shakeT).toBe(30);
    expect(full.next[1]).toBeGreaterThan(calm.seq[0][3] * 2);
    expect(full.first.effects[0].glowRadius).toBeCloseTo(calm.first.effects[0].glowRadius, 6);
    expect(await page.locator('#hint').evaluate((e) => getComputedStyle(e).transitionDuration)).not.toBe('0s');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await page.locator('#hint').evaluate((e) => getComputedStyle(e).transitionDuration)).toBe('0s');
  });

  test('Q SEED determinism: same seed -> same state hash after 2000 substeps; different seed differs; hook is read-only', async ({ browser, page, baseURL }) => {
    const scenario = () => {
      const S = window.__sim, A = 1.496e11;
      S.setPaused(true);
      const a = S.physics.solveAim(); S.launch(a.x, a.y, a.z, a.vx, a.vy, a.vz);
      S.monteCarlo(120);
      S.step(300);
      S.launch(0, 2 * A, 0, 15000, 0, 0); S.launch(0, 2.004 * A, 0, 15000, 0, 0);
      S.launch(A, 0, 0, 0, 0, 7000);
      S.step(900);
      S.monteCarlo(60);
      S.step(800);
      return { hash: S.hash(), c: S.counts, sub: S.substeps, day: S.day, fx: [S.fx.shakeX, S.fx.shakeY, S.fx.flash], ids: S.asteroids.map((b) => b.id).join(','), hues: S.asteroids.slice(0, 5).map((b) => b.hue) };
    };
    // Fresh pages with requestAnimationFrame switched off, so only the scripted substeps run.
    const ctx2 = await browser.newContext();
    const fresh = async (seed) => {
      const p = await ctx2.newPage();
      await p.addInitScript(() => { window.requestAnimationFrame = () => 0; window.cancelAnimationFrame = () => {}; });   // no free-running frames at all
      await p.goto(baseURL + '/asteroid_demo.html?seed=' + seed);
      await p.waitForFunction(() => window.__sim && window.__sim.ready);
      const r = await p.evaluate(scenario);
      await p.close();
      return r;
    };
    const r1 = await fresh(42), r2 = await fresh(42), r3 = await fresh(43);
    await ctx2.close();
    expect(r1.sub).toBe(2000);
    expect(r1).toEqual(r2);
    expect(r3.hash).not.toBe(r1.hash);
    expect(r3.hues).not.toEqual(r1.hues);
    // read-only hook
    await openDemo(page);
    const frozen = await sim(page, () => {
      'use strict';
      const out = {};
      try { window.__sim.day = 5; out.day = 'writable'; } catch (e) { out.day = 'read-only'; }
      try { window.__sim.clear = null; out.clear = 'writable'; } catch (e) { out.clear = 'read-only'; }
      try { window.__sim.constants.AU = 1; out.c = 'writable'; } catch (e) { out.c = 'read-only'; }
      out.frozen = Object.isFrozen(window.__sim);
      return out;
    });
    expect(frozen).toEqual({ day: 'read-only', clear: 'read-only', c: 'read-only', frozen: true });
  });

  test('Q without ?seed the page uses Math.random (two loads differ) and behaves the same', async ({ page }) => {
    const run = async () => { await openDemo(page, { seed: null }); return await sim(page, () => { const S = window.__sim; S.launch(0, 2 * 1.496e11, 0, 15000, 0, 0); S.step(200); S.monteCarlo(30); S.step(50); return { seed: S.seed, n: S.counts.active, h: S.hash() }; }); };
    const a = await run(), b = await run();
    expect(a.seed).toBe(null); expect(a.n).toBe(31); expect(b.n).toBe(31);
    expect(a.h).not.toBe(b.h);
  });

  test('Q memory: pooled buffers, nothing allocated per asteroid; Clear disposes and returns to the initial pool', async ({ page }) => {
    await openDemo(page);
    const info = () => sim(page, () => { window.__sim.render(); return { r: window.__sim.renderInfo, c: window.__sim.counts }; });
    const empty = await info();
    expect(empty.c.capacity).toBe(256);
    const ring = (n, r, y) => Array.from({ length: n }, (_, i) => { const a = i / n * 2 * Math.PI; return [r * AU * Math.cos(a), y * AU, r * AU * Math.sin(a), -17000 * Math.sin(a), 0, 17000 * Math.cos(a)]; });
    // 1 asteroid: the trail buffer and the head buffer come into use (2 geometries, 1 data texture, 2 draw calls)
    await sim(page, () => { window.__sim.launch(0, 2 * 1.496e11, 0, 15000, 0, 0); window.__sim.step(5); });
    const one = await info();
    expect(one.r.geometries).toBe(empty.r.geometries + 2); expect(one.r.textures).toBe(empty.r.textures + 1); expect(one.r.calls).toBe(empty.r.calls + 2);
    // 200 asteroids: exactly the same GPU objects and draw calls as with one
    await sim(page, (l) => { window.__sim.spawnBatch(l, 9); window.__sim.step(30); }, ring(200, 2.4, 0.3));
    let now = await info();
    expect(now.c.capacity).toBe(256);
    expect(now.r.geometries).toBe(one.r.geometries); expect(now.r.textures).toBe(one.r.textures); expect(now.r.calls).toBe(one.r.calls);
    // 701 asteroids: the pool grows (256 -> 1024); the old buffers are disposed, so still no extra objects
    await sim(page, (l) => { window.__sim.spawnBatch(l, 9); window.__sim.step(30); }, ring(500, 2.7, -0.4));
    now = await info();
    expect(now.c.capacity).toBe(1024); expect(now.c.active).toBe(701);
    expect(now.r.geometries).toBe(one.r.geometries); expect(now.r.textures).toBe(one.r.textures); expect(now.r.calls).toBe(one.r.calls);
    // explosions and debris: one more pooled buffer for all particles, nothing per event
    await sim(page, () => { const S = window.__sim, e = S.earth; for (let i = 0; i < 5; i++) S.launch(e.x, e.y + 0.02 * 1.496e11, e.z, e.vx, e.vy, e.vz); S.step(2); });
    now = await info();
    expect(now.r.geometries).toBe(one.r.geometries + 2); expect(now.r.textures).toBe(one.r.textures + 1);       // + particle buffer + glow quads, + Earth flash sprite texture
    const programs = now.r.programs;
    // Clear, 6 times over: back to the empty scene's objects every time, no growth from cycle to cycle
    for (let i = 0; i < 6; i++) {
      await sim(page, (l) => { const S = window.__sim, e = S.earth; S.spawnBatch(l, 9); S.launch(e.x, e.y + 0.02 * 1.496e11, e.z, e.vx, e.vy, e.vz); S.step(5); }, ring(600, 2.7, -0.4));
      expect((await info()).c.capacity).toBeGreaterThanOrEqual(1024);
      await page.locator('#btn-clear').click();
      now = await info();
      expect(now.c.capacity).toBe(256); expect(now.c.total).toBe(0);
      expect(now.r.geometries).toBe(empty.r.geometries + 2);       // the two fixed effect buffers stay; trail + head buffers are gone until needed
      expect(now.r.textures).toBe(empty.r.textures + 1);           // flash sprite texture stays; the per-body data texture is disposed
      expect(now.r.programs).toBe(programs);                        // shaders compiled once, then reused
      expect(now.r.calls).toBe(empty.r.calls);
    }
  });

  test('Q a hard cap of 2048 bodies keeps a runaway Monte Carlo from freezing the tab', async ({ page }) => {
    await openDemo(page);
    const r = await sim(page, () => { const S = window.__sim; S.launch(0, 2.5 * 1.496e11, 0, 14000, 0, 0); let made = 0; for (let i = 0; i < 12; i++) made += S.monteCarlo(200); S.step(3); return { made, c: S.counts }; });
    expect(r.made).toBe(2047);
    expect(r.c.active).toBe(2048); expect(r.c.capacity).toBe(2048);
    await sim(page, () => window.__sim.clear());
    expect((await counts(page)).capacity).toBe(256);
  });
});

// ===========================================================================
test.describe('ADD: additions (new, nothing replaced)', () => {
  test('ADD Pause/Play freezes and resumes the simulation; the view can still be rotated while paused', async ({ page }) => {
    await openDemo(page, { paused: false });
    const btn = page.locator('#btn-pause');
    await expect(btn).toHaveText('Pause');
    await btn.click();
    await expect(btn).toHaveText('Play'); await expect(btn).toHaveAttribute('aria-pressed', 'true');
    const a = await sim(page, () => ({ s: window.__sim.substeps, f: window.__sim.frames }));
    await page.waitForTimeout(400);
    const b = await sim(page, () => ({ s: window.__sim.substeps, f: window.__sim.frames }));
    expect(b.s).toBe(a.s);
    expect(b.f).toBeGreaterThan(a.f);                             // still rendering
    await drag(page, [400, 300], [450, 300], { button: 'right' });
    expect((await sim(page, () => window.__sim.camera)).lon).toBeCloseTo(30, 6);
    const w = await btn.boundingBox();
    await btn.click();
    await expect(btn).toHaveText('Pause'); await expect(btn).toHaveAttribute('aria-pressed', 'false');
    expect((await btn.boundingBox()).width).toBe(w.width);        // the button does not change size
    await expect.poll(() => sim(page, () => window.__sim.substeps)).toBeGreaterThan(b.s + 30);
  });

  test('ADD speed control 1x / 2x / 4x', async ({ page }) => {
    await openDemo(page, { paused: false });
    const btn = page.locator('#btn-speed');
    const rate = () => page.evaluate(async () => { const t0 = performance.now(), s0 = window.__sim.substeps; await new Promise((r) => setTimeout(r, 1200)); return (window.__sim.substeps - s0) / ((performance.now() - t0) / 1000); });
    await expect(btn).toHaveText('1×');
    await btn.click(); await expect(btn).toHaveText('2×'); expect(await sim(page, () => window.__sim.speed)).toBe(2);
    const r2 = await rate(); expect(r2).toBeGreaterThan(720 * 0.92); expect(r2).toBeLessThan(720 * 1.08);
    await btn.click(); await expect(btn).toHaveText('4×');
    const r4 = await rate(); expect(r4).toBeGreaterThan(1440 * 0.92); expect(r4).toBeLessThan(1440 * 1.08);
    await btn.click(); await expect(btn).toHaveText('1×'); expect(await sim(page, () => window.__sim.speed)).toBe(1);
    await expect(btn).toHaveAttribute('aria-label', 'Simulation speed 1×');
  });

  test('ADD Reset view returns to the starting camera', async ({ page }) => {
    await openDemo(page);
    await drag(page, [400, 300], [520, 380], { button: 'right' });
    const box = await canvasBox(page); await page.mouse.move(box.x + 400, box.y + 300); await page.mouse.wheel(0, 700);
    await expect.poll(() => sim(page, () => window.__sim.camera.dist)).toBeCloseTo(7.5, 5);
    await page.locator('#btn-view').click();
    expect(await sim(page, () => window.__sim.camera)).toEqual({ lon: 45, lat: 30, dist: 4 });
  });

  test('ADD "Aim at Earth" launches an impact course; Monte Carlo then shows impacts, close approaches and misses with a % readout', async ({ page }) => {
    await openDemo(page, { seed: 2024 });
    await sim(page, () => window.__sim.step(777));                // any day works
    await page.locator('#btn-aim').click();
    await expect(page.locator('#btn-mc')).toBeEnabled();
    await expect(page.locator('#mc-line')).toContainText('Press Monte Carlo');
    const l = await sim(page, () => window.__sim.lastLaunch);
    expect(Math.hypot(l.x, l.y, l.z) / AU).toBeGreaterThan(1.5);  // starts out beyond Earth's orbit...
    const sp = await sim(page, (o) => window.__sim.project(o.x, o.y, o.z), l);
    await page.locator('#mc-slider').fill('200');
    await page.locator('#btn-mc').click();
    const n = await stepUntil(page, 's.counts.impacts > 0', 1200);
    expect(n).toBeGreaterThan(600);                               // ...and takes a couple of seconds to arrive
    await sim(page, () => window.__sim.step(250));
    const s = await sim(page, () => ({ c: window.__sim.counts, mc: window.__sim.monteCarloStats, a: window.__sim.asteroids }));
    expect(s.mc.n).toBe(200);
    expect(s.mc.impacts).toBeGreaterThan(10); expect(s.mc.impacts).toBeLessThan(190);          // a real mix
    expect(s.mc.close).toBeGreaterThanOrEqual(s.mc.impacts);
    expect(s.mc.close).toBeLessThan(200);
    // (+1 for the nominal asteroid, unless one of its own samples was born within 0.008 AU of it and collided)
    expect(s.c.impacts - s.mc.impacts).toBeGreaterThanOrEqual(0); expect(s.c.impacts - s.mc.impacts).toBeLessThanOrEqual(1);
    const line = await page.locator('#mc-line').textContent();
    expect(line).toBe('Last Monte Carlo run: 200 samples · ' + s.mc.close + ' came within 0.05 AU of Earth (' + (100 * s.mc.close / 200).toFixed(1) + '% close-approach rate) · ' + s.mc.impacts + ' impacts');
    expect(sp.visible).toBe(true);
    // check the counter against an independent recount of the batch
    const recount = s.a.filter((b) => b.batch === s.mc.batch && b.alive && b.minDist < 0.05 * AU).length;
    expect(recount).toBeLessThanOrEqual(s.mc.close);
    expect(s.mc.close - s.mc.impacts).toBeGreaterThanOrEqual(recount);
  });

  test('ADD predicted path while dragging matches where the asteroid then really flies', async ({ page }) => {
    await openDemo(page);
    const box = await drag(page, [560, 380], [640, 330], { hold: true });
    await expect.poll(() => sim(page, () => window.__sim.interaction.previewPoints)).toBeGreaterThan(50);
    await page.mouse.up();
    const b0 = (await bodies(page))[0];
    // the dashed preview was drawn along this path: sample the picture at the 30-day point before stepping
    const p30 = await sim(page, (o) => { const s = window.__sim.physics.propagate([o.x, o.y, o.z, o.vx, o.vy, o.vz], window.__sim.day, 300); return window.__sim.project(s[0], s[1], s[2]); }, b0);
    await sim(page, () => window.__sim.step(300));
    const b1 = (await bodies(page))[0];
    const p = await sim(page, (o) => window.__sim.project(o.x, o.y, o.z), b1);
    expect(Math.hypot(p.x - p30.x, p.y - p30.y)).toBeLessThan(0.01);
    expect(box.width).toBe(800);
  });
});
