import test from "node:test";
import assert from "node:assert/strict";
import { robotsAllows, mapRecord } from "../scripts/fetch-eloshapes.mjs";

test("robots.txt: disallow, allow override and wildcard groups", () => {
  const txt = "User-agent: *\nDisallow: /api/\nAllow: /api/public\n\nUser-agent: BadBot\nDisallow: /";
  assert.equal(robotsAllows(txt, "/mouse/database"), true);
  assert.equal(robotsAllows(txt, "/api/mice"), false);
  assert.equal(robotsAllows(txt, "/api/public/mice"), true);
  assert.equal(robotsAllows("", "/anything"), true);
  assert.equal(robotsAllows("User-agent: *\nDisallow: /", "/mouse/database"), false);
});

test("mapRecord normalises an EloShapes-like record", () => {
  const m = mapRecord({
    name: "Razer Viper V3 Pro", brand: { name: "Razer" }, length: "127.1", width: 63.9, gripWidth: 58,
    height: 39.9, weight: 54, shape: "Symmetrical", connectivity: "Wireless 2.4GHz", humpPosition: "Back", slug: "razer-viper-v3-pro",
  });
  assert.equal(m.name, "Viper V3 Pro");
  assert.equal(m.brand, "Razer");
  assert.equal(m.length_mm, 127.1);
  assert.equal(m.grip_width_mm, 58);
  assert.equal(m.shape, "symmetrical");
  assert.equal(m.wireless, true);
  assert.equal(m.hump, "back");
  assert.equal(m.id, "razer-viper-v3-pro");
  assert.equal(m.eloshapes_slug, "razer-viper-v3-pro");
});
