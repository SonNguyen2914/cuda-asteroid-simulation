# Interactive demo: feature inventory (must all survive the remake)

Sources: `asteroid_demo.html` (3D, three.js r128; `scripts/asteroid_demo.html` is the same page with slightly different CSS),
`scripts/orbital_sim.jsx` (2D React canvas), and README "Interactive Demo".
Each row is a requirement. "3D" / "2D" says which existing version had it before the remake.

Status after the remake (branch `feat/demo-remake`): every row is kept. "Where" points into the new `asteroid_demo.html`;
"Test" is the name (prefix) of the Playwright test in `tests/demo/` (`demo.spec.js` unless marked Node = `physics.spec.js`).


## README list (the public promise)

| ID | Requirement | Status | Where | Test |
|----|-------------|--------|-------|------|
| R1 | Standalone HTML file, opens in any browser (no build step, works from file://). | kept+improved | whole file; boot checks `fail()`; SRI on the one CDN script | R1 opens from file://…; R1 scripts/ copy identical; R1 real CDN file + integrity; R1 Q message when three.js / WebGL missing |
| R2 | Click and drag to launch asteroids. | kept+improved | `pointerdown/move/up` handlers, `launch()` | R2 C1 P14 left-drag launches |
| R3 | Monte Carlo button to simulate measurement uncertainty. | kept+improved | `monteCarlo()`, `#btn-mc`, `#mc-line` | R3 C5 P12 Monte Carlo button |
| R4 | Asteroid collisions, Sun breakup, Earth impacts, each with visual effects. | kept+improved (was missing from the 3D page) | `substep()`, `addExplosion()`, `spawnDebris()` | R4 collisions, Sun breakup and Earth impact… |
| R5 | Newtonian gravity (Sun + Earth). | kept | `computeAccel()` | R5 P2 acceleration… (Node); R5 P3 full 3D state |

## Physics

| ID | Requirement | Status | Where | Test |
|----|-------------|--------|-------|------|
| P1 | Constants: G 6.6743e-11, M_SUN 1.98892e30, M_EARTH 5.97219e24, AU 1.496e11, DAY 86400. (3D, 2D) | kept | physics block, top | P1 constants… (Node); P1 P2 the page runs with the project constants |
| P2 | RK4 integration of each asteroid, DT = 0.1 day, Sun + Earth gravity, softening 0.005 AU (3D uses it for both bodies). (3D, 2D) | kept (bit-for-bit the old arithmetic, now allocation-free) | `rk4Step()`, `computeAccel()` | P2 timestep/softening; P2 self-check circular orbit + energy (Node and browser); P2 RK4 is 4th order; OLDvsNEW (Node and browser) |
| P3 | Full 3D state (x,y,z,vx,vy,vz). (3D) | kept | body arrays `bx…bvz` | R5 P3 full 3D state |
| P4 | Earth on a circular 1 AU orbit, period 365.25 days, in the x-z plane. (3D) | kept | `earthAt()` | P4 Earth… (Node); P4 Earth moves on its 1 AU circle |
| P5 | 6 physics substeps per frame (3D). Time must advance at the same visible rate by default. | kept+improved (fixed timestep: 360 substeps/s on any refresh rate) | `frame()`, `SUBSTEPS_PER_SEC` | P5 pace… at native / 30 / 144 Hz |
| P6 | Close approach: distance to Earth < 0.05 AU; an asteroid's minimum distance is tracked for its whole life. (3D, 2D) | kept | `substep()`, `bMin` | P6 V7 close approach |
| P7 | Earth impact: distance < EARTH_HIT (3D: 0.04 AU = the drawn Earth sphere). Asteroid dies, impact counter +1. (3D, 2D) | kept | `substep()` Earth impact branch | P7 V8 Earth impact |
| P8 | Sun kill: distance to Sun < SUN_KILL (3D: 0.08 AU, drawn as a faint wire sphere). (3D, 2D) | kept+improved (wire sphere + clean rim circle; now bursts and sheds debris) | `substep()`, `rimShell()` | P8 Sun breakup |
| P9 | Escape/blow-up kill: distance > 8 AU, speed > 1e7 m/s, or NaN. (3D, 2D) | kept | `substep()` | P9 escape and blow-up kills |
| P10 | Asteroid–asteroid collisions: two live non-debris asteroids closer than COLLISION_DIST (2D: 0.008 AU) both die; never between two asteroids of the same Monte Carlo batch; debris never collides with debris; skipped when more than 500 are alive. Collision counter +1. (2D) | kept (new in 3D) | `substep()` collision loop | P10 collision; P10 never same batch; P10 debris never collides; P10 skipped at 500+ |
| P11 | Debris: 3–5 fragments spawned on an Earth impact, a Sun breakup and a collision (not when the dying body is itself debris; not when the total is ≥ 400); fragments get the parent velocity plus a random 3–11 km/s kick; they are full gravitating test bodies. (2D) — *Correction after reading the source: the 2D code uses 0.3 × the parent velocity plus the kick. Kept as coded for collisions and Earth impacts; see deviations D3/D4 for where fragments are placed.* | kept+improved (new in 3D) | `spawnDebris()` | P11 V9 debris; P11 debris comes from Earth impacts and Sun breakups too… |
| P12 | Monte Carlo: N copies of the LAST launch, Gaussian perturbation position sigma 0.02 AU, velocity sigma 500 m/s (Box–Muller). (3D, 2D) | kept | `monteCarlo()`, `gaussRand()` | P12 Monte Carlo samples: Gaussian… |
| P13 | A click without a drag (< 5 px) launches an asteroid at rest. (3D) | kept | `dragVelocity()`, `CLICK_SLOP` | P13 a click without a drag |
| P14 | Launch velocity from the drag: 80 m/s per pixel along the camera's right/up axes (3D). Launch point is on the plane through the origin facing the camera. (3D) | kept | `dragVelocity()`, `worldFromClient()` | R2 C1 P14 left-drag launches |

## Controls

| ID | Requirement | Status | Where | Test |
|----|-------------|--------|-------|------|
| C1 | Left-drag = launch (direction and speed from the drag). (3D, 2D) | kept+improved (pointer capture: a release outside the view still completes) | pointer handlers | R2 C1 P14; Q release outside the canvas; Q a launch is cancelled cleanly |
| C2 | Right-drag = rotate camera (0.3°/px, latitude clamped ±85°). Context menu suppressed. (3D) | kept | pointer handlers, `contextmenu` | C2 right-drag rotates |
| C3 | Wheel = zoom, distance clamped 1.5–15. (3D) | kept | `wheel` handler | C3 wheel zooms; C3 Q wheel over the canvas… |
| C4 | Touch: one finger launches, two fingers rotate. (3D, 2D one finger) | kept+improved (two fingers also pinch-zoom) | `startGesture()`, pointer handlers | C4 touch… (synthetic); C4 real touch input (CDP) |
| C5 | "Monte Carlo" button, disabled until there is a launch. (3D, 2D) | kept | `#btn-mc`, `launch()` | R3 C5 P12 |
| C6 | "Samples" slider with a live number: 10–100 step 10 default 50 (3D); 10–200 (2D). Use 10–200, default 50. | kept | `#mc-slider` | C6 Samples slider |
| C7 | "Clear" button: removes all asteroids and effects, resets impacts and collisions, forgets the last launch, disables Monte Carlo. (3D, 2D; 2D also resets the day and Earth trail) | kept (3D behaviour: the day keeps running) | `clearAll()` | C7 Clear… |
| C8 | Window resize keeps the aspect and renderer size right. (3D) | kept+improved (follows the container via ResizeObserver, so also inside an iframe) | `resize()` | C8 resize; Q works inside an iframe |

## Visuals

| ID | Requirement | Status | Where | Test |
|----|-------------|--------|-------|------|
| V1 | Dark space background (#060610) with stars. (3D 600 points; 2D 150 seeded) | kept+improved (600 stars on a far shell, varied brightness) | stars block | V1 dark space background |
| V2 | Sun: bright core + soft glow. (3D, 2D) | kept+improved (gradient glow + corona) | Sun block | V2 Sun |
| V3 | Orbit rings at 1, 2, 3 AU, the 1 AU ring tinted Earth-blue; "1 AU / 2 AU / 3 AU" labels (labels: 2D). | kept (labels new in 3D) | ring loop, `updateLabels()` | V3 orbit rings |
| V4 | Earth: blue lit sphere, with a faint red wire sphere showing the 0.05 AU close-approach zone; "Earth" label (label: 2D). (3D, 2D) | kept+improved (atmosphere glow, rim circle, label) | Earth block | V4 Earth |
| V5 | Earth trail (last 2000 points). (3D, 2D) | kept+improved (fades; no per-frame copying) | `earthTrail` | V5 Earth trail |
| V6 | Each asteroid: a head + a fading trail (3D: 400 points; random warm hue 0.05–0.20, s 0.6, l 0.5). (3D, 2D) | kept+improved (trail really fades toward the tail) | `trailMat`, `headMat`, `spawnBody()` | V6 each asteroid… |
| V7 | An asteroid that gets close turns red (trail + head) and stays red; close heads get a soft red halo (halo: 2D). (3D, 2D) | kept (halo new in 3D) | `setLook()`, `headMat` | P6 V7; V7 close-approach asteroids are drawn red |
| V8 | Dead asteroids: head hidden, trail dims to 0.1 and is eaten from the tail until gone, then removed. Impact trails turn red. (3D, 2D) | kept (eaten at 2 points per substep, see D2) | `killBody()`, `substep()` tail loop | P7 V8; V8 dead asteroids |
| V9 | Debris looks different: smaller head, thinner/dimmer trail, orange-brown hue. (2D) | kept (new in 3D; lines are 1 px in WebGL, so "thinner" is done as dimmer) | `setLook()`, `render()` head size | P11 V9 debris |
| V10 | Launch aid: a marker at the launch point and a line to the cursor while dragging (3D); arrow head and a live "NN.N km/s" readout (2D). | kept+improved (plus predicted path) | `updateAid()`, `updatePreview()` | V10 launch aid |
| V11 | Explosion effects, three kinds with their own colours: Sun (orange/yellow, 12 particles), Earth (red, 30 particles, bigger glow), collision (blue-white, 20 particles); particles fly out, slow down (×0.94/frame) and fade; a radial glow fades with them. (2D) | kept (new in 3D, as 3D particle bursts) | `addExplosion()`, `tickFx()`, `paintEffect()` | V11 explosions; V11 Sun explosion is orange/yellow |
| V12 | Earth flash: Earth turns red-orange on impact (3D: 500 ms; 2D: flash ring that grows and fades over 40 frames); a shorter flash (15 frames) the first time an asteroid enters the close zone; the close-zone ring brightens with the flash. (3D, 2D) | kept (both versions combined) | `flash`, `render()` Earth section | V12 Earth flash |
| V13 | Screen shake on an Earth impact: 30 frames, starting at 8 px and decaying. (2D) | kept (new in 3D; off with prefers-reduced-motion) | `tickFx()`, `camera.setViewOffset` | V13 screen shake; Q prefers-reduced-motion |

## Readouts

| ID | Requirement | Status | Where | Test |
|----|-------------|--------|-------|------|
| S1 | Stat cards: Active, Close approaches, Closest (4 decimals + " AU", "-" when none), Impacts (red when > 0), Collisions. (3D four; 2D five) | kept+improved (five cards, tabular digits, fixed size) | `.stats`, `updateReadouts()` | S1 stat cards; S1 Q stat cards do not jump |
| S2 | On-canvas HUD: "Day N", Active, Closest, Close (green when 0, red when > 0), Impacts and Collisions when > 0. (2D) | kept (new in 3D) | `#hud`, `updateReadouts()` | S2 on-canvas HUD |
| S3 | Empty-state hint in the middle of the view: "Click and drag to launch an asteroid" / "Then hit Monte Carlo to simulate uncertainty" / "Aim at Earth for impact!". Hidden once anything exists. (2D) | kept (new in 3D) | `#hint` | S3 empty-state hint |
| S4 | One-line instructions under the view (launch, rotate, zoom, Monte Carlo, "same physics as the CUDA project"). (3D, 2D) | kept+improved (adds touch and the collision/breakup/impact sentence from the 2D page) | `p.info` | S4 one-line instructions |
| S5 | Title: "GPU-Accelerated Asteroid Orbit Simulation — 3D Interactive Demo"; page title "GPU Asteroid Monte Carlo - 3D Demo". (3D) | kept | `<h1>`, `<title>` | S5 titles; R1 opens from file:// |

## Rows added while checking the inventory against the sources

| ID | Requirement | Status | Where | Test |
|----|-------------|--------|-------|------|
| X1 | Layout: view at most 800 px wide, height = min(width, 600), 12 px rounded border, crosshair cursor. (3D) | kept+improved (works down to 360 px, no sideways scroll) | CSS `#canvas-container`, `resize()` | Q layout at 360 / 768 / 1280 px; C8 resize |
| X2 | devicePixelRatio capped at 2. (3D) | kept | `pixelRatio()` | Q devicePixelRatio is capped at 2 |
| X3 | Default camera: longitude 45°, latitude 30°, distance 4, 50° field of view, looking at the Sun. (3D) | kept | `DEFAULT_VIEW` | Q default first view equals the old page |
| X4 | A second finger during a one-finger launch abandons the launch (nothing is spawned). (3D) | kept | `startGesture()` | C4 touch… |
| X5 | "Close approaches" is the number of live bodies whose minimum distance is under 0.05 AU (a live count, not a running total); "Closest" is the smallest minimum distance among live bodies. (3D, 2D) | kept | `substep()` tail loop, `refreshStats()` | P6 V7; S1 stat cards |
| X6 | Monte Carlo sprays from the launch point and launch velocity at the moment the button is pressed, not from where the launched asteroid is now. (3D, 2D) | kept | `monteCarlo()` | R3 C5 P12; P12 |
| X7 | Head sizes: asteroid 0.03 AU radius; debris half of that. (3D sphere 0.03; 2D 3 px vs 1.5 px) | kept | `render()` head size | P11 V9; V6 |
| X8 | The `scripts/` copy of the old page said "simplified model inspired by the CUDA project" where the root copy said "same physics as the CUDA project". | kept, merged: "same physics as the CUDA project, simplified for the browser" | `p.info` | S4 one-line instructions |
| X9 | Debris, like any body, counts in Active / Close approaches / Closest and can itself hit Earth (an impact, no further debris) or fall into the Sun (a burst, no further debris). (2D) | kept | `substep()` | P11 debris comes from… |

## Deliberate deviations from the old behaviour

| # | What changed | Why |
|---|--------------|-----|
| D1 | Simulation pace is tied to the clock (360 substeps per second), not to the frame count. | The old page ran twice as fast on a 120 Hz display. Same pace as the old page at 60 Hz. Frames longer than 100 ms are clamped, and a hidden tab does not catch up. |
| D2 | A dead trail loses 2 points per substep (gone in about half a second). | The old 3D page removed 15 per substep, so a 400-point trail vanished in 75 ms and the dim/red dead trail (V8) could not be seen. Half a second is what the 2D version showed. |
| D3 | Earth-impact debris is born on the 0.04 AU impact sphere, on the side it is flying away to (velocity as in the 2D code: 0.3 × parent + 3–11 km/s). | With the 3D page's large impact radius, fragments born at the impact point would be inside the sphere and each be counted as another impact one substep later. One impact stays one impact (P7). |
| D4 | Sun-breakup debris keeps the parent's full speed and comes out on the far side of the Sun, just outside the 0.08 AU radius (the parent's state mirrored across its orbit's apse line), plus the 3–11 km/s kick. | With 0.3 × velocity inside 0.08 AU every fragment falls straight back in and dies on the next substep, so the debris of a Sun breakup was never visible. This matches the inventory wording ("parent velocity plus kick"). |
| D5 | Clear does not reset the day counter or Earth's position. | 3D page behaviour (the 2D page did reset). The inventory says to prefer the 3D page where the two differ. |
| D6 | Hard cap of 2048 simultaneous bodies; further spawns are ignored until some die. | The old page had no cap and froze the tab. 2048 is 10 full Monte Carlo runs alive at once. |
| D7 | Explosion glows on the same spot get fainter per extra burst (1/(1+n)) and blend normally instead of adding up. | 50 simultaneous impacts otherwise white out a third of the view. Particle counts, lifetimes and colours per burst are unchanged. |
| D8 | Stars sit on a far shell (32–48 AU) instead of a ±40 AU cube. | In the old cube some "stars" floated between the Sun and the orbits and slid across when rotating. Still 600. |
| D9 | The close-zone and Sun breakup-zone wire spheres are coarser and fainter at rest, with a thin rim circle added. | At the old density the wire lines covered the Sun and Earth with a grid. The zone still brightens with the flash (V12). |
| D10 | Firefox line-mode wheel events are converted to pixels. | The old page zoomed about 16× slower in that mode. Pixel-mode wheels behave exactly as before (0.005 per unit). |
| D11 | The speed readout shows 0.0 km/s for drags of 5 px or less. | That is what will be launched (P13); the 2D readout showed a speed that was then ignored. |

## Additions (nothing above was replaced)

| # | Addition | Test |
|---|----------|------|
| A1 | Pause / Play button (rendering and camera keep working while paused) | ADD Pause/Play |
| A2 | Speed button 1× / 2× / 4× | ADD speed control |
| A3 | Reset view button | ADD Reset view |
| A4 | "Aim at Earth": solves and launches an impact course (about 3 s of flight), counts as the last launch | ADD "Aim at Earth"…; AIM solver (Node) |
| A5 | Monte Carlo line: samples, how many came within 0.05 AU (close-approach %), impacts | ADD "Aim at Earth"… |
| A6 | Predicted path (dashed) while dragging | ADD predicted path; V10 |
| A7 | Pinch zoom; keyboard: arrows rotate, +/- zoom, Esc cancels a launch; visible focus rings | C4; Q keyboard |
| A8 | Clear message when three.js or WebGL is missing; WebGL context-loss recovery; loop stops in a hidden tab | R1 Q…; Q WebGL context loss; Q hidden tab |
| A9 | `prefers-reduced-motion`: no shake, gentler flashes | Q prefers-reduced-motion |
| A10 | `?seed=N`, `?paused=1`, read-only `window.__sim` hook | Q SEED determinism; Q without ?seed |
| A11 | Subresource-integrity hash on the three.js script | R1 the real CDN file… |
| A12 | One draw call for all trails and one for all heads (pooled ring buffers); nothing allocated per asteroid | Q memory; PERF (perf.spec.js) |

## Browsers

The suite runs in Chromium, Firefox and WebKit (the engine of Safari), headless, with WebGL working in all three.

Skipped checks, and why:

| Check | Skipped in | Reason |
|---|---|---|
| C4 real touch input (raw multi-touch) | Firefox, WebKit | Playwright can only inject raw multi-touch through the Chromium DevTools protocol. "C4 touch…" covers the same gestures in every engine with synthetic pointer events. |
| PERF (5 tests) | all, unless `DEMO_PERF=1` | They measure frame times and are run on their own (`npm run perf`, Chromium). |

Firefox only: the Samples slider has its own track and thumb colours, because Firefox's default track is near-white on the dark page (C6).
