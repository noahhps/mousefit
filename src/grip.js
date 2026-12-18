// Grip classification. Pure functions: no DOM, no camera.

export const GRIPS = ["palm", "relaxed_claw", "claw", "fingertip"];

export const GRIP_LABELS = {
  palm: "Palm",
  relaxed_claw: "Relaxed claw",
  claw: "Claw",
  fingertip: "Fingertip",
};

// palmContact: "none" | "back" | "full"
// fingers:     "flat" | "arched"
export function classifyGrip({ palmContact, fingers }) {
  if (!["none", "back", "full"].includes(palmContact)) {
    throw new Error(`palmContact must be none, back or full (got ${palmContact})`);
  }
  if (!["flat", "arched"].includes(fingers)) {
    throw new Error(`fingers must be flat or arched (got ${fingers})`);
  }

  if (palmContact === "none") {
    return {
      grip: "fingertip",
      explanation: "Your palm doesn't touch the mouse, so only your fingertips control it: fingertip grip.",
    };
  }
  if (palmContact === "back") {
    return fingers === "arched"
      ? {
          grip: "claw",
          explanation: "Your palm rests only on the back of the mouse and your knuckles are raised: claw grip.",
        }
      : {
          grip: "relaxed_claw",
          explanation: "Your palm rests on the back of the mouse with fairly flat fingers: relaxed claw.",
        };
  }
  // full palm contact
  return fingers === "flat"
    ? {
        grip: "palm",
        explanation: "Your whole palm lies on the mouse and your fingers are flat: palm grip.",
      }
    : {
        // Not covered by the four basic rules: full palm but arched fingers.
        grip: "relaxed_claw",
        explanation:
          "Your palm lies on the mouse but your fingers arch, which sits between palm and claw: relaxed claw.",
      };
}

// Finger arch from the PIP flexion angle (degrees, 0 = straight finger).
// Between the two thresholds the call is uncertain and we lean on the nearer one.
export const ARCH_THRESHOLD_DEG = 45;

export function fingersFromFlexion(pipFlexionDeg) {
  return pipFlexionDeg >= ARCH_THRESHOLD_DEG ? "arched" : "flat";
}

// Palm contact from the side-view palm pitch: angle (deg) of the wrist -> middle-knuckle
// line above horizontal. A palm lying on the mouse follows the mouse's back slope (shallow);
// a claw lifts the palm; fingertip raises it further. This is a heuristic the user confirms.
export const PALM_PITCH_BACK_DEG = 22;
export const PALM_PITCH_NONE_DEG = 38;

export function palmContactFromPitch(pitchDeg) {
  if (pitchDeg >= PALM_PITCH_NONE_DEG) return "none";
  if (pitchDeg >= PALM_PITCH_BACK_DEG) return "back";
  return "full";
}
