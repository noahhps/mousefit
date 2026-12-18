// Mouse scoring. Pure functions: no DOM, no camera.
//
// Mouse record (see data/mice.json and README "Data schema"):
//   { id, name, brand, length_mm, width_mm, height_mm, weight_g,
//     shape: "symmetrical" | "ergonomic", wireless: boolean, sensor,
//     hump: "back" | "center" | "front" | null, price_usd: number | null,
//     eloshapes_slug: string | null, grip_width_mm?: number | null }
//
// Width targets are compared with the GRIP width (where the thumb and ring/pinky
// actually touch), not the maximum width. When a record has no grip width we
// estimate it from the maximum width.

export const WEIGHTS = { length: 0.4, width: 0.2, height: 0.2, weight: 0.1, prefs: 0.1 };

// Tolerances: how far outside the target range (mm / g) a value can be before
// its component score drops to zero.
export const TOLERANCE = { length: 15, width: 12, height: 6, weight: 40 };

export const GRIP_WIDTH_FROM_MAX = 0.92;
export const gripWidth = (m) => m.grip_width_mm ?? m.width_mm * GRIP_WIDTH_FROM_MAX;

// Length ratios = mouse length / hand length. The original brief proposed
// palm 0.90-1.00, relaxed claw 0.80-0.90, claw 0.75-0.85, fingertip 0.60-0.70,
// but that asks for 170-190 mm palm mice and 140-160 mm claw mice for a 19 cm
// hand, while real mice are about 110-135 mm long. These ratios keep the same
// ordering and put a 19 cm hand at: palm 125-137, relaxed claw 120-129,
// claw 114-125, fingertip 106-118 mm.
export const GRIP_PROFILES = {
  palm: {
    lengthRatio: [0.66, 0.72],
    widthRatio: [0.55, 0.65],
    heightMm: [40, 45],
    humps: ["center", "back"],
    idealWeight: 95,
    shapeFit: { ergonomic: 1, symmetrical: 0.75 },
    blurb: "long, wide and tall",
  },
  relaxed_claw: {
    lengthRatio: [0.63, 0.68],
    widthRatio: [0.54, 0.64],
    heightMm: [38, 42],
    humps: ["center", "back"],
    idealWeight: 75,
    shapeFit: { ergonomic: 1, symmetrical: 1 },
    blurb: "medium length with a moderate hump",
  },
  claw: {
    lengthRatio: [0.6, 0.66],
    widthRatio: [0.53, 0.63],
    heightMm: [38, 42],
    humps: ["back"],
    idealWeight: 70,
    shapeFit: { symmetrical: 1, ergonomic: 0.6 },
    blurb: "short with a high rear hump",
  },
  fingertip: {
    lengthRatio: [0.56, 0.62],
    widthRatio: [0.52, 0.62],
    heightMm: [34, 38],
    humps: ["center", "front"],
    idealWeight: 60,
    shapeFit: { symmetrical: 1, ergonomic: 0.6 },
    blurb: "short, low, flat and light",
  },
};

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const round = (x) => Math.round(x);

// Score 1 inside [lo, hi], falling linearly to 0 at `tol` outside it.
export function rangeScore(value, [lo, hi], tol) {
  if (value >= lo && value <= hi) return 1;
  const gap = value < lo ? lo - value : value - hi;
  return Math.max(0, 1 - gap / tol);
}

// Build the target ranges for one user. `current` is the user's current mouse
// record (or null) and `complaints` a list like ["too_long", "too_low"].
export function computeTargets({ handLengthCm, handWidthCm, grip, aim = "wrist", current = null, complaints = [] }) {
  const p = GRIP_PROFILES[grip];
  if (!p) throw new Error(`Unknown grip: ${grip}`);
  const lenMm = handLengthCm * 10;
  const widMm = handWidthCm * 10;
  // Taller hands suit slightly taller mice; keep the effect small.
  const hScale = clamp(handLengthCm / 18.5, 0.92, 1.08);

  const t = {
    grip,
    length: [lenMm * p.lengthRatio[0], lenMm * p.lengthRatio[1]],
    width: [widMm * p.widthRatio[0], widMm * p.widthRatio[1]],
    height: [p.heightMm[0] * hScale, p.heightMm[1] * hScale],
    humps: p.humps,
    idealWeight: p.idealWeight + (aim === "fingers" ? -5 : aim === "arm" ? 5 : 0),
  };

  if (current) {
    const shift = (key, value, tooBig, tooSmall) => {
      let [lo, hi] = t[key];
      if (complaints.includes(tooBig)) {
        hi = Math.min(hi, value - 3);
        lo = Math.min(lo, hi - 8);
      }
      if (complaints.includes(tooSmall)) {
        lo = Math.max(lo, value + 3);
        hi = Math.max(hi, lo + 8);
      }
      t[key] = [lo, hi];
    };
    shift("length", current.length_mm, "too_long", "too_short");
    shift("width", gripWidth(current), "too_wide", "too_narrow");
    shift("height", current.height_mm, "too_high", "too_low");
    if (complaints.includes("too_heavy")) t.idealWeight = Math.min(t.idealWeight, current.weight_g - 10);
  }
  return t;
}

