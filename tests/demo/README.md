# Tests for the interactive demo (`asteroid_demo.html`)

Playwright tests. Every requirement in `FEATURES-INVENTORY.md` (R1–R5, P1–P14, C1–C8, V1–V13, S1–S5)
has at least one test whose name starts with its ID. `Q` = quality/robustness, `ADD` = additions.

| File | What |
|------|------|
| `physics.spec.js` | Node only: constants, RK4 order, circular-orbit and energy self-checks, old-vs-new trajectory (1e-9), Aim solver, seeded RNG |
| `demo.spec.js` | The page in a browser: launching by real pointer drags, touch, wheel, keyboard, Monte Carlo, collisions, debris, effects, readouts, layout, resize, iframe, hidden tab, context loss, reduced motion, determinism, memory |
| `shots.spec.js` | Screenshots of the new page and of the old page into `shots/` for a visual review, in every engine (`firefox-…` and `webkit-…` files; no prefix = Chromium) |
| `perf.spec.js` | Frame time and script time per frame, old page vs new page, 100 and 400 asteroids (`DEMO_PERF=1`) |
| `fixtures/old_asteroid_demo.html` | The page as it was before the remake (reference for the comparisons) |

## Run

```bash
cd tests/demo
npm install                      # @playwright/test
npx playwright install           # chromium, firefox, webkit
npx playwright test              # all three browsers
npx playwright test --project=chromium
npm run shots                    # screenshots -> shots/
npm run perf                     # perf numbers -> results/perf.json
```

Playwright starts `python3 -m http.server` on port 4731 (set `DEMO_PORT` to change) for the run and stops it
afterwards. One test also opens the page from `file://`. The only network request is the pinned three.js file;
it is fetched once per worker and replayed from memory, except in the test that checks the real CDN file
against the integrity hash.

To keep the browsers off the internal disk, set `PLAYWRIGHT_BROWSERS_PATH=/some/folder` for both the install and the run.

The Chromium project runs the full browser in headless mode (`channel: 'chromium'`), so it draws on the real GPU. The
lighter headless shell draws in software and logs a "GPU stall due to ReadPixels" warning for its own frame copies,
which fails the no-console-warnings check although the page never reads pixels back.

### What is skipped where

Skipped checks, and why:

| Check | Skipped in | Reason |
|---|---|---|
| C4 real touch input (raw multi-touch) | Firefox, WebKit | Playwright can only inject raw multi-touch through the Chromium DevTools protocol. "C4 touch…" covers the same gestures in every engine with synthetic pointer events. |
| PERF (5 tests) | all, unless `DEMO_PERF=1` | They measure frame times and are run on their own (`npm run perf`, Chromium). |

### Without Playwright's own browsers (macOS)

If the Playwright browsers are not installed, the Chromium project can drive an installed Chromium-family
browser over the DevTools protocol:

```bash
./cdp-browser.sh start "Brave Browser"        # or "Google Chrome", "Microsoft Edge", "Chromium"
DEMO_CDP=http://127.0.0.1:9333 npx playwright test --project=chromium
./cdp-browser.sh stop
```

This mode runs with one worker (two clients on one browser reset each other's media emulation).

## Test hooks in the page

- `?seed=N` seeds all randomness (Monte Carlo, hues, debris, particles, shake, stars).
- `?paused=1` starts frozen at day 0.
- `window.__sim` (frozen object): read-only state (`day`, `counts`, `asteroids`, `lastLaunch`, `camera`, `fx`,
  `renderInfo`, `hash()`, …) and the methods the tests use: `launch(x,y,z,vx,vy,vz)` in SI units,
  `spawnBatch(list, batch)`, `monteCarlo(n)`, `clear()`, `step(nSubsteps)`, `setPaused(bool)`, `project(x,y,z)`.
