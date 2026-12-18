// Page wiring: camera, MediaPipe hand landmarks, steps and results.
import { classifyGrip, fingersFromFlexion, palmContactFromPitch, GRIP_LABELS } from "./grip.js";
import { toPixels, pxPerMmFromCard, handSizeCm, straightness, pipFlexionDeg, palmPitchDeg, median } from "./measure.js";
import { recommend, compareUrl, GRIP_PROFILES, DEFAULT_COMPARE_PATTERN, DEFAULT_COMPARE_JOINER } from "./scoring.js";

const MP_VERSION = "1.4.0";
const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const SAMPLE_FRAMES = 30;
const SAMPLE_TIMEOUT_MS = 10000;
const MIN_STRAIGHTNESS = 0.97;

const $ = (id) => document.getElementById(id);
const video = $("video");
const canvas = $("overlay");
const ctx = canvas.getContext("2d");

const state = {
  stream: null,
  landmarker: null,
  calib: [], // up to two points in video pixels
  pxPerMm: null,
  last: null, // last landmark result
  collector: null,
  mice: [],
  meta: null,
  dataSource: null,
};

// ---------- data ----------
async function loadData() {
  const res = await fetch("data/mice.json");
  const json = await res.json();
  state.mice = json.mice;
  state.dataSource = json;
  try {
    const m = await fetch("data/eloshapes-meta.json");
    if (m.ok) state.meta = await m.json();
  } catch {
    /* optional file */
  }
  const sel = $("current-mouse");
  for (const m of [...state.mice].sort((a, b) => `${a.brand} ${a.name}`.localeCompare(`${b.brand} ${b.name}`))) {
    sel.add(new Option(`${m.brand} ${m.name}`, m.id));
  }
}

// ---------- steps ----------
function showStep(name) {
  for (const s of document.querySelectorAll(".step")) s.hidden = s.id !== `step-${name}`;
  for (const li of document.querySelectorAll("#stepper li")) li.classList.toggle("active", li.dataset.step === name);
  $("stage").hidden = !(name === "measure" || name === "grip");
}
document.querySelectorAll("[data-next]").forEach((b) => b.addEventListener("click", () => showStep(b.dataset.next)));

// ---------- camera ----------
async function loadLandmarker() {
  if (state.landmarker) return state.landmarker;
  setStatus("cam-status", "Loading hand-tracking model…");
  const { FilesetResolver, HandLandmarker } = await import(`${MP_BASE}/vision_bundle.mjs`);
  const fileset = await FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: "VIDEO",
    numHands: 1,
  });
  try {
    state.landmarker = await HandLandmarker.createFromOptions(fileset, opts("GPU"));
  } catch {
    state.landmarker = await HandLandmarker.createFromOptions(fileset, opts("CPU"));
  }
  return state.landmarker;
}

async function startCamera(deviceId) {
  if (state.stream) state.stream.getTracks().forEach((t) => t.stop());
  const constraints = {
    video: deviceId ? { deviceId: { exact: deviceId }, width: 1280, height: 720 } : { width: 1280, height: 720 },
    audio: false,
  };
  state.stream = await navigator.mediaDevices.getUserMedia(constraints);
  video.srcObject = state.stream;
  await video.play();
  $("placeholder").hidden = true;
  await populateCameras();
}

async function populateCameras() {
  const sel = $("cam-select");
  const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
  if (cams.length < 2) return;
  const current = state.stream?.getVideoTracks()[0]?.getSettings().deviceId;
  sel.innerHTML = "";
  cams.forEach((c, i) => sel.add(new Option(c.label || `Camera ${i + 1}`, c.deviceId, false, c.deviceId === current)));
  sel.hidden = false;
}

$("cam-select").addEventListener("change", (e) => startCamera(e.target.value).catch(camError));

$("cam-start").addEventListener("click", async () => {
  $("cam-start").disabled = true;
  try {
    await startCamera();
    await loadLandmarker();
    setStatus("cam-status", "Tracking. Video stays on this device.");
    requestAnimationFrame(loop);
  } catch (err) {
    camError(err);
  }
});

function camError(err) {
  console.error(err);
  $("cam-start").disabled = false;
  setStatus("cam-status", `Camera or model unavailable (${err.message}). You can type your measurements instead.`);
}

let lastVideoTime = -1;
function loop() {
  if (video.readyState >= 2 && state.landmarker) {
    if (canvas.width !== video.videoWidth) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
    }
    if (video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      state.last = state.landmarker.detectForVideo(video, performance.now());
      if (state.collector) state.collector.onFrame(state.last);
    }
    draw();
  }
  requestAnimationFrame(loop);
}

const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const lm = state.last?.landmarks?.[0];
  if (lm) {
    const pts = toPixels(lm, canvas.width, canvas.height);
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(79,140,255,0.9)";
    for (const [a, b] of BONES) {
      ctx.beginPath();
      ctx.moveTo(pts[a].x, pts[a].y);
      ctx.lineTo(pts[b].x, pts[b].y);
      ctx.stroke();
    }
    ctx.fillStyle = "#fff";
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.fillStyle = "#f2b84b";
  ctx.strokeStyle = "#f2b84b";
  for (const p of state.calib) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
    ctx.fill();
  }
  if (state.calib.length === 2) {
    ctx.beginPath();
    ctx.moveTo(state.calib[0].x, state.calib[0].y);
    ctx.lineTo(state.calib[1].x, state.calib[1].y);
    ctx.stroke();
  }
}

