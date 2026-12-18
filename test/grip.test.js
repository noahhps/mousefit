import test from "node:test";
import assert from "node:assert/strict";
import { classifyGrip, fingersFromFlexion, palmContactFromPitch } from "../src/grip.js";

test("palm doesn't touch -> fingertip, whatever the fingers do", () => {
  assert.equal(classifyGrip({ palmContact: "none", fingers: "flat" }).grip, "fingertip");
  assert.equal(classifyGrip({ palmContact: "none", fingers: "arched" }).grip, "fingertip");
});

test("back of palm + arched -> claw", () => {
  assert.equal(classifyGrip({ palmContact: "back", fingers: "arched" }).grip, "claw");
});

test("back of palm + flat -> relaxed claw", () => {
  assert.equal(classifyGrip({ palmContact: "back", fingers: "flat" }).grip, "relaxed_claw");
});

test("full palm + flat -> palm", () => {
  assert.equal(classifyGrip({ palmContact: "full", fingers: "flat" }).grip, "palm");
});

test("full palm + arched (outside the four rules) -> relaxed claw", () => {
  assert.equal(classifyGrip({ palmContact: "full", fingers: "arched" }).grip, "relaxed_claw");
});

test("every classification carries a one-line explanation", () => {
  for (const palmContact of ["none", "back", "full"])
    for (const fingers of ["flat", "arched"]) {
      const { explanation } = classifyGrip({ palmContact, fingers });
      assert.ok(explanation.length > 10 && !explanation.includes("\n"));
    }
});

test("rejects unknown inputs", () => {
  assert.throws(() => classifyGrip({ palmContact: "some", fingers: "flat" }));
  assert.throws(() => classifyGrip({ palmContact: "full", fingers: "bent" }));
});

test("camera heuristics map angles to answers", () => {
  assert.equal(fingersFromFlexion(10), "flat");
  assert.equal(fingersFromFlexion(70), "arched");
  assert.equal(palmContactFromPitch(10), "full");
  assert.equal(palmContactFromPitch(30), "back");
  assert.equal(palmContactFromPitch(50), "none");
});
