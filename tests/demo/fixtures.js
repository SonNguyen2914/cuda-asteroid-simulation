// Shared fixtures and helpers for the demo tests.
const fs = require('fs');
const path = require('path');
const base = require('@playwright/test');

const ROOT = path.resolve(__dirname, '..', '..');
const PAGE_FILE = path.join(ROOT, 'asteroid_demo.html');
const OLD_PAGE_FILE = path.join(__dirname, 'fixtures', 'old_asteroid_demo.html');
const CDN = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js';
const AU = 1.496e11;

let cdnBody = null;   // one real CDN fetch per worker, then served from memory

const extensions = {
  // Fails any test that logs a console error/warning, throws, or has a failed request.
  guard: [async ({ page }, use) => {
    const problems = [], allowed = [], requests = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push('console.' + m.type() + ': ' + m.text()); });
    page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
    page.on('requestfailed', (r) => problems.push('requestfailed: ' + r.url()));
    page.on('response', (r) => { if (r.status() >= 400) problems.push('http ' + r.status() + ': ' + r.url()); });
    page.on('request', (r) => requests.push(r.url()));
    await use({ allow: (re) => allowed.push(re), problems, requests });
    const left = problems.filter((p) => !allowed.some((re) => re.test(p)));
    base.expect(left, 'console errors/warnings, page errors and failed requests').toEqual([]);
  }, { auto: true }],

  cdnCache: [async ({ context }, use) => {
    if (!process.env.DEMO_NO_CDN_CACHE) {
      await context.route(CDN, async (route) => {
        if (!cdnBody) { const r = await route.fetch(); cdnBody = await r.body(); }
        await route.fulfill({ status: 200, contentType: 'application/javascript', headers: { 'access-control-allow-origin': '*' }, body: cdnBody });
      });
    }
    await use();
  }, { auto: true }],
};

// Optional: drive an already running Chromium-family browser over CDP instead of a
// Playwright-installed one (DEMO_CDP=http://127.0.0.1:9333). See README.md.
if (process.env.DEMO_CDP) {
  extensions.browser = [async ({ playwright, browserName }, use) => {
    if (browserName !== 'chromium') throw new Error('DEMO_CDP only works with --project=chromium');
    const b = await playwright.chromium.connectOverCDP(process.env.DEMO_CDP);
    await use(b);
    await b.close();
  }, { scope: 'worker' }];
}

const test = base.test.extend(extensions);

/** Open the demo and wait until it is ready. opts: { seed, paused, query, url } */
async function openDemo(page, opts = {}) {
  const seed = opts.seed === undefined ? 7 : opts.seed;
  const q = [];
  if (seed !== null) q.push('seed=' + seed);
  if (opts.paused !== false) q.push('paused=1');     // frozen at day 0: tests then step the simulation themselves
  if (opts.query) q.push(opts.query);
  const url = (opts.url || '/asteroid_demo.html') + (q.length ? '?' + q.join('&') : '');
  await page.goto(url);
  await page.waitForFunction(() => window.__sim && window.__sim.ready === true);
  return url;
}

/** Bounding box of the WebGL canvas in page coordinates. */
async function canvasBox(page) {
  return await page.locator('#canvas-container canvas').boundingBox();
}

/** Read one pixel of the WebGL canvas (CSS px inside the canvas) right after a render. */
async function readPixel(page, x, y) {
  return await page.evaluate(([px, py]) => {
    window.__sim.render();
    const gl = document.querySelector('#canvas-container canvas');
    const c = document.createElement('canvas');
    c.width = gl.width; c.height = gl.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(gl, 0, 0);
    const s = gl.width / gl.clientWidth;
    const d = ctx.getImageData(Math.round(px * s), Math.round(py * s), 1, 1).data;
    return [d[0], d[1], d[2]];
  }, [x, y]);
}

/** Brightest pixel in a (2r+1)² box around a point. */
async function readMax(page, x, y, r = 3) {
  return await page.evaluate(([px, py, rad]) => {
    window.__sim.render();
    const gl = document.querySelector('#canvas-container canvas');
    const c = document.createElement('canvas');
    c.width = gl.width; c.height = gl.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(gl, 0, 0);
    const s = gl.width / gl.clientWidth;
    const x0 = Math.max(0, Math.round((px - rad) * s)), y0 = Math.max(0, Math.round((py - rad) * s));
    const n = Math.round((2 * rad + 1) * s);
    const d = ctx.getImageData(x0, y0, n, n).data;
    let best = [0, 0, 0], bs = -1;
    for (let i = 0; i < d.length; i += 4) { const v = d[i] + d[i + 1] + d[i + 2]; if (v > bs) { bs = v; best = [d[i], d[i + 1], d[i + 2]]; } }
    return best;
  }, [x, y, r]);
}

/** Camera basis for a given longitude/latitude (degrees), the same maths as the page. */
function cameraBasis(lon, lat, dist) {
  const phi = (90 - lat) * Math.PI / 180, th = lon * Math.PI / 180;
  const pos = [dist * Math.sin(phi) * Math.cos(th), dist * Math.cos(phi), dist * Math.sin(phi) * Math.sin(th)];
  const n = Math.hypot(...pos), f = pos.map((v) => -v / n);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  let right = cross(f, [0, 1, 0]); const rn = Math.hypot(...right); right = right.map((v) => v / rn);
  const up = cross(right, f);
  return { pos, forward: f, right, up };
}

/** Extract the pure physics block of an HTML page and evaluate it in Node. */
function loadPhysics(file = PAGE_FILE) {
  const src = fs.readFileSync(file, 'utf8');
  const m = src.match(/\/\*<physics>\*\/([\s\S]*?)\/\*<\/physics>\*\//);
  if (!m) throw new Error('physics block not found in ' + file);
  return new Function(m[1] + '; return { G, M_SUN, M_EARTH, AU, DAY, DT, SCALE, CLOSE_THRESHOLD, EARTH_HIT, SUN_KILL, COLLISION_DIST, ESCAPE_DIST, MAX_SPEED, SOFT, GM_SUN, GM_EARTH, POS_SIGMA, VEL_SIGMA, computeAccel, accel: function(){ return [_ax, _ay, _az]; }, rk4Step, R, earthAt, E, propagate, energySun, mulberry32, solveAim, AIM_STEPS };')();
}

/** The physics functions of the OLD 3D page (before the remake), evaluated in Node. */
function loadOldPhysics() {
  const src = fs.readFileSync(OLD_PAGE_FILE, 'utf8');
  const start = src.indexOf('const G = 6.6743e-11;'), end = src.indexOf('// --- Setup ---');
  if (start < 0 || end < 0) throw new Error('old physics not found');
  return new Function(src.slice(start, end) + '; return { G, M_SUN, M_EARTH, AU, DAY, DT, CLOSE_THRESHOLD, EARTH_HIT, SUN_KILL, computeAccel, rk4Step, getEarthPos };')();
}

module.exports = { nodeTest: base.test, test, expect: base.expect, openDemo, canvasBox, readPixel, readMax, cameraBasis, loadPhysics, loadOldPhysics, ROOT, PAGE_FILE, OLD_PAGE_FILE, CDN, AU };