// Click -> video pixel, accounting for object-fit: contain letterboxing.
canvas.addEventListener("click", (e) => {
  if (!video.videoWidth || $("step-measure").hidden) return;
  const r = canvas.getBoundingClientRect();
  const scale = Math.min(r.width / video.videoWidth, r.height / video.videoHeight);
  const offX = (r.width - video.videoWidth * scale) / 2;
  const offY = (r.height - video.videoHeight * scale) / 2;
  const p = { x: (e.clientX - r.left - offX) / scale, y: (e.clientY - r.top - offY) / scale };
  if (state.calib.length >= 2) state.calib = [];
  state.calib.push(p);
  if (state.calib.length === 2) {
    state.pxPerMm = pxPerMmFromCard(state.calib[0], state.calib[1]);
    setCalib(true);
  } else setCalib(false);
});

$("calib-reset").addEventListener("click", () => {
  state.calib = [];
  state.pxPerMm = null;
  setCalib(false);
});

function setCalib(ok) {
  const pill = $("calib-state");
  pill.textContent = ok ? `calibrated (${state.pxPerMm.toFixed(2)} px/mm)` : state.calib.length ? "click the other end" : "not calibrated";
  pill.classList.toggle("ok", ok);
  $("measure-btn").disabled = !ok;
}

function setStatus(id, text) {
  $(id).textContent = text;
}

// Collect per-frame values until `n` usable frames or timeout.
function collect(n, perFrame) {
  return new Promise((resolve) => {
    const values = [];
    const timer = setTimeout(() => finish(), SAMPLE_TIMEOUT_MS);
    const finish = () => {
      clearTimeout(timer);
      state.collector = null;
      resolve(values);
    };
    state.collector = {
      onFrame(result) {
        const v = perFrame(result);
        if (v) values.push(v);
        if (values.length >= n) finish();
      },
    };
  });
}

// ---------- step 1: measure ----------
$("measure-btn").addEventListener("click", async () => {
  if (!state.landmarker) return setStatus("measure-status", "Start the camera first.");
  setStatus("measure-status", "Hold still…");
  let bent = 0;
  const samples = await collect(SAMPLE_FRAMES, (res) => {
    const lm = res.landmarks?.[0];
    if (!lm) return null;
    const pts = toPixels(lm, video.videoWidth, video.videoHeight);
    if (straightness(pts) < MIN_STRAIGHTNESS) {
      bent++;
      return null;
    }
    return handSizeCm(pts, state.pxPerMm);
  });
  if (samples.length < 5) {
    return setStatus(
      "measure-status",
      bent ? "Your fingers look bent. Lay the hand flat with fingers straight and together." : "No hand found. Keep the whole hand in view."
    );
  }
  const L = median(samples.map((s) => s.lengthCm));
  const W = median(samples.map((s) => s.widthCm));
  $("hand-length").value = L.toFixed(1);
  $("hand-width").value = W.toFixed(1);
  setStatus("measure-status", `Measured from ${samples.length} frames. Check the numbers look right.`);
});

// ---------- step 2: grip ----------
$("grip-btn").addEventListener("click", async () => {
  if (!state.landmarker) return setStatus("grip-status", "Start the camera first (or answer the two questions below).");
  setStatus("grip-status", "Hold your grip…");
  const samples = await collect(SAMPLE_FRAMES, (res) => {
    const lm = res.landmarks?.[0];
    const world = res.worldLandmarks?.[0];
    if (!lm || !world) return null;
    const pts = toPixels(lm, video.videoWidth, video.videoHeight);
    return { flex: pipFlexionDeg(world), pitch: palmPitchDeg(pts) };
  });
  if (samples.length < 5) return setStatus("grip-status", "No hand found. Keep your hand and mouse in view from the side.");
  const flex = median(samples.map((s) => s.flex));
  const pitch = median(samples.map((s) => s.pitch));
  setRadio("fingers", fingersFromFlexion(flex));
  setRadio("palm", palmContactFromPitch(pitch));
  setStatus(
    "grip-status",
    `Finger bend ${flex.toFixed(0)}°, palm angle ${pitch.toFixed(0)}°. Pre-filled below; the palm answer is a best guess from the angle, so correct it if needed.`
  );
  updateGrip();
});

function setRadio(name, value) {
  const el = document.querySelector(`input[name="${name}"][value="${value}"]`);
  if (el) el.checked = true;
}
const radio = (name) => document.querySelector(`input[name="${name}"]:checked`)?.value ?? null;

function currentGrip() {
  const override = $("grip-override").value;
  if (override) return override;
  const palmContact = radio("palm");
  const fingers = radio("fingers");
  if (!palmContact || !fingers) return null;
  return classifyGrip({ palmContact, fingers }).grip;
}

