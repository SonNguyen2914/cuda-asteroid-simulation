// Physics checks that need no browser: the page's physics block is extracted and run in Node.
// IDs (P1, P2, ...) refer to FEATURES-INVENTORY.md.
const { nodeTest: test, expect, loadPhysics, loadOldPhysics } = require('./fixtures');   // no browser needed

const P = loadPhysics();
const OLD = loadOldPhysics();
const rel = (a, b) => Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-300);

test.describe('physics (Node)', () => {
  test('P1 constants are the project constants (physics.h and the old page)', () => {
    expect(P.G).toBe(6.6743e-11);
    expect(P.M_SUN).toBe(1.98892e30);
    expect(P.M_EARTH).toBe(5.97219e24);
    expect(P.AU).toBe(1.496e11);
    expect(P.DAY).toBe(86400);
    for (const k of ['G', 'M_SUN', 'M_EARTH', 'AU', 'DAY', 'DT', 'CLOSE_THRESHOLD', 'EARTH_HIT', 'SUN_KILL']) expect(P[k], k).toBe(OLD[k]);
  });

  test('P2 timestep 0.1 day, softening 0.005 AU for both bodies, thresholds', () => {
    expect(P.DT).toBe(0.1 * 86400);
    expect(P.SOFT).toBe(0.005 * P.AU);
    expect(P.CLOSE_THRESHOLD).toBe(0.05 * P.AU);
    expect(P.EARTH_HIT).toBe(0.04 * P.AU);
    expect(P.SUN_KILL).toBe(0.08 * P.AU);
    expect(P.COLLISION_DIST).toBe(0.008 * P.AU);
    expect(P.ESCAPE_DIST).toBe(8 * P.AU);
    expect(P.POS_SIGMA).toBe(0.02 * P.AU);
    expect(P.VEL_SIGMA).toBe(500);
  });

  test('R5 P2 acceleration is softened Newtonian gravity of Sun + Earth', () => {
    const x = 1.3 * P.AU, y = 0.2 * P.AU, z = -0.4 * P.AU, ex = P.AU, ey = 0, ez = 0;
    P.computeAccel(x, y, z, ex, ey, ez, P.GM_EARTH);
    const a = P.accel();
    const rs = Math.sqrt(x * x + y * y + z * z + P.SOFT ** 2);
    const re = Math.sqrt((x - ex) ** 2 + y * y + z * z + P.SOFT ** 2);
    const want = [
      -P.G * P.M_SUN * x / rs ** 3 - P.G * P.M_EARTH * (x - ex) / re ** 3,
      -P.G * P.M_SUN * y / rs ** 3 - P.G * P.M_EARTH * y / re ** 3,
      -P.G * P.M_SUN * z / rs ** 3 - P.G * P.M_EARTH * z / re ** 3,
    ];
    for (let i = 0; i < 3; i++) expect(rel(a[i], want[i])).toBeLessThan(1e-12);
    // Earth's pull is really there: switching it off changes the answer.
    P.computeAccel(1.001 * P.AU, 0, 0, ex, ey, ez, P.GM_EARTH); const withE = P.accel()[0];
    P.computeAccel(1.001 * P.AU, 0, 0, ex, ey, ez, 0); const noE = P.accel()[0];
    expect(Math.abs(withE - noE)).toBeGreaterThan(1e-6);
  });

  test('P2 self-check: circular 1 AU orbit keeps its radius to 0.1% and energy to 1e-6 over one year', () => {
    const r = P.AU;
    const v = Math.sqrt(P.GM_SUN * r * r / Math.pow(r * r + P.SOFT ** 2, 1.5));   // circular speed in the softened potential
    let s = [r, 0, 0, 0, 0, v];
    const e0 = P.energySun(s);
    let maxDr = 0, maxDe = 0, d = 0;
    for (let i = 0; i < 3653; i++) {                       // 365.3 days in 0.1-day steps
      s = P.propagate(s, d, 1, 0); d = s[6];               // Earth gravity off
      maxDr = Math.max(maxDr, Math.abs(Math.hypot(s[0], s[1], s[2]) - r) / r);
      maxDe = Math.max(maxDe, Math.abs((P.energySun(s) - e0) / e0));
    }
    expect(maxDr).toBeLessThan(1e-3);
    expect(maxDe).toBeLessThan(1e-6);
    // After one sidereal period of this orbit the body is back where it started.
    const period = 2 * Math.PI * r / v / P.DAY;
    const back = P.propagate([r, 0, 0, 0, 0, v], 0, Math.round(period * 10), 0);
    expect(Math.hypot(back[0] - r, back[1], back[2]) / r).toBeLessThan(2e-3);
  });

  test('P2 self-check: energy is also conserved with Earth far away, on an eccentric inclined orbit', () => {
    // Earth switched on but the body stays > 1.5 AU from it; Sun-only energy must still hold to 1e-6.
    let s = [2.6 * P.AU, 0.5 * P.AU, 0, 0, 2000, 16000];
    const e0 = P.energySun(s);
    let maxDe = 0, d = 182.6, minE = 1e99;       // day 182.6: Earth is on the far side of the Sun
    for (let i = 0; i < 400; i++) {
      s = P.propagate(s, d, 1); d = s[6];        // Earth gravity ON
      P.earthAt(d);
      minE = Math.min(minE, Math.hypot(s[0] - P.E[0], s[1] - P.E[1], s[2] - P.E[2]));
      maxDe = Math.max(maxDe, Math.abs((P.energySun(s) - e0) / e0));
    }
    expect(minE / P.AU).toBeGreaterThan(3);
    expect(maxDe).toBeLessThan(1e-6);
  });

  test('P2 RK4 is 4th order: halving the step cuts the error ~16x', () => {
    const P2 = loadPhysics();
    const s0 = [0.7 * P.AU, 0.1 * P.AU, 0, 3000, 0, 34000];
    function run(dt, n) {
      let x = s0[0], y = s0[1], z = s0[2], vx = s0[3], vy = s0[4], vz = s0[5];
      for (let i = 0; i < n; i++) { P2.rk4Step(x, y, z, vx, vy, vz, 5 * P.AU, 0, 0, dt, 0); [x, y, z, vx, vy, vz] = P2.R; }
      return [x, y, z];
    }
    const T = 40 * P.DAY, ref = run(T / 6400, 6400), a = run(T / 100, 100), b = run(T / 200, 200);
    const err = (p) => Math.hypot(p[0] - ref[0], p[1] - ref[1], p[2] - ref[2]);
    const ratio = err(a) / err(b);
    expect(ratio).toBeGreaterThan(12);
    expect(ratio).toBeLessThan(20);
  });

  test('P4 Earth: circular 1 AU orbit in the x-z plane, period 365.25 days', () => {
    for (const d of [0, 10.3, 91.3125, 200, 365.25, 900.7]) {
      P.earthAt(d);
      expect(rel(Math.hypot(P.E[0], P.E[2]), P.AU)).toBeLessThan(1e-12);
      expect(P.E[1]).toBe(0);
      const old = OLD.getEarthPos(d);
      expect(P.E[0]).toBe(old.x); expect(P.E[2]).toBe(old.z);
    }
    P.earthAt(0); expect(P.E[0]).toBe(P.AU);
    P.earthAt(365.25); expect(Math.hypot(P.E[0] - P.AU, P.E[2]) / P.AU).toBeLessThan(1e-9);
    P.earthAt(91.3125); expect(Math.abs(P.E[0]) / P.AU).toBeLessThan(1e-9); expect(rel(P.E[2], P.AU)).toBeLessThan(1e-9);
    // Earth's velocity is the derivative of its position (used for Earth-impact ejecta).
    P.earthAt(50); const a = Array.from(P.E); P.earthAt(50 + 1e-4); const b = Array.from(P.E);
    expect(rel((b[0] - a[0]) / (1e-4 * P.DAY), a[3])).toBeLessThan(1e-4);
    expect(rel((b[2] - a[2]) / (1e-4 * P.DAY), a[5])).toBeLessThan(1e-4);
  });

  test('OLDvsNEW same launch gives the same trajectory as the old 3D page (1e-9 relative, 1000 substeps)', () => {
    const launches = [
      [1.5 * P.AU, 0, 0, 0, 0, 24000],
      [-0.8 * P.AU, 0.3 * P.AU, 1.1 * P.AU, 12000, -3000, 9000],
      [0.4 * P.AU, -0.2 * P.AU, 0.5 * P.AU, -20000, 5000, 25000],
      [2.5 * P.AU, 1.0 * P.AU, -2.0 * P.AU, 0, 0, 0],
      [1.03 * P.AU, 0.01 * P.AU, 0.02 * P.AU, -500, 300, 29000],      // near Earth: Earth's pull matters
    ];
    let worst = 0;
    for (const L of launches) {
      let o = { x: L[0], y: L[1], z: L[2], vx: L[3], vy: L[4], vz: L[5] }, day = 3.7;
      let n = L.slice(), dayN = 3.7;
      for (let i = 0; i < 1000; i++) {
        day += OLD.DT / OLD.DAY;
        const ep = OLD.getEarthPos(day);
        o = OLD.rk4Step(o.x, o.y, o.z, o.vx, o.vy, o.vz, ep.x, ep.y, ep.z, OLD.DT);
        n = P.propagate(n, dayN, 1); dayN = n[6];
        const scaleP = Math.hypot(o.x, o.y, o.z), scaleV = Math.hypot(o.vx, o.vy, o.vz) || 1;
        worst = Math.max(worst,
          Math.hypot(n[0] - o.x, n[1] - o.y, n[2] - o.z) / scaleP,
          Math.hypot(n[3] - o.vx, n[4] - o.vy, n[5] - o.vz) / scaleV);
      }
    }
    expect(worst).toBeLessThan(1e-9);
  });

  test('AIM solver converges from any day and the course really hits Earth', () => {
    for (const d0 of [0, 13.7, 100, 250.3, 999, 5000.05]) {
      const s = P.solveAim(d0);
      expect(s.miss / P.AU).toBeLessThan(1e-4);
      let st = [s.x, s.y, s.z, s.vx, s.vy, s.vz], d = d0, hit = -1, minSun = 1e99;
      for (let i = 0; i < s.steps + 5 && hit < 0; i++) {
        st = P.propagate(st, d, 1); d = st[6];
        P.earthAt(d);
        minSun = Math.min(minSun, Math.hypot(st[0], st[1], st[2]));
        if (Math.hypot(st[0] - P.E[0], st[1] - P.E[1], st[2] - P.E[2]) < P.EARTH_HIT) hit = i;
      }
      expect(hit).toBeGreaterThan(600);                 // a few seconds of flight to watch
      expect(minSun).toBeGreaterThan(P.SUN_KILL);
    }
  });

  test('SEED mulberry32 is deterministic and uniform', () => {
    const a = P.mulberry32(42), b = P.mulberry32(42), c = P.mulberry32(43);
    let same = true, diff = false, sum = 0;
    let inRange = true;
    for (let i = 0; i < 10000; i++) { const x = a(), y = b(), z = c(); if (x !== y) same = false; if (x !== z) diff = true; sum += x; if (!(x >= 0 && x < 1)) inRange = false; }
    expect(inRange).toBe(true);
    expect(same).toBe(true); expect(diff).toBe(true);
    expect(Math.abs(sum / 10000 - 0.5)).toBeLessThan(0.01);
  });
});
