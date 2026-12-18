import test from "node:test";
import assert from "node:assert/strict";
import {
  pxPerMmFromCard, handSizeCm, straightness, jointFlexionDeg, pipFlexionDeg,
  palmPitchDeg, median, KNUCKLE_WIDTH_FACTOR, WRIST_CREASE_OFFSET_MM,
} from "../src/measure.js";

// A flat, straight synthetic hand in pixels: wrist at (0,0), middle finger up the -y axis.
function flatHand(scale = 1) {
  const pts = Array.from({ length: 21 }, () => ({ x: 0, y: 0 }));
  pts[0] = { x: 0, y: 0 };
  pts[9] = { x: 0, y: -100 * scale };
  pts[10] = { x: 0, y: -140 * scale };
  pts[11] = { x: 0, y: -165 * scale };
  pts[12] = { x: 0, y: -185 * scale };
  pts[5] = { x: -35 * scale, y: -95 * scale };
  pts[17] = { x: 35 * scale, y: -85 * scale };
  return pts;
}

test("card calibration gives pixels per mm", () => {
  assert.ok(Math.abs(pxPerMmFromCard({ x: 0, y: 0 }, { x: 856, y: 0 }) - 10) < 1e-9);
  assert.throws(() => pxPerMmFromCard({ x: 1, y: 1 }, { x: 1, y: 1 }));
});

test("hand size from landmarks and scale", () => {
  const pts = flatHand();
  const { lengthCm, widthCm } = handSizeCm(pts, 1); // 1 px per mm
  assert.ok(Math.abs(lengthCm - (185 + WRIST_CREASE_OFFSET_MM) / 10) < 1e-9);
  const knuckles = Math.hypot(70, 10);
  assert.ok(Math.abs(widthCm - (knuckles * KNUCKLE_WIDTH_FACTOR) / 10) < 1e-9);
});

test("hand size is independent of camera distance once calibrated", () => {
  const a = handSizeCm(flatHand(1), 1);
  const b = handSizeCm(flatHand(2.5), 2.5);
  assert.ok(Math.abs(a.lengthCm - b.lengthCm) < 1e-9);
  assert.ok(Math.abs(a.widthCm - b.widthCm) < 1e-9);
});

test("straightness is 1 for a straight finger and drops when bent", () => {
  const pts = flatHand();
  assert.ok(Math.abs(straightness(pts) - 1) < 1e-9);
  pts[11] = { x: 30, y: -150 };
  assert.ok(straightness(pts) < 0.95);
});

test("joint flexion: straight is 0, right angle is 90", () => {
  const a = { x: 0, y: 0, z: 0 }, b = { x: 1, y: 0, z: 0 };
  assert.ok(Math.abs(jointFlexionDeg(a, b, { x: 2, y: 0, z: 0 })) < 1e-9);
  assert.ok(Math.abs(jointFlexionDeg(a, b, { x: 1, y: 1, z: 0 }) - 90) < 1e-9);
});

test("PIP flexion averages index, middle and ring", () => {
  const w = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
  for (const [m, p, d] of [[5, 6, 7], [9, 10, 11], [13, 14, 15]]) {
    w[m] = { x: 0, y: 0, z: 0 }; w[p] = { x: 1, y: 0, z: 0 }; w[d] = { x: 1, y: 1, z: 0 };
  }
  assert.ok(Math.abs(pipFlexionDeg(w) - 90) < 1e-9);
});

test("palm pitch is measured above horizontal for either facing direction", () => {
  const pts = Array.from({ length: 21 }, () => ({ x: 0, y: 0 }));
  pts[0] = { x: 0, y: 100 }; pts[9] = { x: 100, y: 0 };
  assert.ok(Math.abs(palmPitchDeg(pts) - 45) < 1e-9);
  pts[9] = { x: -100, y: 0 };
  assert.ok(Math.abs(palmPitchDeg(pts) - 45) < 1e-9);
});

test("median", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.ok(Number.isNaN(median([])));
});