function updateGrip() {
  const override = $("grip-override").value;
  const palmContact = radio("palm");
  const fingers = radio("fingers");
  if (!override && (!palmContact || !fingers)) return;
  $("grip-result").hidden = false;
  if (override) {
    $("grip-name").textContent = GRIP_LABELS[override];
    $("grip-why").textContent = "Overridden by you.";
    return;
  }
  const c = classifyGrip({ palmContact, fingers });
  $("grip-name").textContent = GRIP_LABELS[c.grip];
  $("grip-why").textContent = c.explanation;
}
document.querySelectorAll('input[name="palm"], input[name="fingers"]').forEach((el) => el.addEventListener("change", updateGrip));
$("grip-override").addEventListener("change", updateGrip);
// The override select lives inside the result box, so show the box from the start
// once anything is known; until then offer the override on its own.
$("grip-result").hidden = false;
$("grip-name").textContent = "answer the two questions, or pick one";

// ---------- step 3/4: recommend ----------
function syncComplaints() {
  $("complaints").hidden = !$("current-mouse").value || radio("likes") === "yes";
}
$("current-mouse").addEventListener("change", syncComplaints);
document.querySelectorAll('input[name="likes"]').forEach((el) => el.addEventListener("change", syncComplaints));

$("go").addEventListener("click", () => {
  const handLengthCm = parseFloat($("hand-length").value);
  const handWidthCm = parseFloat($("hand-width").value);
  const grip = currentGrip();
  if (!(handLengthCm > 0 && handWidthCm > 0)) {
    alert("Enter your hand length and width first (step 1).");
    return showStep("measure");
  }
  if (!grip) {
    alert("Answer the two grip questions or pick a grip (step 2).");
    return showStep("grip");
  }
  const num = (id) => parseFloat($(id).value) || null;
  const profile = {
    handLengthCm,
    handWidthCm,
    grip,
    aim: radio("aim"),
    currentMouseId: $("current-mouse").value || null,
    likesCurrent: radio("likes") === "yes",
    complaints:
      radio("likes") === "no" ? [...document.querySelectorAll("#complaints input:checked")].map((c) => c.value) : [],
    prefs: { maxWeight: num("max-weight"), connection: $("connection").value, shape: $("shape").value, budget: num("budget") },
  };
  renderResults(recommend(state.mice, profile, 5), profile);
  showStep("results");
});

function renderResults({ targets, current, results }, profile) {
  const r = (x) => Math.round(x);
  $("summary").textContent =
    `${GRIP_LABELS[profile.grip]} grip, ${profile.handLengthCm} × ${profile.handWidthCm} cm hand. ` +
    `Looking for ${GRIP_PROFILES[profile.grip].blurb}: length ${r(targets.length[0])}–${r(targets.length[1])} mm, ` +
    `grip width ${r(targets.width[0])}–${r(targets.width[1])} mm, height ${r(targets.height[0])}–${r(targets.height[1])} mm.`;

  const list = $("results");
  list.innerHTML = "";
  if (!results.length) {
    list.innerHTML = "<li>No mouse passes your must-haves. Loosen the weight, connection, shape or budget filters.</li>";
  }
  for (const { mouse: m, score, reason } of results) {
    const li = document.createElement("li");
    li.innerHTML = `
      <div class="name"></div>
      <div class="score">${score.toFixed(0)}<small>/ 100</small></div>
      <div class="dims"></div>
      <div class="reason"></div>`;
    li.querySelector(".name").textContent = `${m.brand} ${m.name}`;
    li.querySelector(".dims").textContent =
      `${m.length_mm} × ${m.width_mm} × ${m.height_mm} mm · ${m.weight_g} g · ${m.shape} · ` +
      `${m.wireless ? "wireless" : "wired"}${m.price_usd ? ` · ~$${m.price_usd}` : ""}`;
    li.querySelector(".reason").textContent = reason;
    list.appendChild(li);
  }

  const toCompare = [...(current ? [current] : []), ...results.slice(0, 3).map((x) => x.mouse)];
  const url = compareUrl(
    toCompare,
    state.meta?.compare_pattern ?? DEFAULT_COMPARE_PATTERN,
    state.meta?.compare_joiner ?? DEFAULT_COMPARE_JOINER
  );
  const cmp = $("compare");
  cmp.innerHTML = "";
  const a = document.createElement("a");
  a.target = "_blank";
  a.rel = "noopener";
  if (url) {
    a.href = url;
    a.textContent = `Overlay ${current ? "your mouse and " : ""}the top picks on EloShapes`;
  } else {
    a.href = "https://www.eloshapes.com/mouse/database";
    a.textContent = "Open the EloShapes database to overlay these shapes";
  }
  cmp.appendChild(a);

  $("data-note").textContent =
    state.dataSource.source === "seed"
      ? "Using the built-in seed list (approximate specs). Run `npm run fetch-data` to load the full EloShapes database."
      : `Data from EloShapes, fetched ${state.dataSource.fetched_at}.`;
}

showStep("measure");
loadData().catch((e) => setStatus("cam-status", `Could not load mouse data: ${e.message}`));
