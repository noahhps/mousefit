import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  rangeScore, computeTargets, scoreMouse, reasonFor, passesFilters, similarity, recommend, compareUrl, WEIGHTS,
} from "../src/scoring.js";

const mouse = (o) => ({
  id: "m", name: "M", brand: "B", length_mm: 120, width_mm: 60, height_mm: 38, weight_g: 55,
  shape: "symmetrical", wireless: true, sensor: "x", hump: "back", price_usd: 100, eloshapes_slug: null, ...o,
});

test("weights add up to 100%", () => {
  assert.ok(Math.abs(Object.values(WEIGHTS).reduce((a, b) => a + b, 0) - 1) < 1e-9);
});

test("rangeScore is 1 inside, linear outside, 0 past tolerance", () => {
  assert.equal(rangeScore(5, [0, 10], 10), 1);
  assert.equal(rangeScore(15, [0, 10], 10), 0.5);
  assert.equal(rangeScore(-30, [0, 10], 10), 0);
});

test("length targets follow the grip ratios", () => {
  const h = { handLengthCm: 19, handWidthCm: 9 };
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
  const expect = { palm: [125.4, 136.8], relaxed_claw: [119.7, 129.2], claw: [114, 125.4], fingertip: [106.4, 117.8] };
  for (const [grip, [lo, hi]] of Object.entries(expect)) {
    const [a, b] = computeTargets({ ...h, grip }).length;
    close(a, lo); close(b, hi);
  }
  // palm wants the longest mouse, fingertip the shortest
  assert.ok(expect.palm[1] > expect.relaxed_claw[1] && expect.relaxed_claw[1] > expect.claw[1] && expect.claw[1] > expect.fingertip[1]);
});

test("width target scales with knuckle width and is narrower for claw/fingertip", () => {
  const w = (grip, handWidthCm = 9) => computeTargets({ handLengthCm: 19, handWidthCm, grip }).width;
  assert.ok(Math.abs(w("palm")[0] - 49.5) < 1e-9);
  assert.ok(w("claw")[1] < w("palm")[1]);
  assert.ok(w("fingertip")[1] < w("claw")[1]);
  assert.ok(w("palm", 10)[0] > w("palm", 9)[0]);
});

test("fingertip: a short light low mouse beats a long heavy tall one", () => {
  const t = computeTargets({ handLengthCm: 18, handWidthCm: 8.5, grip: "fingertip" });
  const small = scoreMouse(mouse({ length_mm: 110, width_mm: 56, height_mm: 36, weight_g: 45, hump: "center" }), t);
  const big = scoreMouse(mouse({ length_mm: 130, width_mm: 75, height_mm: 43, weight_g: 110, shape: "ergonomic" }), t);
  assert.ok(small.score > big.score);
  assert.ok(small.score > 90, `got ${small.score}`);
});

test("palm: a long ergonomic mouse beats a tiny one for a big hand", () => {
  const t = computeTargets({ handLengthCm: 20, handWidthCm: 10, grip: "palm" });
  const big = scoreMouse(mouse({ length_mm: 128, width_mm: 68, height_mm: 44, weight_g: 63, shape: "ergonomic" }), t);
  const tiny = scoreMouse(mouse({ length_mm: 114, width_mm: 56, height_mm: 36 }), t);
  assert.ok(big.score > tiny.score);
});

test("claw prefers a rear hump over a front hump, all else equal", () => {
  const t = computeTargets({ handLengthCm: 19, handWidthCm: 9, grip: "claw" });
  assert.ok(scoreMouse(mouse({ hump: "back" }), t).score > scoreMouse(mouse({ hump: "front" }), t).score);
});

test("weight only costs points above the grip's ideal", () => {
  const t = computeTargets({ handLengthCm: 19, handWidthCm: 9, grip: "fingertip" });
  assert.equal(scoreMouse(mouse({ weight_g: 40 }), t).parts.weight, 1);
  assert.ok(scoreMouse(mouse({ weight_g: 80 }), t).parts.weight < 1);
});

test("component scores combine with the stated weights", () => {
  const t = computeTargets({ handLengthCm: 19, handWidthCm: 9, grip: "claw" });
  const r = scoreMouse(mouse({}), t);
  const expected = Object.entries(WEIGHTS).reduce((s, [k, w]) => s + w * r.parts[k], 0) * 100;
  assert.ok(Math.abs(r.score - expected) < 0.06);
});

