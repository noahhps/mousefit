// Geometry on MediaPipe hand landmarks. Pure functions: no DOM, no camera.
//
// Landmark indices (MediaPipe Hands):
//   0 wrist | 1-4 thumb | 5-8 index (MCP, PIP, DIP, tip) | 9-12 middle
//   13-16 ring | 17-20 pinky

export const CARD_LONG_EDGE_MM = 85.6; // ISO/IEC 7810 ID-1 (credit card)

// Landmarks 5 and 17 sit at the centres of the index and pinky knuckles. The
// knuckle width used for mouse sizing runs across their outer edges, which is
// roughly a quarter wider. Heuristic; users can correct the number afterwards.
export const KNUCKLE_WIDTH_FACTOR = 1.25;

// Landmark 0 sits a little above the wrist crease. Small fixed offset.
export const WRIST_CREASE_OFFSET_MM = 5;

export function dist(a, b) {
  const dz = (a.z ?? 0) - (b.z ?? 0);
  return Math.hypot(a.x - b.x, a.y - b.y, dz);
}

// Normalised image landmarks -> pixel points (z dropped).
export function toPixels(landmarks, width, height) {
  return landmarks.map((p) => ({ x: p.x * width, y: p.y * height }));
}

export function pxPerMmFromCard(p1, p2, edgeMm = CARD_LONG_EDGE_MM) {
  const d = dist(p1, p2);
  if (d <= 0) throw new Error("Calibration points must differ");
  return d / edgeMm;
}

// pts: landmarks in pixels. Returns hand length and width in cm.
export function handSizeCm(pts, pxPerMm) {
  const lengthMm = dist(pts[0], pts[12]) / pxPerMm + WRIST_CREASE_OFFSET_MM;
  const widthMm = (dist(pts[5], pts[17]) * KNUCKLE_WIDTH_FACTOR) / pxPerMm;
  return { lengthCm: lengthMm / 10, widthCm: widthMm / 10 };
}

// How straight the middle finger + palm line is (1 = perfectly straight).
// Hand length only makes sense when the hand is laid flat with fingers together.
export function straightness(pts) {
  const chain = [0, 9, 10, 11, 12];
  let path = 0;
  for (let i = 1; i < chain.length; i++) path += dist(pts[chain[i - 1]], pts[chain[i]]);
  return dist(pts[0], pts[12]) / path;
}

function angleBetweenDeg(u, v) {
  const dot = u.x * v.x + u.y * v.y + (u.z ?? 0) * (v.z ?? 0);
  const nu = Math.hypot(u.x, u.y, u.z ?? 0);
  const nv = Math.hypot(v.x, v.y, v.z ?? 0);
  if (nu === 0 || nv === 0) return 0;
  const c = Math.min(1, Math.max(-1, dot / (nu * nv)));
  return (Math.acos(c) * 180) / Math.PI;
}

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: (a.z ?? 0) - (b.z ?? 0) });

// Flexion at one joint: 0 deg when the two bones are in line.
export function jointFlexionDeg(prox, joint, dist_) {
  return angleBetweenDeg(sub(joint, prox), sub(dist_, joint));
}

// Mean PIP flexion of index, middle and ring fingers. Use 3D world landmarks.
export function pipFlexionDeg(world) {
  const fingers = [
    [5, 6, 7],
    [9, 10, 11],
    [13, 14, 15],
  ];
  const angles = fingers.map(([a, b, c]) => jointFlexionDeg(world[a], world[b], world[c]));
  return angles.reduce((s, x) => s + x, 0) / angles.length;
}

// Side view: angle of the wrist -> middle-knuckle line above horizontal, in degrees.
// Image y grows downward, so "up" is negative y. Works for either facing direction.
export function palmPitchDeg(pts) {
  const dx = pts[9].x - pts[0].x;
  const dy = pts[0].y - pts[9].y;
  return (Math.atan2(dy, Math.abs(dx)) * 180) / Math.PI;
}

export function median(values) {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
