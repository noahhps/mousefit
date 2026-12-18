# MouseFit

A web page that uses your camera to measure your hand and read your grip, then
recommends gaming mice from the [EloShapes](https://www.eloshapes.com) database.

Everything runs in the browser. Video never leaves your device: hand tracking is
[MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker)
running locally on the page.

## Run it

```bash
npm start            # serves the page on http://localhost:8000
npm test             # unit tests (Node's built-in test runner, no install needed)
npm install && npm run fetch-data   # optional: pull the full EloShapes database
```

The camera API only works in a secure context. `localhost` counts; to use a phone
as the camera, serve the folder over HTTPS (any static host works, e.g. GitHub Pages).

## How it works

### 1 · Hand size (camera looking down)
1. Lay your hand flat, fingers together, with a credit/ID card beside it.
2. Click the two ends of the card's long edge. That edge is 85.6 mm (ISO/IEC 7810 ID-1),
   which gives the pixels-per-millimetre scale.
3. **Measure** takes 30 frames and uses the median:
   - **length** = wrist landmark → middle fingertip, plus 5 mm to reach the wrist crease;
   - **width** = index-knuckle → pinky-knuckle landmark distance × 1.25 (landmarks
     sit at knuckle centres; the 1.25 adds the outer edges).
   Frames where the middle finger isn't straight are dropped.

The numbers stay editable, and you can skip the camera and type them in.
Accuracy depends on the card and hand being in the same plane and the camera
looking straight down.

### 2 · Grip (camera at desk height, side view, holding your mouse)
- **Fingers flat vs arched** from the mean PIP-joint bend of the index, middle
  and ring fingers (3D world landmarks): 45° or more is arched.
- **Palm contact** is estimated from the palm angle (wrist → middle knuckle above
  horizontal): under 22° full, 22–38° back edge only, over 38° none. This is the
  weaker of the two signals, so the page pre-fills the answer and asks you to confirm it.

Classification rules (`src/grip.js`):

| Palm touches | Fingers | Grip |
|---|---|---|
| no | any | fingertip |
| back edge only | arched | claw |
| back edge only | flat | relaxed claw |
| fully | flat | palm |
| fully | arched | relaxed claw (not covered by the basic rules) |

The page shows the grip with a one-line explanation and lets you override it.

### 3 · Questions
Aim style (arm / wrist / fingers), current mouse (liked or not, and what feels wrong),
max weight, wired/wireless, shape, and budget.

### 4 · Scoring (`src/scoring.js`)
Each component scores 1 inside its target range and falls linearly to 0 at a tolerance
outside it (length 15 mm, grip width 12 mm, height 6 mm, weight 40 g over ideal).

| Component | Weight | Target |
|---|---|---|
| Length | 40% | hand length × grip ratio |
| Grip width | 20% | knuckle width × grip ratio |
| Height + hump | 20% | grip height range (70%) and hump position (30%, when known) |
| Weight | 10% | under the grip's ideal weight (−5 g for finger aimers, +5 g for arm aimers) |
| Preferences | 10% | grip shape fit (palm likes ergonomic, claw/fingertip symmetrical) |

| Grip | Length ratio | Width ratio | Height | Preferred hump | Ideal weight |
|---|---|---|---|---|---|
| Palm | 0.66–0.72 | 0.55–0.65 | 40–45 mm | centre/rear | ≤ 95 g |
| Relaxed claw | 0.63–0.68 | 0.54–0.64 | 38–42 mm | centre/rear | ≤ 75 g |
| Claw | 0.60–0.66 | 0.53–0.63 | 38–42 mm | rear | ≤ 70 g |
| Fingertip | 0.56–0.62 | 0.52–0.62 | 34–38 mm | centre/front | ≤ 60 g |

Height ranges scale slightly with hand length. The user's must-haves are hard filters
(a mouse with an unknown price is kept). Complaints about the current mouse move the
targets (for example "too long" caps length below it). A current mouse you like adds a
similarity term (15% of the final score), and the current mouse itself is never recommended.

**Where this differs from the original brief, and why:**
- *Length ratios.* The brief proposed palm 0.90–1.00, relaxed claw 0.80–0.90, claw
  0.75–0.85, fingertip 0.60–0.70. For a 19 cm hand that means 171–190 mm palm mice and
  143–162 mm claw mice, but real mice are about 110–135 mm long, so nearly every mouse
  missed the 40%-weight length target. The ratios above keep the same order and give
  palm 125–137, relaxed claw 120–129, claw 114–125, fingertip 106–118 mm for a 19 cm hand.
- *Width.* The 0.55–0.65 × knuckle-width range (≈ 50–58 mm) is compared with the
  mouse's **grip width**, not its maximum width (60–70 mm for most mice). EloShapes
  reports grip width; when a record lacks it, it is estimated as 92% of max width.

All of these numbers are constants at the top of `src/scoring.js`.

## Data

`data/mice.json` ships with a **seed list of 29 popular mice** typed in by hand from
manufacturer specs. Dimensions are approximate; hump positions and prices are rough;
there are no EloShapes slugs, so compare links fall back to the database page.
`npm run fetch-data` replaces it with the real EloShapes data.

### `npm run fetch-data` (`scripts/fetch-eloshapes.mjs`)
1. Checks `robots.txt` and stops if the database page or data endpoint is disallowed.
2. Loads `/mouse/database` once in headless Chromium (Playwright) and records every
   JSON response, picking the one that holds the mouse list.
3. If there is no JSON endpoint, scrapes the rendered table instead.
4. Prints the source field names and a sample record so you can check the mapping,
   maps them to the schema below, and saves the raw response to `data/raw/`.
5. Waits 3 s between requests, and won't refetch for 7 days unless you pass `--force`.
6. Records the site's compare-link format in `data/eloshapes-meta.json`.

The endpoint, field names and compare-URL format have **not been checked against
the live site yet** (it was unreachable from where this was built). If the mapping
misses fields, adjust `FIELD_CANDIDATES` in the script.

### Schema (`data/mice.json`)
```jsonc
{
  "source": "seed" | "eloshapes",
  "fetched_at": "ISO date" | null,
  "mice": [{
    "id": "razer-viper-v3-pro",
    "name": "Viper V3 Pro",
    "brand": "Razer",
    "length_mm": 127.1,
    "width_mm": 63.9,            // max width
    "grip_width_mm": 58 | null,  // optional; estimated from width_mm when missing
    "height_mm": 39.9,
    "weight_g": 54,
    "shape": "symmetrical" | "ergonomic",
    "wireless": true,
    "sensor": "Focus Pro 35K Gen-2",
    "hump": "back" | "center" | "front" | null,
    "price_usd": 159 | null,
    "eloshapes_slug": "…" | null  // used for compare links
  }]
}
```

## Layout

```
index.html            page
css/style.css
src/grip.js           grip classifier and camera heuristics (pure)
src/measure.js        landmark geometry: scale, hand size, joint angles (pure)
src/scoring.js        targets, scoring, filters, reasons, compare links (pure)
src/app.js            camera, MediaPipe, UI wiring
scripts/serve.mjs     static dev server
scripts/fetch-eloshapes.mjs
data/mice.json        mouse data (seed until fetched)
test/                 node:test unit tests
```

## Limitations
- Camera measurements are only as good as the calibration: card and hand in the same
  plane, camera square to the desk. Check the numbers against a ruler once.
- The palm-contact estimate is a heuristic; the finger-arch reading is more reliable.
- MediaPipe loads from jsDelivr and its model from Google Cloud Storage on first use.
