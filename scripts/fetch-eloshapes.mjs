// Fetch the EloShapes mouse database into data/mice.json.
//
//   npm run fetch-data            # uses the cache if it is younger than 7 days
//   npm run fetch-data -- --force # refetch
//
// What it does, politely:
//   1. Reads robots.txt and stops if /mouse/database (or the JSON endpoint) is disallowed.
//   2. Loads the database page once in headless Chromium (Playwright) and records
//      every JSON response, so we learn which endpoint carries the mouse list.
//   3. If such an endpoint exists, the raw response is saved to data/raw/ and mapped
//      to our schema. Otherwise it falls back to scraping the rendered table.
//   4. Waits RATE_LIMIT_MS between any further requests and caches the result.
//
// It prints the discovered schema (endpoint, field names, one sample record) so
// the field mapping in FIELD_CANDIDATES can be checked before trusting the data.
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const SITE = "https://www.eloshapes.com";
const DB_PATH = "/mouse/database";
const UA = "MouseFit/0.1 (personal mouse recommender; cached, rate-limited)";
const RATE_LIMIT_MS = 3000;
const CACHE_DAYS = 7;
const root = fileURLToPath(new URL("..", import.meta.url));
const OUT = `${root}data/mice.json`;
const META = `${root}data/eloshapes-meta.json`;
const RAW_DIR = `${root}data/raw`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const force = process.argv.includes("--force");