// Similarity of two mice's dimensions, 0..1.
export function similarity(a, b) {
  const d =
    (Math.abs(a.length_mm - b.length_mm) / TOLERANCE.length +
      Math.abs(gripWidth(a) - gripWidth(b)) / TOLERANCE.width +
      Math.abs(a.height_mm - b.height_mm) / TOLERANCE.height) /
    3;
  return Math.max(0, 1 - d);
}

// Returns { score (0-100), parts: {length,width,height,weight,prefs} each 0..1 }.
export function scoreMouse(mouse, targets, { likedCurrent = null } = {}) {
  const p = GRIP_PROFILES[targets.grip];
  const heightOnly = rangeScore(mouse.height_mm, targets.height, TOLERANCE.height);
  const humpScore = mouse.hump ? (targets.humps.includes(mouse.hump) ? 1 : 0.4) : null;

  const parts = {
    length: rangeScore(mouse.length_mm, targets.length, TOLERANCE.length),
    width: rangeScore(gripWidth(mouse), targets.width, TOLERANCE.width),
    height: humpScore === null ? heightOnly : 0.7 * heightOnly + 0.3 * humpScore,
    weight:
      mouse.weight_g <= targets.idealWeight
        ? 1
        : Math.max(0, 1 - (mouse.weight_g - targets.idealWeight) / TOLERANCE.weight),
    prefs: p.shapeFit[mouse.shape] ?? 0.5,
  };

  let base = Object.entries(WEIGHTS).reduce((s, [k, w]) => s + w * parts[k], 0);
  let sim = null;
  if (likedCurrent) {
    sim = similarity(mouse, likedCurrent);
    base = 0.85 * base + 0.15 * sim;
  }
  return { score: Math.round(base * 1000) / 10, parts, similarity: sim };
}

// Hard filters from the user's stated constraints.
export function passesFilters(mouse, prefs = {}) {
  if (prefs.maxWeight && mouse.weight_g > prefs.maxWeight) return false;
  if (prefs.connection === "wireless" && !mouse.wireless) return false;
  if (prefs.connection === "wired" && mouse.wireless) return false;
  if (prefs.shape && prefs.shape !== "any" && mouse.shape !== prefs.shape) return false;
  if (prefs.budget && mouse.price_usd != null && mouse.price_usd > prefs.budget) return false;
  return true;
}

const HUMP_WORDS = { back: "rear", center: "centred", front: "forward" };
const fmtRange = ([lo, hi]) => `${round(lo)}–${round(hi)} mm`;

// One-sentence reason built from the strongest and weakest parts of the score.
export function reasonFor(mouse, result, targets) {
  const { parts } = result;
  const bits = [];
  if (parts.length === 1) bits.push(`its ${mouse.length_mm} mm length sits in your ${fmtRange(targets.length)} target`);
  else {
    const short = mouse.length_mm < targets.length[0];
    const gap = short ? targets.length[0] - mouse.length_mm : mouse.length_mm - targets.length[1];
    const amount = gap <= 8 ? "a little" : "well";
    bits.push(`it runs ${amount} ${short ? "shorter" : "longer"} (${mouse.length_mm} mm) than your ${fmtRange(targets.length)} target`);
  }
  if (mouse.hump && targets.humps.includes(mouse.hump)) bits.push(`its ${HUMP_WORDS[mouse.hump]} hump suits the grip`);
  else if (parts.width === 1) bits.push(`its ${Math.round(gripWidth(mouse))} mm grip width fits your hand`);
  if (mouse.weight_g <= targets.idealWeight) bits.push(`${mouse.weight_g} g keeps it light`);
  else bits.push(`it is on the heavy side at ${mouse.weight_g} g`);
  if (result.similarity != null && result.similarity > 0.8) bits.push("it is close in size to the mouse you like");

  const s = bits.length > 1 ? `${bits.slice(0, -1).join(", ")} and ${bits.at(-1)}` : bits[0];
  return s.charAt(0).toUpperCase() + s.slice(1) + ".";
}

// Full pipeline. Returns the top `n` mice with score, parts and reason.
export function recommend(mice, profile, n = 5) {
  const current = profile.currentMouseId ? mice.find((m) => m.id === profile.currentMouseId) ?? null : null;
  const targets = computeTargets({
    handLengthCm: profile.handLengthCm,
    handWidthCm: profile.handWidthCm,
    grip: profile.grip,
    aim: profile.aim,
    current,
    complaints: profile.complaints ?? [],
  });
  const likedCurrent = current && profile.likesCurrent ? current : null;

  const ranked = mice
    .filter((m) => m !== current && passesFilters(m, profile.prefs))
    .map((m) => {
      const r = scoreMouse(m, targets, { likedCurrent });
      return { mouse: m, ...r, reason: reasonFor(m, r, targets) };
    })
    .sort((a, b) => b.score - a.score);
  return { targets, current, results: ranked.slice(0, n) };
}

// EloShapes compare page. Users overlay shapes there themselves; we only link to it.
// A per-mouse deep link needs EloShapes' own identifiers, which we don't have, so
// compareUrl returns null unless every record carries an `eloshapes_slug`.
export const ELOSHAPES_COMPARE = "https://www.eloshapes.com/mouse/compare";

export function compareUrl(mice, pattern = null, joiner = "-vs-") {
  const slugs = mice.map((m) => m.eloshapes_slug).filter(Boolean);
  if (!pattern || slugs.length < 2) return null;
  return pattern.replace("{slugs}", slugs.map(encodeURIComponent).join(joiner));
}