test("width is judged on grip width, estimated from max width when missing", () => {
  const t = computeTargets({ handLengthCm: 19, handWidthCm: 9, grip: "palm" }); // 49.5-58.5 mm
  assert.equal(scoreMouse(mouse({ width_mm: 63.5 }), t).parts.width, 1); // ~58.4 grip
  assert.equal(scoreMouse(mouse({ width_mm: 80, grip_width_mm: 56 }), t).parts.width, 1);
});

test("hard filters", () => {
  assert.equal(passesFilters(mouse({ weight_g: 80 }), { maxWeight: 70 }), false);
  assert.equal(passesFilters(mouse({ wireless: false }), { connection: "wireless" }), false);
  assert.equal(passesFilters(mouse({ wireless: true }), { connection: "wired" }), false);
  assert.equal(passesFilters(mouse({ shape: "ergonomic" }), { shape: "symmetrical" }), false);
  assert.equal(passesFilters(mouse({ price_usd: 160 }), { budget: 100 }), false);
  assert.equal(passesFilters(mouse({ price_usd: null }), { budget: 100 }), true, "unknown price is kept");
  assert.equal(passesFilters(mouse({}), { shape: "any", connection: "any" }), true);
});

test("complaints about the current mouse move the targets", () => {
  const cur = mouse({ length_mm: 128, height_mm: 36, weight_g: 90 });
  const base = { handLengthCm: 19, handWidthCm: 9, grip: "relaxed_claw", current: cur };
  const t = computeTargets({ ...base, complaints: ["too_long", "too_low", "too_heavy"] });
  assert.ok(t.length[1] <= 125);
  assert.ok(t.height[0] >= 39);
  assert.ok(t.idealWeight <= 80);
});

test("a liked current mouse boosts similar shapes", () => {
  const liked = mouse({ length_mm: 125, width_mm: 63.5, height_mm: 40 });
  assert.equal(similarity(liked, liked), 1);
  const t = computeTargets({ handLengthCm: 19, handWidthCm: 9, grip: "claw" });
  const twin = mouse({ length_mm: 125, width_mm: 63.5, height_mm: 40 });
  const without = scoreMouse(twin, t).score;
  const withBoost = scoreMouse(twin, t, { likedCurrent: liked }).score;
  assert.ok(withBoost >= without);
});

test("recommend returns the top 5, excludes the current mouse, and every result has a reason", () => {
  const { mice } = JSON.parse(readFileSync(new URL("../data/mice.json", import.meta.url)));
  const out = recommend(mice, {
    handLengthCm: 19, handWidthCm: 9, grip: "claw", aim: "wrist",
    currentMouseId: mice[0].id, likesCurrent: true, prefs: { maxWeight: 80, connection: "wireless" },
  });
  assert.equal(out.results.length, 5);
  assert.ok(out.results.every((r) => r.mouse.id !== mice[0].id));
  assert.ok(out.results.every((r) => r.mouse.weight_g <= 80 && r.mouse.wireless));
  assert.ok(out.results.every((r) => /\.$/.test(r.reason)));
  for (let i = 1; i < out.results.length; i++) assert.ok(out.results[i - 1].score >= out.results[i].score);
});

test("reason wording reflects how far off the length is", () => {
  const t = computeTargets({ handLengthCm: 19, handWidthCm: 9, grip: "claw" }); // 114-125
  const near = scoreMouse(mouse({ length_mm: 128 }), t);
  const far = scoreMouse(mouse({ length_mm: 140 }), t);
  assert.match(reasonFor(mouse({ length_mm: 128 }), near, t), /a little longer/);
  assert.match(reasonFor(mouse({ length_mm: 140 }), far, t), /well longer/);
});

test("compare link needs two EloShapes slugs", () => {
  assert.equal(compareUrl([mouse({ eloshapes_slug: "a" }), mouse({ eloshapes_slug: "b" })]), null, "no pattern, no link");
  assert.equal(compareUrl([mouse({ eloshapes_slug: "a" })], "https://x/{slugs}"), null);
  assert.equal(compareUrl([mouse({ eloshapes_slug: "a" }), mouse({ eloshapes_slug: "b" })], "https://x/{slugs}", "-vs-"), "https://x/a-vs-b");
});