// ---------- robots.txt ----------
export function robotsAllows(robotsTxt, path, agent = "*") {
  // Minimal parser: groups for our agent or "*", longest matching rule wins.
  const lines = robotsTxt.split(/\r?\n/).map((l) => l.replace(/#.*/, "").trim());
  let applies = false;
  let inGroupHeader = false;
  const rules = [];
  for (const line of lines) {
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const [, key, value] = m;
    const k = key.toLowerCase();
    if (k === "user-agent") {
      if (!inGroupHeader) applies = false;
      inGroupHeader = true;
      if (value === "*" || agent.toLowerCase().includes(value.toLowerCase())) applies = true;
      continue;
    }
    inGroupHeader = false;
    if (!applies || !value) continue;
    if (k === "allow" || k === "disallow") rules.push({ allow: k === "allow", prefix: value });
  }
  const toRegex = (p) =>
    new RegExp("^" + p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));
  const hits = rules.filter((r) => toRegex(r.prefix).test(path)).sort((a, b) => b.prefix.length - a.prefix.length);
  return hits.length ? hits[0].allow : true;
}

// ---------- field mapping ----------
// Candidate source keys for each of our fields, checked case-insensitively.
// Adjust after looking at the printed schema if EloShapes names things differently.
const FIELD_CANDIDATES = {
  name: ["name", "model", "title", "mouseName"],
  brand: ["brand", "brandName", "manufacturer", "make"],
  length_mm: ["length", "lengthMm", "length_mm"],
  width_mm: ["width", "widthMm", "width_mm", "maxWidth"],
  grip_width_mm: ["gripWidth", "grip_width", "gripWidthMm"],
  height_mm: ["height", "heightMm", "height_mm"],
  weight_g: ["weight", "weightG", "weight_g"],
  shape: ["shape", "shapeType", "type", "symmetry"],
  wireless: ["wireless", "isWireless", "connectivity", "connection"],
  sensor: ["sensor", "sensorName"],
  hump: ["hump", "humpPosition", "hump_position", "humpPlacement"],
  price_usd: ["price", "priceUsd", "msrp"],
  eloshapes_slug: ["slug", "id", "urlName", "handle"],
};

function pick(obj, keys) {
  const lower = Object.fromEntries(Object.entries(obj).map(([k, v]) => [k.toLowerCase(), v]));
  for (const k of keys) {
    const v = lower[k.toLowerCase()];
    if (v !== undefined && v !== null && v !== "") return typeof v === "object" && "name" in v ? v.name : v;
  }
  return null;
}

const num = (v) => {
  if (v == null) return null;
  const n = parseFloat(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

function normShape(v) {
  const s = String(v ?? "").toLowerCase();
  if (s.includes("ergo") || s.includes("right") || s.includes("asym")) return "ergonomic";
  if (s.includes("sym") || s.includes("ambi")) return "symmetrical";
  return null;
}

function normWireless(v) {
  if (typeof v === "boolean") return v;
  const s = String(v ?? "").toLowerCase();
  if (!s) return null;
  return s.includes("wireless") || s.includes("2.4") || s === "true" || s === "yes";
}

function normHump(v) {
  const s = String(v ?? "").toLowerCase();
  if (/back|rear/.test(s)) return "back";
  if (/front|fore/.test(s)) return "front";
  if (/mid|cent/.test(s)) return "center";
  return null;
}

export function mapRecord(raw) {
  const name = pick(raw, FIELD_CANDIDATES.name);
  const brand = pick(raw, FIELD_CANDIDATES.brand);
  const m = {
    name: name ? String(name) : null,
    brand: brand ? String(brand) : null,
    length_mm: num(pick(raw, FIELD_CANDIDATES.length_mm)),
    width_mm: num(pick(raw, FIELD_CANDIDATES.width_mm)),
    grip_width_mm: num(pick(raw, FIELD_CANDIDATES.grip_width_mm)),
    height_mm: num(pick(raw, FIELD_CANDIDATES.height_mm)),
    weight_g: num(pick(raw, FIELD_CANDIDATES.weight_g)),
    shape: normShape(pick(raw, FIELD_CANDIDATES.shape)),
    wireless: normWireless(pick(raw, FIELD_CANDIDATES.wireless)),
    sensor: pick(raw, FIELD_CANDIDATES.sensor),
    hump: normHump(pick(raw, FIELD_CANDIDATES.hump)),
    price_usd: num(pick(raw, FIELD_CANDIDATES.price_usd)),
    eloshapes_slug: pick(raw, FIELD_CANDIDATES.eloshapes_slug),
  };
  if (m.brand && m.name?.toLowerCase().startsWith(m.brand.toLowerCase())) m.name = m.name.slice(m.brand.length).trim();
  m.id = `${m.brand ?? ""} ${m.name ?? ""}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return m;
}

const usable = (m) => m.name && m.length_mm && m.width_mm && m.height_mm && m.weight_g;

// Find the largest array of mouse-like objects anywhere inside a JSON value.
function findMouseArray(value, best = null) {
  if (Array.isArray(value)) {
    const objs = value.filter((x) => x && typeof x === "object" && !Array.isArray(x));
    if (objs.length >= 10) {
      const score = objs.slice(0, 20).filter((o) => pick(o, FIELD_CANDIDATES.length_mm) != null).length;
      if (score >= 5 && (!best || objs.length > best.length)) best = objs;
    }
    for (const x of value) best = findMouseArray(x, best);
  } else if (value && typeof value === "object") {
    for (const x of Object.values(value)) best = findMouseArray(x, best);
  }
  return best;
}

async function isFresh() {
  try {
    const json = JSON.parse(await readFile(OUT, "utf8"));
    if (json.source !== "eloshapes" || !json.fetched_at) return false;
    return Date.now() - Date.parse(json.fetched_at) < CACHE_DAYS * 864e5;
  } catch {
    return false;
  }
}

async function main() {
  if (!force && (await isFresh())) {
    console.log(`data/mice.json is from EloShapes and under ${CACHE_DAYS} days old; use --force to refetch.`);
    return;
  }

  console.log("Checking robots.txt…");
  const robotsRes = await fetch(`${SITE}/robots.txt`, { headers: { "user-agent": UA } });
  const robots = robotsRes.ok ? await robotsRes.text() : "";
  if (!robotsAllows(robots, DB_PATH, UA)) {
    console.error(`robots.txt disallows ${DB_PATH}. Stopping.`);
    process.exit(1);
  }
  await sleep(RATE_LIMIT_MS);

  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  const page = await browser.newPage({ userAgent: UA });
  const jsonResponses = [];
  page.on("response", async (res) => {
    const ct = res.headers()["content-type"] ?? "";
    if (!ct.includes("json")) return;
    try {
      jsonResponses.push({ url: res.url(), body: await res.json() });
    } catch {
      /* non-JSON body or redirect */
    }
  });

  console.log(`Loading ${SITE}${DB_PATH} …`);
  await page.goto(`${SITE}${DB_PATH}`, { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForTimeout(RATE_LIMIT_MS);

  // Learn the compare-link format from any link on the page that points at a comparison.
  const compareHrefs = await page.$$eval("a[href*='compare']", (as) => as.map((a) => a.href).slice(0, 10));

  let records = null;
  let endpoint = null;
  for (const r of jsonResponses) {
    const arr = findMouseArray(r.body);
    if (arr && (!records || arr.length > records.length)) {
      records = arr;
      endpoint = r.url;
    }
  }

  await mkdir(RAW_DIR, { recursive: true });
  if (records) {
    const endpointPath = new URL(endpoint).pathname;
    if (!robotsAllows(robots, endpointPath, UA)) {
      console.error(`robots.txt disallows the data endpoint ${endpointPath}. Stopping.`);
      await browser.close();
      process.exit(1);
    }
    console.log(`\nFound JSON endpoint: ${endpoint} (${records.length} records)`);
    await writeFile(`${RAW_DIR}/endpoint.json`, JSON.stringify({ endpoint, records }, null, 1));
  } else {
    console.log("\nNo JSON endpoint with mouse data found; scraping the rendered table instead.");
    records = await page.$$eval("table", (tables) => {
      const t = tables.sort((a, b) => b.rows.length - a.rows.length)[0];
      if (!t) return [];
      const head = [...t.querySelectorAll("thead th, tr:first-child th")].map((th) => th.textContent.trim());
      return [...t.querySelectorAll("tbody tr")].map((tr) =>
        Object.fromEntries([...tr.cells].map((td, i) => [head[i] ?? `col${i}`, td.textContent.trim()]))
      );
    });
    await writeFile(`${RAW_DIR}/table.json`, JSON.stringify(records, null, 1));
  }
  await browser.close();

  // ---- show the schema before trusting the mapping ----
  const keys = new Set();
  for (const r of records.slice(0, 50)) Object.keys(r).forEach((k) => keys.add(k));
  console.log("\nSource fields:", [...keys].join(", "));
  console.log("Sample record:", JSON.stringify(records[0], null, 1).slice(0, 1500));

  const mice = records.map(mapRecord).filter(usable);
  console.log(`\nMapped ${mice.length}/${records.length} records. First mapped record:`);
  console.log(mice[0]);
  if (!mice.length) {
    console.error("Nothing mapped. Update FIELD_CANDIDATES using the field list above.");
    process.exit(1);
  }

  await writeFile(
    OUT,
    JSON.stringify({ source: "eloshapes", endpoint, fetched_at: new Date().toISOString(), mice }, null, 1)
  );
  const meta = { compare_examples: compareHrefs, compare_pattern: null, compare_joiner: null };
  // e.g. https://www.eloshapes.com/<...>/a-vs-b  ->  pattern with {slugs}, joiner "-vs-"
  const ex = compareHrefs.find((h) => /-vs-/.test(h));
  if (ex) {
    const u = new URL(ex);
    const parts = u.pathname.split("/");
    parts[parts.length - 1] = "{slugs}";
    meta.compare_pattern = `${u.origin}${parts.join("/")}`;
    meta.compare_joiner = "-vs-";
  }
  await writeFile(META, JSON.stringify(meta, null, 1));
  console.log(`\nWrote ${mice.length} mice to data/mice.json and compare info to data/eloshapes-meta.json.`);
  if (!meta.compare_pattern) console.log("No compare link found on the page; compare links fall back to the database page.");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
