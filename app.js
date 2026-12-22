import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { VectorTile } from "https://cdn.jsdelivr.net/npm/@mapbox/vector-tile@2.0.3/+esm";
import Pbf from "https://cdn.jsdelivr.net/npm/pbf@4.0.1/+esm";

const CFG = window.ELH_CONFIG;
const sb = createClient(CFG.supabaseUrl, CFG.supabaseKey);
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const fmtR = (v) => {
  if (v == null || !isFinite(v)) return "–";
  const a = Math.abs(v);
  if (a >= 1e9) return `R${(v / 1e9).toFixed(2)} bn`;
  if (a >= 1e6) return `R${(v / 1e6).toFixed(1)} m`;
  if (a >= 1e3) return `R${Math.round(v / 1e3).toLocaleString("en-ZA")} k`;
  return `R${Math.round(v).toLocaleString("en-ZA")}`;
};
const fmtN = (v) => Math.round(v).toLocaleString("en-ZA");
const fmtKwh = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)} GWh` : v >= 1e3 ? `${fmtN(v / 1e3)} MWh` : `${fmtN(v)} kWh`);
const fyLabel = (y) => `${y - 1}/${String(y).slice(2)}`;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const dDate = (t) => (t ? new Date(t).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" }) : "not yet");

const CELL = 0.0025;                       // about 280 m north to south
const SA = { s: -35.2, n: -22.0, w: 16.3, e: 33.0 };
const DEFAULT_AREA = { lat: -33.9350, lon: 18.8600, r: 2, name: "Stellenbosch" };
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter", "https://overpass.openstreetmap.fr/api/interpreter"];
const SEARCH_FN = `${CFG.supabaseUrl}/functions/v1/gt-area`;
// Theewaterskloof Municipality, 2026/27 tariff schedule, domestic prepaid (Life Line), first 250 kWh a month, before VAT.
// The municipality keeps the rand before VAT, so losses are counted at that rate.
const TARIFF_DEFAULT = 2.88;
const TARIFF_SOURCE = "Theewaterskloof Municipality's 2026/27 domestic prepaid rate for the first 250 kWh, before VAT";

const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full */ } },
};
const state = {
  finance: [], area: null, areaName: "", cells: [], hot: [], billing: null,
  settings: Object.assign({ kwh: 300, tariff: TARIFF_DEFAULT }, store.get("gt_settings", {})),
  team: null, visits: [], sampleVisits: false, visitFormFor: null,
  jobs: store.get("gt_jobs", []),
  map: null, mapKind: null, selectedId: null, gridOn: true, opacity: 1, base: "streets",
};

// ---------- steps (the same step-by-step layout as the other Root 7 tools) ----------
const STEPS = ["Choose an area", "See the hotspots", "Send crews", "Use your billing"];
const steps = { now: 1, seen: { 1: true } };
function drawSteps() {
  $("#steps").innerHTML = STEPS.map((t, i) => {
    const n = i + 1, cls = n === steps.now ? "now" : steps.seen[n] ? "done" : "todo";
    return `<li class="${cls}"><button type="button" data-go="${n}"${n === steps.now ? ' aria-current="step"' : ""}><b>${n}</b><span>${t}</span></button></li>`;
  }).join("");
  $("#where").textContent = `Step ${steps.now} of 4: ${STEPS[steps.now - 1]}`;
}
function go(n, focus = false) {
  steps.now = n; steps.seen[n] = true;
  for (let i = 1; i <= 4; i++) $("#s" + i).hidden = i !== n;
  drawSteps();
  if (n === 2) setTimeout(() => { if (mapReady()) { state.mapKind === "gl" ? state.map.resize() : state.map.invalidateSize(); drawArea(!state.selectedId); } }, 60);
  if (focus) { $("#h" + n).focus({ preventScroll: true }); $("#steps").scrollIntoView({ behavior: "smooth", block: "start" }); }
}
document.addEventListener("click", (e) => { const b = e.target.closest("[data-go]"); if (b) go(+b.dataset.go, true); });
const goTo = (id) => {
  if (id === "step-map") return go(2, true);
  if (id === "locate-body") { if (steps.now !== 2) go(2); return setTimeout(() => $("#locate-body").scrollIntoView({ behavior: "smooth", block: "start" }), 80); }
  if (id === "step-billing") return go(4, true);
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
};
const tiles = (arr) => arr.map(([v, l]) => `<li><b>${v}</b><span>${l}</span></li>`).join("");

// ---------- municipal data ----------
async function fetchAll(table, select) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select(select).range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}
async function loadFinance() {
  const [finance, runs] = await Promise.all([
    fetchAll("elh_municipal_finance", "*"),
    sb.from("elh_ingest_runs").select("job,status,finished_at").eq("status", "ok").order("id", { ascending: false }).limit(40),
  ]);
  state.finance = finance;
  const last = (job) => (runs.data || []).find((r) => r.job === job)?.finished_at;
  $("#screen-source").textContent = `National Treasury, Municipal Money · audited actuals · read ${dDate(last("treasury"))}`;
  $("#data-fresh").textContent = `Municipal figures read from National Treasury on ${dDate(last("treasury"))}. South African place names read from OpenStreetMap on ${dDate(last("places"))}. Buildings and streets are read from OpenStreetMap the first time anyone opens an area, then kept for 30 days.`;
}

// ---------- 1. screen ----------
function initScreen() {
  const years = [...new Set(state.finance.map((r) => r.fin_year))].sort((a, b) => b - a);
  $("#f-year").innerHTML = years.map((y) => `<option value="${y}">${fyLabel(y)}</option>`).join("");
  const provs = [...new Set(state.finance.map((r) => r.province).filter(Boolean))].sort();
  $("#f-prov").innerHTML += provs.map((p) => `<option>${esc(p)}</option>`).join("");
  ["#f-year", "#f-prov", "#f-show"].forEach((s) => $(s).addEventListener("change", renderScreen));
  renderScreen();
}

function screenRows(year) {
  const rows = state.finance.filter((r) => r.fin_year === year && r.category !== "C");
  const both = rows.filter((r) => r.elec_billed_zar > 0 && r.bulk_purchases_zar > 0).map((r) => ({ ...r, ratio: r.bulk_purchases_zar / r.elec_billed_zar }));
  const comparable = both.filter((r) => r.ratio >= 0.4 && r.ratio <= 2.5);
  const mid = median(comparable.map((r) => r.ratio));
  comparable.forEach((r) => { r.gap = Math.max(0, r.bulk_purchases_zar / mid - r.elec_billed_zar); });
  return { comparable, mid, left: both.length - comparable.length };
}
function renderScreen() {
  const year = +$("#f-year").value, prov = $("#f-prov").value, show = $("#f-show").value;
  const { comparable, mid, left } = screenRows(year);
  const pool = comparable.filter((r) => !prov || r.province === prov);
  const over = pool.filter((r) => r.ratio > 1).length;
  const gapSum = pool.reduce((s, r) => s + r.gap, 0);
  $("#screen-kpis").innerHTML = tiles([
    [`${over} of ${pool.length}`, `paid more for bulk electricity than they billed in ${fyLabel(year)}`],
    [`R${mid.toFixed(2)}`, "middle value: bulk electricity bought for every R1 billed"],
    [fmtR(gapSum), "more would be billed if each matched the middle value"],
  ]);
  const sorted = [...pool].sort((a, b) => (show === "rand" ? b.gap - a.gap : b.ratio - a.ratio));
  $("#rank-table tbody").innerHTML = sorted.slice(0, 15).map((r, i) => `<tr><td>${i + 1}</td><td class="l">${esc(r.name)}</td><td class="l">${esc(r.province)}</td>
      <td>${fmtR(r.elec_billed_zar)}</td><td>${fmtR(r.bulk_purchases_zar)}</td><td><b class="${r.ratio > 1 ? "gt-over" : ""}">R${r.ratio.toFixed(2)}</b></td></tr>`).join("");
  $("#rank-note").textContent = `Top 15 shown. ${left} municipalities left out because the two figures are too far apart to compare (below R0.40 or above R2.50 per R1 billed). District municipalities are not shown. Audited actuals as reported to National Treasury; not checked against annual financial statements.`;
}

// ---------- 2. locate: search ----------
let searchTimer = null, searchSeq = 0;
const kindLabel = (k) => ({ city: "City", town: "Town", village: "Village", suburb: "Suburb", neighbourhood: "Neighbourhood", quarter: "Area", hamlet: "Settlement", locality: "Place", township: "Township" }[k] || k);
function initSearch() {
  const q = $("#q"), list = $("#q-results");
  q.addEventListener("input", () => {
    clearTimeout(searchTimer);
    const v = q.value.trim();
    if (v.length < 2) { list.hidden = true; return; }
    searchTimer = setTimeout(() => searchPlaces(v), 220);
  });
  $("#search").addEventListener("submit", (e) => { e.preventDefault(); const v = q.value.trim(); if (v.length >= 2) searchPlaces(v, true); });
  q.addEventListener("keydown", (e) => {
    const opts = $$('li[role="option"]', list); if (!opts.length || list.hidden) return;
    const cur = opts.findIndex((o) => o.getAttribute("aria-selected") === "true");
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const n = (cur + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length; opts.forEach((o, i) => o.setAttribute("aria-selected", String(i === n))); opts[n].scrollIntoView({ block: "nearest" }); }
    else if (e.key === "Enter" && cur >= 0) { e.preventDefault(); opts[cur].click(); }
    else if (e.key === "Escape") { list.hidden = true; }
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".gt-search")) list.hidden = true; });
  const tries = [["Kroonstad", -27.6505, 27.2340], ["Soshanguve", -25.5260, 28.1000], ["Mthatha", -31.5890, 28.7840], ["Upington", -28.4480, 21.2560], ["Stellenbosch", -33.9350, 18.8600]];
  $("#try").innerHTML = "Or try " + tries.map(([n], i) => `<button type="button" data-try="${i}">${n}</button>`).join("");
  $$("[data-try]").forEach((b) => b.addEventListener("click", () => { const [n, la, lo] = tries[+b.dataset.try]; $("#q").value = n; openArea(la, lo, +$("#q-radius").value, n); }));
}
async function searchPlaces(v, includeStreets = false) {
  const seq = ++searchSeq, list = $("#q-results");
  list.hidden = false;
  list.innerHTML = `<li class="ml-none">Searching…</li>`; $("#q").setAttribute("aria-expanded", "true");
  const { data } = await sb.rpc("gt_search_places", { q: v, n: 8 });
  if (seq !== searchSeq) return;
  const items = (data || []).map((p) => ({ name: p.name, sub: [kindLabel(p.kind), p.parent].filter(Boolean).join(" · "), lat: p.lat, lon: p.lon }));
  const render = (note = "") => {
    list.innerHTML = items.map((it, i) => `<li role="option" data-i="${i}" tabindex="-1">${esc(it.name)}<span>${esc(it.sub)}</span></li>`).join("")
      + (includeStreets ? "" : `<li role="option" class="gt-more" data-streets tabindex="-1">Look for “${esc(v)}” as a street or address</li>`)
      + (note ? `<li class="ml-none">${note}</li>` : "")
      + (!items.length && includeStreets && !note ? `<li class="ml-none">No match. Try a town or suburb, or move the map and press “Check this area”.</li>` : "");
    $$("li[data-i]", list).forEach((b) => b.addEventListener("click", () => pick(items[+b.dataset.i])));
    const more = $("li[data-streets]", list);
    if (more) more.addEventListener("click", (e) => { e.stopPropagation(); searchPlaces(v, true); });
  };
  const pick = (it) => { list.hidden = true; $("#q").setAttribute("aria-expanded", "false"); $("#q").value = it.name; openArea(it.lat, it.lon, +$("#q-radius").value, it.name); };
  render(includeStreets ? "Searching streets…" : "");
  if (!includeStreets) return;
  try {
    const res = await fetch(`${SEARCH_FN}?op=search&q=${encodeURIComponent(v)}`);
    const j = await res.json().catch(() => ({}));
    if (seq !== searchSeq) return;
    // If GridTrace's cloud search finds nothing, ask OpenStreetMap's own search from this browser (one search per press, as its rules ask).
    if (!(j.results || []).length) {
      try {
        const nr = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=za&limit=8&accept-language=en&q=${encodeURIComponent(v)}`);
        if (nr.ok) j.results = (await nr.json()).map((r) => ({ name: r.name || r.display_name.split(",")[0], display: r.display_name, lat: +r.lat, lon: +r.lon }));
      } catch { /* keep towns and suburbs */ }
      if (seq !== searchSeq) return;
    }
    const seen = new Set(items.map((it) => `${(+it.lat).toFixed(3)},${(+it.lon).toFixed(3)}`));
    for (const r of j.results || []) {
      const k = `${(+r.lat).toFixed(3)},${(+r.lon).toFixed(3)}`;
      if (seen.has(k)) continue; seen.add(k);
      items.push({ name: r.name, sub: r.display.split(", ").slice(1, 4).join(", "), lat: +r.lat, lon: +r.lon });
    }
    render((j.results || []).length || res.ok ? "" : "The street search is busy just now. Towns and suburbs still work.");
  } catch { render("The street search is unavailable just now. Towns and suburbs still work."); }
}

// ---------- 2. locate: area analysis ----------
function areaGrid(latIn, lonIn, rIn) {
  const r = Math.min(3, Math.max(0.5, Math.round(rIn * 2) / 2));
  const lat = Math.round(latIn / CELL) * CELL, lon = Math.round(lonIn / CELL) * CELL;
  const cos = Math.cos(lat * Math.PI / 180);
  const cellLon = +(CELL / cos * 0.9).toFixed(7);
  const nRow = Math.round((r / 110.57) / CELL), nCol = Math.round((r / (111.32 * cos)) / cellLon);
  return {
    key: `${lat.toFixed(4)},${lon.toFixed(4)},${r}`, lat: +lat.toFixed(4), lon: +lon.toFixed(4), radius_km: r, cell_lat: CELL, cell_lon: cellLon,
    south: +(lat - nRow * CELL).toFixed(6), north: +(lat + nRow * CELL).toFixed(6),
    west: +(lon - nCol * cellLon).toFixed(6), east: +(lon + nCol * cellLon).toFixed(6), rows: nRow * 2, cols: nCol * 2,
  };
}
async function overpass(q, label) {
  let last = "";
  for (const ep of OVERPASS) {
    try {
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 45000);
      const res = await fetch(ep, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(q), signal: ctl.signal }).finally(() => clearTimeout(timer));
      if (res.ok) { const j = await res.json(); if (Array.isArray(j.elements) && !j.remark) return j.elements; }
      last = `${res.status}`;
    } catch { last = "no answer"; }
    setProgress(`${label}: trying another OpenStreetMap server…`);
  }
  throw new Error(`The OpenStreetMap servers are busy (${last})`);
}
const ROAD_W = { residential: 7, living_street: 7, unclassified: 6, tertiary: 5, service: 3, secondary: 4, pedestrian: 3, primary: 3, trunk: 2, motorway: 1, track: 2, footway: 1, path: 1 };
const PLACE_W = { neighbourhood: 0.8, suburb: 0.85, quarter: 0.85, township: 0.9, locality: 1, village: 1, hamlet: 1, isolated_dwelling: 1.2, town: 1.4, city: 2.5 };


// Read an area from OpenFreeMap's vector tiles (OpenStreetMap data, prepared daily and served from a CDN).
// Fast and reliable; Overpass is only the backup.
const ROAD_CLASS_W = { minor: 7, service: 3, tertiary: 5, secondary: 4, primary: 3, trunk: 2, motorway: 1, track: 2, path: 1, raceway: 0, busway: 2 };
let tileTemplate = null;
async function tileUrl() {
  if (tileTemplate) return tileTemplate;
  const tj = await (await fetch("https://tiles.openfreemap.org/planet")).json();
  tileTemplate = tj.tiles[0];
  return tileTemplate;
}
const lon2x = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat, z) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z); };
// Building counts for all of South Africa from Overture Maps (OpenStreetMap, Microsoft and Google outlines, ODbL),
// pre-counted into 100 m squares and served as small files under /b/. Returns counts per block, or null if unreachable.
const OV = { W: 16.3, S: -35.2, STEP: 0.001, T: 250 };
async function overtureCounts(g) {
  const tw = OV.T * OV.STEP, arr = new Float64Array(g.rows * g.cols);
  const x0 = Math.floor((g.west - OV.W) / tw), x1 = Math.floor((g.east - OV.W) / tw), y0 = Math.floor((g.south - OV.S) / tw), y1 = Math.floor((g.north - OV.S) / tw);
  const jobs = []; let ok = 0;
  for (let tx = x0; tx <= x1; tx++) for (let ty = y0; ty <= y1; ty++) jobs.push((async () => {
    const res = await fetch(`${window.ELH_CONFIG?.tileBase || "/b/"}${tx}_${ty}.bin`);
    if (res.status === 404) { ok++; return; }
    if (!res.ok) return;
    ok++;
    const dv = new DataView(await res.arrayBuffer());
    for (let o = 0; o + 4 <= dv.byteLength; o += 4) {
      const lon = OV.W + (tx * OV.T + dv.getUint8(o) + 0.5) * OV.STEP, lat = OV.S + (ty * OV.T + dv.getUint8(o + 1) + 0.5) * OV.STEP;
      const r = Math.floor((lat - g.south) / g.cell_lat), c = Math.floor((lon - g.west) / g.cell_lon);
      if (r >= 0 && c >= 0 && r < g.rows && c < g.cols) arr[r * g.cols + c] += dv.getUint16(o + 2, true);
    }
  })().catch(() => {}));
  await Promise.all(jobs);
  return ok === jobs.length && jobs.length ? arr : null;
}
function useOverture(n, ov) { if (!ov) return null; let t = 0; for (let i = 0; i < n.length; i++) { n[i] = ov[i]; t += ov[i]; } return t; }

async function analyseFromTiles(g) {
  const ovP = overtureCounts(g);
  const z = 14, tpl = await tileUrl();
  const x0 = lon2x(g.west, z), x1 = lon2x(g.east, z), y0 = lat2y(g.north, z), y1 = lat2y(g.south, z);
  const jobs = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push([x, y]);
  if (jobs.length > 60) throw new Error("area too large for tiles");
  setProgress(`First visit to this area: reading buildings and street names from the map (${jobs.length} map tiles)…`);
  const { rows, cols, south, west, cell_lon: cl } = g;
  const cos = Math.cos(g.lat * Math.PI / 180);
  const idx = (la, lo) => { const r = Math.floor((la - south) / CELL), c = Math.floor((lo - west) / cl); return r < 0 || c < 0 || r >= rows || c >= cols ? -1 : r * cols + c; };
  const n = new Int32Array(rows * cols); let buildings = 0;
  const dbg = { tiles: 0, feats: 0, dupId: 0, outside: 0, noCell: 0, noRing: 0, layers: "" };
  const streets = new Map(), streetPts = new Map(), hns = new Map(), places = []; let roads = 0;
  const N = 2 ** z;
  const toLL = (tx, ty, ext, p) => { const X = (tx + p.x / ext) / N, Y = (ty + p.y / ext) / N; return { lon: X * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * Y))) * 180) / Math.PI }; };
  let done = 0;
  await Promise.all(jobs.map(async ([tx, ty]) => {
    const res = await fetch(tpl.replace("{z}", z).replace("{x}", tx).replace("{y}", ty));
    if (!res.ok) throw new Error(`map tile ${res.status}`);
    const vt = new VectorTile(new Pbf(new Uint8Array(await res.arrayBuffer())));
    const L = vt.layers;
    dbg.tiles++; if (!dbg.layers) dbg.layers = Object.keys(L).join(" ");
    // A tile feature can hold many buildings (outer rings) with their courtyards (inner rings): count each outer ring.
    if (L.building) for (let i = 0; i < L.building.length; i++) {
      const f = L.building.feature(i); dbg.feats++;
      for (const ring of f.loadGeometry()) {
        if (ring.length < 3) { dbg.noRing++; continue; }
        let area = 0, sx = 0, sy = 0;
        for (let k = 0, m = ring.length - 1; k < ring.length; m = k++) { area += ring[m].x * ring[k].y - ring[k].x * ring[m].y; sx += ring[k].x; sy += ring[k].y; }
        if (area <= 0) continue; // a hole, not a building
        const cx = sx / ring.length, cy = sy / ring.length;
        if (cx < 0 || cy < 0 || cx >= f.extent || cy >= f.extent) { dbg.outside++; continue; } // counted in the neighbouring tile
        const ll = toLL(tx, ty, f.extent, { x: cx, y: cy }); const k = idx(ll.lat, ll.lon);
        if (k >= 0) { n[k]++; buildings++; } else dbg.noCell++;
      }
    }
    if (L.transportation_name) for (let i = 0; i < L.transportation_name.length; i++) {
      const f = L.transportation_name.feature(i), name = f.properties.name; if (!name) continue;
      roads++;
      const w = ROAD_CLASS_W[f.properties.class] ?? 2;
      for (const line of f.loadGeometry()) {
        const seen = new Set();
        for (let k = 0; k < line.length; k++) {
          const pts = [line[k]];
          if (k) { const a = line[k - 1], b = line[k]; const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 40); for (let s = 1; s < steps; s++) pts.push({ x: a.x + (b.x - a.x) * s / steps, y: a.y + (b.y - a.y) * s / steps }); }
          for (const p of pts) {
            if (p.x < 0 || p.y < 0 || p.x >= f.extent || p.y >= f.extent) continue;
            const ll = toLL(tx, ty, f.extent, p), c = idx(ll.lat, ll.lon); if (c < 0) continue;
            const m = streets.get(c) || new Map(); m.set(name, (m.get(name) || 0) + (seen.has(c) ? w * 0.15 : w)); streets.set(c, m); seen.add(c);
            const sp = streetPts.get(c) || []; if (sp.length < 400) sp.push([ll.lat, ll.lon, name]); streetPts.set(c, sp);
          }
        }
      }
    }
    if (L.place) for (let i = 0; i < L.place.length; i++) {
      const f = L.place.feature(i), cls = f.properties.class; if (!PLACE_W[cls] || !f.properties.name) continue;
      const p = f.loadGeometry()[0][0]; const ll = toLL(tx, ty, f.extent, p);
      places.push({ name: f.properties["name:en"] || f.properties.name, kind: cls, lat: ll.lat, lon: ll.lon });
    }
    if (L.housenumber) for (let i = 0; i < L.housenumber.length; i++) {
      const f = L.housenumber.feature(i), hn = f.properties.housenumber; if (!hn) continue;
      const p = f.loadGeometry()[0][0]; if (p.x < 0 || p.y < 0 || p.x >= f.extent || p.y >= f.extent) continue;
      const ll = toLL(tx, ty, f.extent, p), c = idx(ll.lat, ll.lon); if (c < 0) continue;
      const r = Math.floor(c / cols), cc = c % cols, cLa = south + (r + 0.5) * CELL, cLo = west + (cc + 0.5) * cl;
      const d = (ll.lat - cLa) ** 2 + ((ll.lon - cLo) * cos) ** 2, cur = hns.get(c);
      if (!cur || d < cur.d) hns.set(c, { hn, lat: ll.lat, lon: ll.lon, d });
    }
    done++; setProgress(`First visit to this area: reading buildings and street names from the map (${done} of ${jobs.length} tiles)…`);
  }));
  if (location.search.includes("gtdebug")) { window.__gtdbg = { ...dbg, x0, x1, y0, y1, tpl }; const pre = document.createElement("pre"); pre.id = "gtdbg"; pre.style.cssText = "position:fixed;top:0;left:0;z-index:9999;background:#fff;color:#000;font:12px monospace;padding:6px;white-space:pre-wrap;max-width:100vw"; pre.textContent = JSON.stringify(window.__gtdbg, null, 1); document.body.append(pre); }
  const uniqPlaces = [...new Map(places.map((p) => [`${p.name}|${p.lat.toFixed(3)}`, p])).values()];
  const nearest = (la, lo) => { let best = null, bd = Infinity; for (const p of uniqPlaces) { const d = Math.hypot(la - p.lat, (lo - p.lon) * cos) * (PLACE_W[p.kind] ?? 1); if (d < bd) { bd = d; best = p.name; } } return bd < 0.06 ? best : null; };
  // a house number gets a street only when a named street runs within about 60 m of it
  const addrFor = (c) => {
    const h = hns.get(c); if (!h) return null;
    let best = null, bd = Infinity;
    for (const [la, lo, name] of streetPts.get(c) || []) { const d = Math.hypot(la - h.lat, (lo - h.lon) * cos) * 111320; if (d < bd) { bd = d; best = name; } }
    return best && bd < 60 ? `${h.hn} ${best}` : null;
  };
  const ov = await ovP, ovTotal = useOverture(n, ov); if (ovTotal != null) buildings = Math.round(ovTotal);
  const cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const i = r * cols + c; if (!n[i]) continue;
    const sm = streets.get(i);
    cells.push({ r, c, n: n[i], st: sm ? [...sm.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]).slice(0, 4) : [], pl: nearest(south + (r + 0.5) * CELL, west + (c + 0.5) * cl), ad: addrFor(i) });
  }
  return { ...g, buildings, named_roads: roads, places: uniqPlaces.length, addresses: hns.size, centre_place: nearest(g.lat, g.lon), retrieved_at: new Date().toISOString(), source: ov ? "Overture Maps buildings; streets from OpenFreeMap tiles (OpenStreetMap)" : "OpenFreeMap vector tiles (OpenStreetMap data)", bsrc: ov ? "overture" : "osm", v: 4, cells };
}

async function analyseOverpass(g) {
  const ovP = overtureCounts(g);
  const bb = `${g.south},${g.west},${g.north},${g.east}`, pad = 0.02;
  const bbWide = `${g.south - pad},${g.west - pad},${g.north + pad},${g.east + pad}`;
  setProgress("First visit to this area: counting buildings and reading street names from OpenStreetMap. This can take up to a minute.");
  const qB = `[out:json][timeout:90];nwr["building"](${bb});out center qt;`;
  const qS = `[out:json][timeout:90];way["highway"]["name"](${bb});out tags geom qt;nwr["place"]["name"](${bbWide});out center tags qt;nwr["addr:housenumber"]["addr:street"](${bb});out center tags qt;`;
  const [els, els2] = await Promise.all([overpass(qB, "Buildings"), overpass(qS, "Street names")]);
  setProgress("Working out the squares…");
  const { rows, cols, south, west, cell_lon: cl } = g;
  const cos = Math.cos(g.lat * Math.PI / 180);
  const idx = (la, lo) => { const r = Math.floor((la - south) / CELL), c = Math.floor((lo - west) / cl); return r < 0 || c < 0 || r >= rows || c >= cols ? -1 : r * cols + c; };
  const n = new Int32Array(rows * cols); let buildings = 0;
  for (const el of els) { const la = el.lat ?? el.center?.lat, lo = el.lon ?? el.center?.lon; if (la == null) continue; const i = idx(la, lo); if (i >= 0) { n[i]++; buildings++; } }
  const streets = new Map(), addrs = new Map(), places = []; let roads = 0;
  for (const el of els2) {
    const t = el.tags || {};
    if (t.highway && el.geometry) {
      roads++;
      const w = ROAD_W[t.highway] ?? 2, gm = el.geometry, seen = new Set();
      for (let k = 0; k < gm.length; k++) {
        const pts = [gm[k]];
        if (k) { const a = gm[k - 1], b = gm[k]; const steps = Math.ceil(Math.max(Math.abs(b.lat - a.lat) / CELL, Math.abs(b.lon - a.lon) / cl) * 3); for (let s = 1; s < steps; s++) pts.push({ lat: a.lat + (b.lat - a.lat) * s / steps, lon: a.lon + (b.lon - a.lon) * s / steps }); }
        for (const p of pts) { const i = idx(p.lat, p.lon); if (i < 0) continue; const m = streets.get(i) || new Map(); m.set(t.name, (m.get(t.name) || 0) + (seen.has(i) ? w * 0.15 : w)); streets.set(i, m); seen.add(i); }
      }
    } else if (t.place && PLACE_W[t.place]) {
      const la = el.lat ?? el.center?.lat, lo = el.lon ?? el.center?.lon; if (la != null) places.push({ name: t.name, kind: t.place, lat: la, lon: lo });
    } else if (t["addr:housenumber"] && t["addr:street"]) {
      const la = el.lat ?? el.center?.lat, lo = el.lon ?? el.center?.lon; if (la == null) continue;
      const i = idx(la, lo); if (i < 0) continue;
      const r = Math.floor(i / cols), c = i % cols, cLa = south + (r + 0.5) * CELL, cLo = west + (c + 0.5) * cl;
      const d = (la - cLa) ** 2 + ((lo - cLo) * cos) ** 2, cur = addrs.get(i);
      if (!cur || d < cur.d) addrs.set(i, { t: `${t["addr:housenumber"]} ${t["addr:street"]}`, d });
    }
  }
  const nearest = (la, lo) => { let best = null, bd = Infinity; for (const p of places) { const d = Math.hypot(la - p.lat, (lo - p.lon) * cos) * (PLACE_W[p.kind] ?? 1); if (d < bd) { bd = d; best = p.name; } } return bd < 0.06 ? best : null; };
  const ov = await ovP, ovTotal = useOverture(n, ov); if (ovTotal != null) buildings = Math.round(ovTotal);
  const cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const i = r * cols + c; if (!n[i]) continue;
    const sm = streets.get(i);
    cells.push({ r, c, n: n[i], st: sm ? [...sm.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]).slice(0, 4) : [], pl: nearest(south + (r + 0.5) * CELL, west + (c + 0.5) * cl), ad: addrs.get(i)?.t ?? null });
  }
  return { ...g, buildings, named_roads: roads, places: places.length, addresses: addrs.size, centre_place: nearest(g.lat, g.lon), retrieved_at: new Date().toISOString(), source: ov ? "Overture Maps buildings; streets from the Overpass API (OpenStreetMap)" : "Overpass API (OpenStreetMap data)", bsrc: ov ? "overture" : "osm", v: 4, cells };
}
async function getArea(lat, lon, r) {
  const g = areaGrid(lat, lon, r);
  const local = store.get("gt_area_cache4", {});
  if (local[g.key] && Date.now() - new Date(local[g.key].retrieved_at) < 30 * 864e5) return local[g.key];
  setProgress("Opening this area…");
  const { data: hit } = await sb.from("gt_areas").select("data,created_at").eq("key", g.key).maybeSingle();
  let a = hit && hit.data?.v >= 4 && Date.now() - new Date(hit.created_at) < 30 * 864e5 ? hit.data : null;
  if (!a) {
    try {
      try { a = await analyseFromTiles(g); }
      catch (e1) { console.warn("tiles failed, trying Overpass", e1); a = await analyseOverpass(g); }
      sb.rpc("gt_save_area", { p_key: a.key, p_data: a }).then(() => {}, () => {});
    } catch (e) {
      // This browser could not reach OpenStreetMap: ask GridTrace's cloud to read the area instead (up to 4 km across).
      setProgress("Reading this area through the GridTrace cloud instead. This can take up to two minutes…");
      const res = await fetch(`${SEARCH_FN}?op=area&lat=${g.lat}&lon=${g.lon}&r=${Math.min(2, g.radius_km)}`);
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.cells) throw new Error(res.status === 429 ? "GridTrace is busy reading other areas" : "OpenStreetMap could not be reached just now");
      a = j;
    }
  }
  const keys = Object.keys(local); if (keys.length >= 6) delete local[keys[0]];
  local[a.key] = a; store.set("gt_area_cache4", local);
  return a;
}

// Sample billing: made up per square so the tool can be shown before a municipality loads its own file.
function hash01(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 1e9) / 1e9; }
const SEASON = { 6: 1.22, 7: 1.25, 8: 1.15, 12: 0.9, 1: 0.88 };
const MONTHS = Array.from({ length: 12 }, (_, i) => ({ m: ((6 + i) % 12) + 1, label: "JASONDJFMAMJ"[i] }));
const density = (n) => (n > 300 ? 0.5 : n > 150 ? 0.75 : 1);

function computeCells() {
  const a = state.area, { kwh, tariff } = state.settings;
  const fileAgg = state.billing ? aggregateBilling(state.billing.points) : null;
  state.cells = a.cells.map((c) => {
    const id = `${a.key}|${c.r}|${c.c}`;
    const south = a.south + c.r * a.cell_lat, west = a.west + c.c * a.cell_lon;
    const expMonth = c.n * kwh * density(c.n), exp12 = expMonth * 12;
    let accounts, billed12, months = null, flags = null;
    if (fileAgg) {
      const f = fileAgg.get(`${c.r}|${c.c}`) || { accounts: 0, kwh: 0 };
      accounts = f.accounts; billed12 = f.kwh; months = f.months || null; flags = f;
    } else {
      const r1 = hash01(id + "a"), r2 = hash01(id + "b"), rh = hash01(id + "h");
      const tier = c.n >= 12 && c.n <= 250 && rh < 0.14 ? 2 : rh < 0.3 ? 1 : 0;
      const shareB = tier === 2 ? 0.30 + 0.35 * r1 : tier === 1 ? 0.70 + 0.12 * r1 : 0.88 + 0.09 * r1;
      const shareA = tier === 2 ? 0.55 + 0.25 * r2 : tier === 1 ? 0.80 + 0.10 * r2 : 0.93 + 0.05 * r2;
      accounts = Math.round(c.n * shareA);
      months = MONTHS.map((mm, i) => expMonth * (SEASON[mm.m] ?? 1) * shareB * (0.97 + 0.06 * hash01(id + i)));
      billed12 = months.reduce((s, v) => s + v, 0);
    }
    const gapK = Math.max(0, exp12 - billed12);
    return {
      id, r: c.r, c: c.c, n: c.n, st: c.st || [], pl: c.pl, ad: c.ad,
      south, north: south + a.cell_lat, west, east: west + a.cell_lon,
      lat: south + a.cell_lat / 2, lon: west + a.cell_lon / 2,
      accounts, exp12, billed12, months, expMonth, zero: flags?.zero || 0, disc: flags?.disc || 0, est: flags?.est || 0,
      gapPct: exp12 > 0 ? Math.max(0, 100 * (1 - billed12 / exp12)) : 0, gapK, gapR: gapK * tariff,
    };
  });
  state.hot = state.cells.filter((c) => c.n >= 12 && c.gapPct >= 30).sort((x, y) => y.gapR - x.gapR);
}
function aggregateBilling(points) {
  const a = state.area, m = new Map(); let inA = 0;
  for (const p of points) {
    const r = Math.floor((p.lat - a.south) / a.cell_lat), c = Math.floor((p.lon - a.west) / a.cell_lon);
    if (r < 0 || c < 0 || r >= a.rows || c >= a.cols) continue;
    inA++;
    const k = `${r}|${c}`, cur = m.get(k) || { accounts: 0, kwh: 0, zero: 0, disc: 0, est: 0, months: state.billing.months ? Array(12).fill(0) : null };
    cur.accounts++; cur.kwh += p.kwh; if (p.zero) cur.zero++; if (p.disc) cur.disc++; if (p.est) cur.est++;
    if (cur.months && p.months) p.months.forEach((v, i) => (cur.months[i] += v));
    m.set(k, cur);
  }
  state.billing.inArea = inA; state.billing.outArea = points.length - inA;
  return m;
}

// Plain-language place for crews: the main streets in the square and the suburb.
function placeName(c) {
  const st = (c.st || []).slice(0, 2);
  const roads = st.length === 2 ? `${st[0]} and ${st[1]}` : st[0] || null;
  if (roads && c.pl) return `${roads}, ${c.pl}`;
  if (roads) return roads;
  return c.pl ? `${c.pl} (no street names mapped here)` : "No street names mapped here";
}
const gridRef = (c) => `${String.fromCharCode(65 + (c.r % 26))}${c.r >= 26 ? Math.floor(c.r / 26) : ""}-${c.c + 1}`;
const gps = (c) => `${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}`;
const gmaps = (lat, lon) => `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lon.toFixed(6)}`;
function setProgress(msg, bad = false) { const el = $("#area-status"); el.textContent = msg || ""; el.classList.toggle("bad", bad); }

async function openArea(lat, lon, r, name, scroll = true) {
  if (!(lat >= SA.s && lat <= SA.n && lon >= SA.w && lon <= SA.e)) { setProgress("GridTrace covers South Africa only.", true); return; }
  $("#locate-body").classList.add("is-loading");
  $("#check-here").hidden = true;
  try {
    const a = await getArea(lat, lon, r);
    state.area = a;
    state.areaName = name || a.centre_place || "Selected area";
    state.selectedId = null;
    computeCells();
    setProgress("");
    renderSide();
    drawArea(true);
    resetCard();
    setHashForArea();
    renderAct();
    if (scroll) goTo("step-map");
    store.set("gt_last_area", { lat: a.lat, lon: a.lon, r: a.radius_km, name: state.areaName });
  } catch (e) {
    console.error(e);
    setProgress(`${e.message || "Something went wrong"}. Please try again in a minute.`, true);
  } finally { $("#locate-body").classList.remove("is-loading"); }
}
function setHashForArea() {
  const a = state.area; if (!a) return;
  history.replaceState(null, "", `#area@${(+a.lat).toFixed(4)},${(+a.lon).toFixed(4)},${a.radius_km}`);
}
function renderSide() {
  const a = state.area;
  $("#area-title").textContent = state.areaName;
  $("#area-sub").textContent = `An area ${a.radius_km * 2} km across${a.centre_place && a.centre_place !== state.areaName ? `, centred on ${a.centre_place}` : ""}. ${a.bsrc === "overture" ? "Buildings counted from Overture Maps (OpenStreetMap, Microsoft and Google), streets from OpenStreetMap" : "Buildings and streets read from OpenStreetMap"} on ${dDate(a.retrieved_at)}.`;
  const gapAll = state.cells.reduce((s, c) => s + c.gapK, 0);
  const randHot = state.hot.reduce((s, c) => s + c.gapR, 0);
  $("#area-kpis").innerHTML = tiles([
    [fmtN(a.buildings), "buildings counted"],
    [fmtN(state.hot.length), `hotspots, out of ${fmtN(state.cells.length)} built-up blocks`],
    [fmtR(randHot), "a year at stake in those hotspots"],
    [fmtKwh(gapAll), "of expected electricity not billed in a year"],
  ]);
  const thin = a.buildings < 150 * a.radius_km * a.radius_km;
  const cov = $("#coverage-note");
  cov.hidden = !thin;
  cov.innerHTML = thin ? (a.bsrc === "overture" ? `<span><b>Few buildings here.</b> This looks like a farming, open or newly built area. Satellite outlines can miss very new or very small structures.</span>` : `<span><b>Few buildings are mapped here.</b> OpenStreetMap may be missing buildings in this area, which is common in rural and informal areas, so hotspots will be undercounted.</span>`) : "";
  renderBillingBanner();
  $("#hot-list").innerHTML = state.hot.length ? state.hot.slice(0, 10).map((c, i) => `
    <li><button type="button" data-cell="${c.id}"><span class="gt-n">${i + 1}</span><span class="gt-t">${esc(placeName(c))}<small>${c.n} buildings · ${state.billing && !c.accounts ? "no accounts in your file" : `${Math.round(c.gapPct)}% not billed`}${latestVisit(c.id) ? " · <b class=\"gt-chk\">checked</b>" : ""}</small></span><span class="gt-r">${fmtR(c.gapR / 12)}<small>a month</small></span></button></li>`).join("")
    : `<li class="gt-none">No hotspots in this area with the current billing.</li>`;
  $$("#hot-list button[data-cell]").forEach((b) => b.addEventListener("click", () => selectCell(b.dataset.cell, true)));
}
function renderBillingBanner() {
  const b = state.billing, el = $("#billing-banner");
  if (!b) {
    el.hidden = true;
    $("#chip-billing").textContent = "This demo uses sample billing.";
    $("#data-note-text").textContent = "The buildings, streets and place names are real, from Overture Maps and OpenStreetMap. The billing figures are made up until you load the municipality's own file in step 4.";
    $("#verdict-tag").textContent = "This area · sample billing";
  } else {
    el.hidden = false;
    el.className = "pd-note";
    el.innerHTML = `<span><b>Your billing file: ${esc(b.name)}.</b> ${fmtN(b.inArea)} accounts fall in this area${b.outArea ? ` and ${fmtN(b.outArea)} outside it` : ""}. The file stays on this computer and is not uploaded.</span>`;
    $("#chip-billing").textContent = "These hotspots use your own billing file.";
    $("#data-note-text").textContent = `The buildings and streets come from OpenStreetMap. The billing comes from ${b.name}, read on this computer only.`;
    $("#verdict-tag").textContent = "This area · your billing";
  }
  $("#billing-clear").hidden = !b;
}

// ---------- billing file (read in the browser only) ----------
function parseCSV(text) {
  const first = text.split(/\r?\n/, 1)[0] || "", cnt = (c) => first.split(c).length - 1;
  const d = [",", ";", "\t"].sort((a, b) => cnt(b) - cnt(a))[0];
  const rows = []; let row = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true;
    else if (ch === d) { row.push(f); f = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
    else f += ch;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
// ---------- billing file: CSV or Excel, read in this browser only ----------
const BILL_FIELDS = [
  { k: "account", label: "Account or meter number", req: "yes", syn: ["account", "account_no", "account_number", "acc_no", "accno", "acc", "customer_number", "customer_no", "meter", "meter_no", "meter_number", "meter_serial", "meter_id"] },
  { k: "lat", label: "Latitude", req: "loc", syn: ["latitude", "lat", "gps_lat", "gps_latitude", "y", "y_coord"] },
  { k: "lon", label: "Longitude", req: "loc", syn: ["longitude", "lon", "lng", "long", "gps_lon", "gps_long", "gps_longitude", "x", "x_coord"] },
  { k: "erf", label: "Erf or stand number", req: "loc", syn: ["erf", "erf_no", "erf_number", "stand", "stand_no", "stand_number", "property", "property_no", "property_number", "parcel", "parcel_no", "sg_code", "sg_21"] },
  { k: "kwh12", label: "kWh over the last 12 months", req: "kwh", syn: ["kwh_billed_12_months", "kwh_12m", "kwh_12_months", "kwh_12_month", "annual_kwh", "kwh_year", "kwh_annual", "total_kwh", "kwh_total", "kwh_billed", "kwh"] },
  { k: "meter_type", label: "Meter type (prepaid, conventional, smart)", req: "", syn: ["meter_type", "metering_type", "type_of_meter", "prepaid", "prepaid_or_conventional"] },
  { k: "tariff", label: "Tariff or customer type", req: "", syn: ["tariff", "tariff_code", "tariff_name", "customer_type", "consumer_type", "category", "account_type", "customer_category"] },
  { k: "status", label: "Account status", req: "", syn: ["status", "account_status", "acc_status", "meter_status"] },
  { k: "est", label: "Months with estimated readings", req: "", syn: ["estimated_months", "est_months", "months_estimated", "estimated_readings", "no_of_estimates"] },
  { k: "addr", label: "Street address", req: "", syn: ["address", "street_address", "physical_address", "service_address", "premises_address", "site_address"] },
];
const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const normHead = (h) => String(h ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
// A monthly kWh column: "Jul 2025", "kWh Jul-25", "2025-07", "202507", "month_1"
function monthKey(h) {
  const s = h.replace(/^kwh_|_kwh$/g, "").replace(/^(consumption|usage|units|purchased?)_|_(consumption|usage|units|purchased?)$/g, "");
  let m = s.match(/^([a-z]{3})[a-z]*_?(\d{2}|\d{4})?$/); if (m && MON.includes(m[1])) return { sort: (m[2] ? (+m[2] < 100 ? 2000 + +m[2] : +m[2]) : 0) * 100 + MON.indexOf(m[1]) + 1, label: m[1][0].toUpperCase() + m[1].slice(1) + (m[2] ? " " + (m[2].length === 2 ? "20" + m[2] : m[2]) : "") };
  m = s.match(/^(\d{4})_?(\d{1,2})$/); if (m && +m[2] >= 1 && +m[2] <= 12) return { sort: +m[1] * 100 + +m[2], label: `${MON[+m[2] - 1][0].toUpperCase()}${MON[+m[2] - 1].slice(1)} ${m[1]}` };
  m = s.match(/^m(?:onth)?_?(\d{1,2})$/); if (m && +m[1] >= 1 && +m[1] <= 12) return { sort: +m[1], label: `Month ${m[1]}` };
  return null;
}
// "1 234", "1,234" and "1234" are thousands; "-27,66881" and "12,5" use a decimal comma
const num = (v) => { if (v == null || v === "") return NaN; if (typeof v === "number") return v; let t = String(v).replace(/[\s\u00a0]/g, "");
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, ""); else t = t.replace(/,(\d+)$/, ".$1").replace(/,/g, ""); return parseFloat(t); };

async function readRows(file) {
  if (/\.(xlsx|xls|xlsm|ods)$/i.test(file.name)) {
    const XLSX = await import("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/+esm");
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
    const ws = wb.Sheets[wb.SheetNames[0]];
    return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" });
  }
  return parseCSV((await file.text()).replace(/^\uFEFF/, "")); // comma, semicolon or tab separated
}
function guessMap(head) {
  const map = {};
  for (const f of BILL_FIELDS) { const i = head.findIndex((h) => f.syn.includes(h)); if (i >= 0) map[f.k] = i; }
  const months = head.map((h, i) => ({ i, mk: monthKey(h) })).filter((x) => x.mk).sort((a, b) => a.mk.sort - b.mk.sort).slice(-12);
  return { map, months };
}
const pending = { rows: null, head: null, name: "", erf: null };
async function loadBillingFile(file) {
  const msg = $("#billing-msg"); msg.className = "pd-msg"; msg.textContent = `Reading ${file.name}…`;
  try {
    const rows = (await readRows(file)).filter((r) => r.some((v) => String(v).trim() !== ""));
    if (rows.length < 2) throw new Error("The file looks empty");
    pending.head = rows[0].map(normHead); pending.rawHead = rows[0].map((h) => String(h).trim() || "(no name)");
    pending.rows = rows.slice(1); pending.name = file.name;
    const g = guessMap(pending.head); pending.months = g.months;
    drawMapping(g.map);
    msg.textContent = `Found ${fmtN(pending.rows.length)} rows and ${pending.head.length} columns in ${file.name}. Check which column is which, then press Use this file.`;
  } catch (e) { console.error(e); msg.className = "pd-msg bad"; msg.textContent = `${e.message || "That file could not be read"}. Save it as CSV or Excel (.xlsx) and try again.`; }
}
function drawMapping(map) {
  const opts = (sel) => `<option value="">Not in this file</option>` + pending.rawHead.map((h, i) => `<option value="${i}" ${sel === i ? "selected" : ""}>${esc(h)}</option>`).join("");
  $("#billing-fields").innerHTML = BILL_FIELDS.map((f) => `<div class="pd-field"><label for="bm-${f.k}">${f.label}${f.req === "yes" ? " <i>needed</i>" : ""}</label><select class="pd-select" id="bm-${f.k}" data-field="${f.k}">${opts(map[f.k])}</select></div>`).join("");
  const m = pending.months;
  $("#billing-months").innerHTML = m.length ? `<b>${m.length} monthly kWh columns found:</b> ${esc(m[0].mk.label)} to ${esc(m[m.length - 1].mk.label)}. GridTrace adds them up and shows them month by month.` : `No monthly kWh columns found. That's fine if the file has a 12-month total. Monthly columns help, because they show when use dropped.`;
  $("#billing-map").hidden = false;
  $("#billing-map").scrollIntoView({ behavior: "smooth", block: "nearest" });
}
function readMapping() { const m = {}; $$("#billing-fields select").forEach((s) => { if (s.value !== "") m[s.dataset.field] = +s.value; }); return m; }
function applyMapping() {
  const m = readMapping(), msg = $("#billing-msg"), months = pending.months;
  const hasLL = m.lat != null && m.lon != null, hasErf = m.erf != null;
  if (!hasLL && !hasErf) { msg.className = "pd-msg bad"; msg.textContent = "GridTrace needs to know where each account is: either latitude and longitude, or an erf or stand number plus a second file with each erf's location."; return; }
  if (m.kwh12 == null && months.length < 3) { msg.className = "pd-msg bad"; msg.textContent = "GridTrace needs kWh: either a 12-month total or monthly kWh columns."; return; }
  if (!hasLL && !pending.erf) { $("#erf-step").hidden = false; msg.className = "pd-msg"; msg.textContent = "This file has erf or stand numbers but no GPS points. Load the erf locations file below to place each account on the map."; return; }
  const rep = { rows: pending.rows.length, placed: 0, noLoc: 0, projected: 0, swapped: 0, noKwh: 0, zero: 0, disc: 0, est: 0, prepaid: 0, nonDom: 0 };
  const pts = [];
  for (const r of pending.rows) {
    let lat = NaN, lon = NaN;
    if (hasLL) { lat = num(r[m.lat]); lon = num(r[m.lon]); }
    if (!(isFinite(lat) && isFinite(lon)) && hasErf && pending.erf) { const e = pending.erf.get(String(r[m.erf]).trim().toUpperCase().replace(/^0+/, "")); if (e) [lat, lon] = e; }
    if (isFinite(lat) && isFinite(lon)) {
      if (Math.abs(lat) > 90 || Math.abs(lon) > 180) { rep.projected++; continue; }
      if (lat > 0 && lat >= 22 && lat <= 35.5) lat = -lat;
      if (lat >= 16 && lat <= 33.5 && lon <= -22 && lon >= -35.5) { [lat, lon] = [lon, lat]; rep.swapped++; }
    }
    if (!(isFinite(lat) && isFinite(lon)) || lat < -35.5 || lat > -22 || lon < 16 || lon > 33.5) { rep.noLoc++; continue; }
    let mv = null, kwh = NaN;
    if (months.length) { mv = months.map((x) => { const v = num(r[x.i]); return isFinite(v) && v >= 0 ? v : 0; }); kwh = mv.reduce((s, v) => s + v, 0); }
    if (m.kwh12 != null) { const t = num(r[m.kwh12]); if (isFinite(t) && t >= 0) kwh = t; }
    if (!isFinite(kwh) || kwh < 0) { rep.noKwh++; continue; }
    const text = (k) => (m[k] != null ? String(r[m[k]]).trim().toLowerCase() : "");
    const st = text("status"), mt = text("meter_type"), tf = text("tariff"), est = m.est != null ? num(r[m.est]) : NaN;
    const p = { lat, lon, kwh, months: mv, zero: kwh === 0, disc: /disc|cut|block|suspend|inactive/.test(st), prepaid: /pre/.test(mt) || mt === "p" || mt === "yes", est: isFinite(est) && est >= 6, nonDom: tf && !/dom|res|house|indig|ebsst|fbe|life ?line|low/.test(tf) };
    rep.placed++; if (p.zero) rep.zero++; if (p.disc) rep.disc++; if (p.est) rep.est++; if (p.prepaid) rep.prepaid++; if (p.nonDom) rep.nonDom++;
    pts.push(p);
  }
  if (!pts.length) { msg.className = "pd-msg bad"; msg.textContent = rep.projected ? "The coordinates look like a map projection (large numbers), not GPS. Export them as latitude and longitude in decimal degrees (WGS84), for example -26.20410 and 28.04730." : "No row could be placed on the map. Check that the location columns are picked correctly."; return; }
  const dom = pts.filter((p) => !p.nonDom && p.kwh > 0).map((p) => p.kwh / 12).sort((a, b) => a - b);
  const median = dom.length >= 30 ? Math.round(dom[Math.floor(dom.length / 2)] / 10) * 10 : null;
  state.billing = { name: pending.name, points: pts, inArea: 0, outArea: 0, months: months.length === 12 ? months.map((x) => x.mk.label) : null, report: rep, median };
  $("#billing-map").hidden = true; $("#erf-step").hidden = true;
  msg.className = "pd-msg"; msg.textContent = `Using ${fmtN(pts.length)} accounts from ${pending.name}.`;
  refreshAfterChange(); drawReport();
}
function drawReport() {
  const b = state.billing, el = $("#billing-report");
  if (!b) { el.innerHTML = ""; el.hidden = true; return; }
  const r = b.report, line = (n, t) => (n ? `<li><b>${fmtN(n)}</b> ${t}</li>` : "");
  el.innerHTML = `<p class="mc-h">What GridTrace found in your file</p><ul class="gt-report">
    ${line(r.placed, "accounts placed on the map")}
    ${line(b.inArea, `of them inside ${esc(state.areaName || "this area")}`)}
    ${line(r.noLoc, "rows had no usable location and were left out")}
    ${line(r.projected, "rows had map-projection coordinates instead of GPS and were left out")}
    ${line(r.swapped, "rows had latitude and longitude the wrong way round, now fixed")}
    ${line(r.noKwh, "rows had no kWh and were left out")}
    ${line(r.zero, "accounts billed or bought no electricity in 12 months: worth a visit")}
    ${line(r.disc, "accounts are disconnected or blocked")}
    ${line(r.est, "accounts had 6 or more estimated readings, so their billing may hide losses")}
    ${line(r.prepaid, "prepaid meters")}
    ${line(r.nonDom, "business or other non-household accounts")}
  </ul>${b.median ? `<p class="pd-sub">Households in your file use about <b>${b.median} kWh a month</b>. <button class="mc-textbtn" type="button" id="use-median">Use ${b.median} kWh as typical use</button></p>` : ""}`;
  el.hidden = false;
  $("#use-median")?.addEventListener("click", () => { $("#set-kwh").value = b.median; $("#set-kwh").dispatchEvent(new Event("change")); $("#use-median").textContent = "Typical use updated"; });
}
async function loadErfFile(file) {
  const msg = $("#billing-msg");
  try {
    const rows = (await readRows(file)).filter((r) => r.some((v) => String(v).trim() !== ""));
    const head = rows[0].map(normHead);
    const iE = head.findIndex((h) => BILL_FIELDS[3].syn.includes(h)), iLa = head.findIndex((h) => BILL_FIELDS[1].syn.includes(h)), iLo = head.findIndex((h) => BILL_FIELDS[2].syn.includes(h));
    if (iE < 0 || iLa < 0 || iLo < 0) throw new Error("The erf locations file needs columns named erf_number, latitude and longitude");
    const map = new Map();
    for (const r of rows.slice(1)) { const la = num(r[iLa]), lo = num(r[iLo]); if (isFinite(la) && isFinite(lo)) map.set(String(r[iE]).trim().toUpperCase().replace(/^0+/, ""), [la, lo]); }
    pending.erf = map; $("#erf-msg").textContent = `${fmtN(map.size)} erf locations loaded from ${file.name}.`;
    applyMapping();
  } catch (e) { msg.className = "pd-msg bad"; msg.textContent = `${e.message || "That file could not be read"}.`; }
}
const TEMPLATE = "account_number,erf_number,latitude,longitude,street_address,meter_type,tariff,account_status,estimated_months,kwh_2025_07,kwh_2025_08,kwh_2025_09,kwh_2025_10,kwh_2025_11,kwh_2025_12,kwh_2026_01,kwh_2026_02,kwh_2026_03,kwh_2026_04,kwh_2026_05,kwh_2026_06\n"
  + "1000234,4512,-27.66881,27.23390,12 Church Street,prepaid,domestic,active,0,310,325,290,270,240,230,235,250,265,290,320,340\n"
  + "1000235,4513,-27.66874,27.23412,14 Church Street,conventional,domestic,active,7,0,0,0,0,0,0,0,0,0,0,0,0\n"
  + "1000236,4514,-27.66860,27.23431,16 Church Street,prepaid,domestic,disconnected,0,120,80,0,0,0,0,0,0,0,0,0,0\n";

function download(name, text) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
}
function refreshAfterChange() {
  if (!state.area) return;
  computeCells(); renderSide(); updateMapData(); if (state.billing) drawReport();
  if (state.selectedId) selectCell(state.selectedId, false);
  renderAct();
}

// ---------- map ----------
function hasWebGL() { try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; } }
const GIBS_LIGHTS = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png";
const ATTRIB = "Buildings: Overture Maps Foundation, © OpenStreetMap contributors, Microsoft, Google (ODbL) · Streets © OpenStreetMap contributors · Night lights: NASA Black Marble (GIBS)";
const STYLES = { dark: "https://tiles.openfreemap.org/styles/dark", streets: "https://tiles.openfreemap.org/styles/liberty" };
const gapColor = ["interpolate", ["linear"], ["get", "gap"], 0, "#2c4a43", 12, "#3f6f5f", 25, "#f2b45a", 50, "#e8603c"];
const square = (c) => [[[c.west, c.south], [c.east, c.south], [c.east, c.north], [c.west, c.north], [c.west, c.south]]];
const cellsGeoJSON = () => ({ type: "FeatureCollection", features: state.cells.map((c, i) => ({ type: "Feature", id: i, properties: { id: c.id, gap: c.gapPct, n: c.n }, geometry: { type: "Polygon", coordinates: square(c) } })) });
function selGeoJSON() { const c = state.cells.find((x) => x.id === state.selectedId); return { type: "FeatureCollection", features: c ? [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: square(c) } }] : [] }; }
function areaOutline() { const a = state.area; return { type: "FeatureCollection", features: a ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: square(a)[0] } }] : [] }; }
const selColor = () => (state.base === "streets" ? "#0C1016" : "#EDEAE3");

async function initMap() {
  if (state.map) return;
  state.map = "pending";
  let ok = false;
  if (window.maplibregl && hasWebGL()) {
    try { await initGL(); ok = true; } catch (e) {
      console.warn("WebGL map failed, using the 2D map", e);
      try { state.map?.remove?.(); } catch {}
      $("#map").innerHTML = ""; $("#map").className = ""; state.map = null;
    }
  }
  if (!ok) initLeaflet();
  wireMapControls();
  document.body.dataset.mapReady = "1";
  if (state.area) drawArea(true);
}
const fillOpacityExpr = () => ["*", state.opacity, ["interpolate", ["linear"], ["get", "n"], 1, 0.45, 20, 0.7, 80, 0.82]];
function addOverlaysGL() {
  const map = state.map;
  if (!map || map.getSource("cells")) return;
  map.addSource("lights", { type: "raster", tileSize: 256, maxzoom: 8, tiles: [GIBS_LIGHTS] });
  map.addLayer({ id: "lights", type: "raster", source: "lights", paint: { "raster-opacity": 0.75 }, layout: { visibility: $("#lyr-lights").checked ? "visible" : "none" } });
  map.addSource("cells", { type: "geojson", data: cellsGeoJSON() });
  map.addLayer({ id: "cells-fill", type: "fill", source: "cells", paint: { "fill-color": gapColor, "fill-opacity": fillOpacityExpr() }, layout: { visibility: state.gridOn ? "visible" : "none" } });
  map.addLayer({ id: "cells-line", type: "line", source: "cells", paint: { "line-color": "rgba(12,16,22,0.22)", "line-width": 0.6 }, layout: { visibility: state.gridOn ? "visible" : "none" } });
  map.addSource("outline", { type: "geojson", data: areaOutline() });
  map.addLayer({ id: "outline", type: "line", source: "outline", paint: { "line-color": "#8ED8C2", "line-width": 1.4, "line-dasharray": [3, 2], "line-opacity": 0.8 } });
  map.addSource("sel", { type: "geojson", data: selGeoJSON() });
  map.addLayer({ id: "sel-line", type: "line", source: "sel", paint: { "line-color": selColor(), "line-width": 3 } });
  map.addSource("visits", { type: "geojson", data: visitsGeoJSON() });
  map.addLayer({ id: "visits", type: "circle", source: "visits", paint: { "circle-radius": 7, "circle-color": ["get", "color"], "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 } });
  map.on("click", "visits", (e) => selectCell(e.features[0].properties.cell, false));
}
async function initGL() {
  const map = new maplibregl.Map({ container: "map", style: STYLES.streets, center: [DEFAULT_AREA.lon, DEFAULT_AREA.lat], zoom: 13, attributionControl: { compact: false, customAttribution: ATTRIB } });
  state.map = map; state.mapKind = "gl";
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
  await new Promise((res, rej) => { map.once("load", res); setTimeout(() => rej(new Error("map did not load in 10 s")), 10000); });
  addOverlaysGL();
  map.on("style.load", () => { addOverlaysGL(); setGrid(state.gridOn); });
  map.on("click", "cells-fill", (e) => selectCell(e.features[0].properties.id, false));
  map.on("mouseenter", "cells-fill", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "cells-fill", () => (map.getCanvas().style.cursor = ""));
  map.on("moveend", offerCheckHere);
  watchMapSize();
}
// The map can be set up while its step is hidden. When it becomes visible, resize it and fit the area.
function watchMapSize() {
  if (!window.ResizeObserver || state.sizeWatch) return;
  state.sizeWatch = new ResizeObserver(() => {
    const el = $("#map"); if (!mapReady() || !el.clientWidth || !el.clientHeight) return;
    state.mapKind === "gl" ? state.map.resize() : state.map.invalidateSize();
    if (state.needFit) drawArea(true);
  });
  state.sizeWatch.observe($("#map"));
}

// 2D map for computers without WebGL (older office PCs, some remote desktops)
const STOPS = [[0, "#2c4a43"], [12, "#3f6f5f"], [25, "#f2b45a"], [50, "#e8603c"]];
function gapHex(v) {
  v = Math.max(0, +v || 0); if (v >= 50) return STOPS[3][1];
  let i = 0; while (i < STOPS.length - 2 && v > STOPS[i + 1][0]) i++;
  const [a, ca] = STOPS[i], [b, cb] = STOPS[i + 1], t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  const h = (c) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16)); const x = h(ca), y = h(cb);
  return "#" + x.map((n, k) => Math.round(n + (y[k] - n) * t).toString(16).padStart(2, "0")).join("");
}
const fillOp = (n) => state.opacity * (n <= 1 ? 0.45 : n <= 20 ? 0.45 + (n - 1) / 19 * 0.25 : n <= 80 ? 0.7 + (n - 20) / 60 * 0.12 : 0.82);
function initLeaflet() {
  const map = L.map("map", { zoomControl: false }).setView([DEFAULT_AREA.lat, DEFAULT_AREA.lon], 13);
  state.map = map; state.mapKind = "leaflet";
  L.control.zoom({ position: "bottomright" }).addTo(map);
  map.attributionControl.setPrefix(false);
  state.baseLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, className: "base-streets", attribution: "Map © OpenStreetMap contributors" }).addTo(map);
  state.lightsLayer = L.tileLayer(GIBS_LIGHTS, { maxNativeZoom: 8, maxZoom: 19, opacity: 0.75, attribution: "Night lights: NASA Black Marble (GIBS)" });
  map.on("moveend", offerCheckHere);
  watchMapSize();
}
function drawLeafletCells() {
  const map = state.map;
  if (state.gridLayer) map.removeLayer(state.gridLayer);
  if (state.outlineLayer) map.removeLayer(state.outlineLayer);
  state.gridLayer = L.geoJSON(cellsGeoJSON(), {
    style: (f) => ({ fillColor: gapHex(f.properties.gap), fillOpacity: fillOp(f.properties.n), color: "rgba(12,16,22,0.22)", weight: 0.6 }),
    onEachFeature: (f, layer) => layer.on("click", () => selectCell(f.properties.id, false)),
  });
  if (state.gridOn) state.gridLayer.addTo(map);
  const a = state.area;
  state.outlineLayer = L.rectangle([[a.south, a.west], [a.north, a.east]], { color: "#8ED8C2", weight: 1.4, dashArray: "6 4", fill: false, interactive: false }).addTo(map);
  drawLeafletSel();
}
function drawLeafletSel() {
  if (state.selLayer) state.map.removeLayer(state.selLayer);
  const c = state.cells.find((x) => x.id === state.selectedId);
  state.selLayer = c ? L.rectangle([[c.south, c.west], [c.north, c.east]], { color: selColor(), weight: 3, fill: false, interactive: false }).addTo(state.map) : null;
}
const mapReady = () => state.map && state.map !== "pending";
function updateMapData() {
  if (!mapReady() || !state.area) return;
  const map = state.map;
  if (state.mapKind === "gl") {
    if (!map.getSource("cells")) return;
    map.getSource("cells").setData(cellsGeoJSON());
    map.getSource("outline").setData(areaOutline());
    map.getSource("sel").setData(selGeoJSON());
  } else drawLeafletCells();
  drawVisitsOnMap();
}
function drawArea(fit) {
  if (!mapReady() || !state.area) return;
  updateMapData();
  const a = state.area;
  state.suppressOffer = true;
  const el = $("#map");
  if (fit && (!el.clientWidth || !el.clientHeight)) { state.needFit = true; fit = false; }
  if (fit) {
    state.needFit = false;
    if (state.mapKind === "gl") state.map.fitBounds([[a.west, a.south], [a.east, a.north]], { padding: 30, duration: 600 });
    else state.map.fitBounds([[a.south, a.west], [a.north, a.east]], { padding: [30, 30] });
  }
  setTimeout(() => (state.suppressOffer = false), 1200);
}
function offerCheckHere() {
  if (state.suppressOffer || !state.area || !mapReady()) return;
  const c = state.map.getCenter(), lat = c.lat, lon = c.lng, a = state.area;
  const inside = lat > a.south && lat < a.north && lon > a.west && lon < a.east;
  $("#check-here").hidden = inside || state.map.getZoom() < 11 || !(lat >= SA.s && lat <= SA.n && lon >= SA.w && lon <= SA.e);
}
function setGrid(on) {
  state.gridOn = on;
  const btn = $("#toggle-grid");
  btn.setAttribute("aria-pressed", String(!on));
  btn.textContent = on ? "Hide heatmap" : "Show heatmap";
  btn.classList.toggle("on", on);
  $("#legend").classList.toggle("dim", !on);
  if (!mapReady()) return;
  const map = state.map;
  if (state.mapKind === "gl") ["cells-fill", "cells-line"].forEach((l) => map.getLayer(l) && map.setLayoutProperty(l, "visibility", on ? "visible" : "none"));
  else if (state.gridLayer) { if (on) state.gridLayer.addTo(map); else map.removeLayer(state.gridLayer); if (state.selLayer) state.selLayer.bringToFront(); }
}
function setOpacity(v) {
  state.opacity = v;
  if (!mapReady()) return;
  const map = state.map;
  if (state.mapKind === "gl") { if (map.getLayer("cells-fill")) map.setPaintProperty("cells-fill", "fill-opacity", fillOpacityExpr()); }
  else if (state.gridLayer) state.gridLayer.setStyle((f) => ({ fillOpacity: fillOp(f.properties.n) }));
}
function setBase(b) {
  state.base = b; store.set("gt_base", b);
  $$("[data-base]").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.base === b)));
  if (!mapReady()) return;
  if (state.mapKind === "gl") state.map.setStyle(STYLES[b]);
  else { const el = state.baseLayer.getContainer(); el.classList.toggle("base-dark", b === "dark"); el.classList.toggle("base-streets", b !== "dark"); drawLeafletSel(); }
}
function setLights(on) {
  if (!mapReady()) return;
  const map = state.map;
  if (state.mapKind === "gl") { if (map.getLayer("lights")) map.setLayoutProperty("lights", "visibility", on ? "visible" : "none"); }
  else { if (on) state.lightsLayer.addTo(map); else map.removeLayer(state.lightsLayer); if (state.gridLayer && map.hasLayer(state.gridLayer)) state.gridLayer.bringToFront(); }
}
function wireMapControls() {
  if (state.wired) return; state.wired = true;
  $("#toggle-grid").addEventListener("click", () => setGrid(!state.gridOn));
  $("#opacity").addEventListener("input", (e) => setOpacity(+e.target.value / 100));
  $("#lyr-lights").addEventListener("change", (e) => setLights(e.target.checked));
  $("#check-here").addEventListener("click", () => { const c = state.map.getCenter(); $("#q").value = ""; openArea(c.lat, c.lng, +$("#q-radius").value, null); });
  document.addEventListener("keydown", (e) => { if (e.key && e.key.toLowerCase() === "h" && !e.metaKey && !e.ctrlKey && !e.target.closest("input, textarea, select")) setGrid(!state.gridOn); });
}

// ---------- block card (light answer card under the map) ----------
function resetCard() {
  $("#cell-card").innerHTML = `<p class="gt-empty">Pick a block on the map, or a hotspot in the list, to see its streets, directions and figures here.</p>`;
}
function selectCell(id, fly) {
  const c = state.cells.find((x) => x.id === id);
  if (!c || !mapReady()) return;
  state.selectedId = id;
  if (state.mapKind === "gl") { state.map.getSource("sel")?.setData(selGeoJSON()); if (fly) state.map.flyTo({ center: [c.lon, c.lat], zoom: 16, speed: 0.9 }); }
  else { drawLeafletSel(); if (fly) state.map.flyTo([c.lat, c.lon], 16, { duration: 1 }); }
  if (fly) { state.suppressOffer = true; setTimeout(() => (state.suppressOffer = false), 1800); }
  $$("#hot-list button").forEach((li) => li.setAttribute("aria-pressed", String(li.dataset.cell === id)));
  const isHot = c.n >= 12 && c.gapPct >= 30;
  const job = state.jobs.find((j) => j.id === id);
  const card = $("#cell-card");
  card.innerHTML = `
    <div class="ml-cardtop"><span class="ml-badge ${isHot ? "high" : "none"}">${isHot ? "Hotspot" : "Not a hotspot"}</span>${latestVisit(c.id) ? `<span class="ml-badge gt-checked">Checked ${shortDate(latestVisit(c.id).created_at)}</span>` : ""}
      <h2>${esc(placeName(c))}</h2>
      <p class="ml-meta">A block of about 280 m by 250 m${state.areaName ? ` in ${esc(state.areaName)}` : ""}. Reference ${gridRef(c)}.</p></div>
    <div class="gt-find">
      <h3>How to find it</h3>
      <p><b>GPS point at the centre:</b> ${gps(c)} <button class="ml-copy" type="button" data-copy="${gps(c)}">Copy</button></p>
      ${c.ad ? `<p><b>Nearest house number on the map:</b> ${esc(c.ad)}</p>` : ""}
      ${c.st.length ? `<p><b>Streets in this block:</b> ${esc(c.st.join(", "))}</p>` : `<p>No street names are mapped in this block, so use the GPS point.</p>`}
      <div class="pd-btns"><a class="btn btn-primary" href="${gmaps(c.lat, c.lon)}" target="_blank" rel="noopener">Directions in Google Maps</a></div>
    </div>
    <div class="ml-fact"><span class="ml-txt">Estimated loss a month<small>${fmtR(c.gapR)} a year, at R${state.settings.tariff.toFixed(2)} per kWh</small></span><span class="ml-num">${fmtR(c.gapR / 12)}</span></div>
    <div class="ml-fact"><span class="ml-txt">Expected electricity not billed</span><span class="ml-num">${Math.round(c.gapPct)}<small>%</small></span></div>
    <div class="gt-mini">
      <div><span>Buildings</span><b>${c.n}</b></div>
      <div><span>Accounts billed${state.billing ? "" : " (sample)"}</span><b>${fmtN(c.accounts)}</b></div>
      <div><span>Expected a year</span><b>${fmtKwh(c.exp12)}</b></div>
      <div><span>Billed a year${state.billing ? "" : " (sample)"}</span><b>${fmtKwh(c.billed12)}</b></div>
    </div>
    ${state.billing && !c.accounts ? `<ul class="gt-flags"><li><b>No accounts</b> from your file fall in this block. Check first whether Eskom supplies it directly, or whether its accounts are missing a location.</li></ul>` : ""}
    ${state.billing && (c.zero || c.disc || c.est) ? `<ul class="gt-flags">${c.zero ? `<li><b>${c.zero}</b> accounts here billed or bought nothing in 12 months</li>` : ""}${c.disc ? `<li><b>${c.disc}</b> disconnected or blocked accounts</li>` : ""}${c.est ? `<li><b>${c.est}</b> accounts mostly on estimated readings</li>` : ""}</ul>` : ""}
    ${c.months ? `<h3>Month by month${state.billing ? "" : " (sample)"}</h3><p class="gt-cap"><i class="e"></i>Expected <i class="b"></i>Billed, ${state.billing ? `${esc(state.billing.months[0])} to ${esc(state.billing.months[11])}` : "July 2025 to June 2026"}</p>${barChart(c)}` : ""}
    ${visitsHere(c)}
    <div class="pd-btns gt-cardbtns"><button class="btn btn-primary" type="button" id="open-visit">Record a crew visit</button><button class="btn ${job ? "btn-ghost" : "btn-primary"}" type="button" id="add-job" ${job ? "disabled" : ""}>${job ? "On the inspection list" : "Add to the inspection list"}</button></div>
    <div id="visit-slot"></div>`;
  $("[data-copy]", card).addEventListener("click", (e) => { navigator.clipboard?.writeText(e.target.dataset.copy); e.target.textContent = "Copied"; });
  const btn = $("#add-job");
  if (!job) btn.addEventListener("click", () => { addJob(c); btn.textContent = "Added to the inspection list"; btn.disabled = true; btn.className = "btn btn-ghost"; renderAct(); });
  const tgt = { id: c.id, lat: c.lat, lon: c.lon, place: placeName(c), area: state.areaName };
  $("#open-visit").addEventListener("click", () => openVisitForm(tgt, $("#visit-slot"), $("#open-visit")));
  if (state.visitFormFor === id) openVisitForm(tgt, $("#visit-slot"), $("#open-visit"));
  if (fly && window.innerWidth < 900) card.scrollIntoView({ behavior: "smooth", block: "start" });
}
function barChart(c) {
  const W = 298, H = 96, pad = 4, n = 12, bw = (W - pad * 2) / n;
  const exp = MONTHS.map((mm) => c.expMonth * (SEASON[mm.m] ?? 1));
  const max = Math.max(1, ...exp, ...c.months);
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Expected and billed use by month">${c.months.map((b, i) => {
    const x = pad + i * bw, he = (exp[i] / max) * (H - 14), hb = (b / max) * (H - 14);
    return `<rect x="${x + 2}" y="${H - 12 - he}" width="${bw - 4}" height="${he}" rx="2" fill="#06080B" opacity="0.12"/><rect x="${x + 5}" y="${H - 12 - hb}" width="${bw - 10}" height="${hb}" rx="2" fill="#B86E12"/><text x="${x + bw / 2}" y="${H - 1}" font-size="8" fill="#5b6168" text-anchor="middle" font-family="Inter">${MONTHS[i].label}</text>`;
  }).join("")}</svg>`;
}

// ---------- 3. act ----------
function addJob(c) {
  if (state.jobs.some((j) => j.id === c.id)) return;
  state.jobs.push({ id: c.id, place: placeName(c), streets: c.st, suburb: c.pl, address: c.ad, ref: gridRef(c), area: state.areaName,
    lat: +c.lat.toFixed(6), lon: +c.lon.toFixed(6), n: c.n, gapPct: Math.round(c.gapPct), gapR: Math.round(c.gapR),
    sample: !state.billing, status: "Planned", note: "", added: new Date().toISOString() });
  store.set("gt_jobs", state.jobs);
}
function renderAct() {
  state.jobs.sort((x, y) => (y.gapR || 0) - (x.gapR || 0));
  const topN = 15, rec = +$("#rec").value / 100;
  $("#rec-label").textContent = `${Math.round(rec * 100)}%`;
  $("#topn-label").textContent = topN;
  const top = state.hot.slice(0, topN);
  const stake = top.reduce((s, c) => s + c.gapR, 0), kwh = top.reduce((s, c) => s + c.gapK, 0);
  $("#act-area").textContent = state.area ? `For ${state.areaName}, using ${state.billing ? "your billing file" : "sample billing"}.` : "Choose an area first.";
  $("#act-kpis").innerHTML = tiles([
    [fmtR(stake), `a year at stake in the top ${top.length} hotspots`],
    [fmtR(stake * rec), "a year recovered at this rate"],
    [fmtKwh(kwh * rec), "a year billed again"],
  ]);
  $("#tariff-note").textContent = `Uses R${state.settings.tariff.toFixed(2)} per kWh${state.settings.tariff === TARIFF_DEFAULT ? ` (${TARIFF_SOURCE})` : ""} and ${state.settings.kwh} kWh per building a month. You can change both in step 4.`;
  renderVisits();
  const sugg = top.filter((c) => !state.jobs.some((j) => j.id === c.id)).slice(0, 8);
  const rowsJobs = state.jobs.map((j, i) => `<tr>
      <td class="l"><b>${esc(j.place)}</b><small>${esc(j.area)} · GPS ${j.lat.toFixed(5)}, ${j.lon.toFixed(5)}${j.address ? ` · near ${esc(j.address)}` : ""}</small></td>
      <td>${j.n}</td><td>${j.gapPct}%${j.sample ? "<small>sample</small>" : ""}</td><td>${fmtR(j.gapR / 12)}</td>
      <td class="l gt-status">${jobStatus(j)}</td>
      <td class="l gt-acts"><a class="pd-btn" href="${gmaps(j.lat, j.lon)}" target="_blank" rel="noopener">Directions</a><button class="pd-btn on" type="button" data-visit="${i}">Record visit</button><button class="pd-btn" type="button" data-goto="${i}">Show on map</button><button class="pd-btn quiet" type="button" data-del="${i}">Remove</button></td>
      <td class="gt-vcell" data-vslot="${i}"></td></tr>`).join("");
  const rowsSugg = sugg.map((c) => `<tr class="gt-sugg">
      <td class="l"><b>${esc(placeName(c))}</b><small>${esc(state.areaName)} · GPS ${gps(c)}</small></td>
      <td>${c.n}</td><td>${Math.round(c.gapPct)}%</td><td>${fmtR(c.gapR / 12)}</td>
      <td class="l"><span class="pd-tag">Suggested</span></td>
      <td class="l gt-acts"><button class="pd-btn on" type="button" data-add="${c.id}">Add to list</button><button class="pd-btn" type="button" data-gotocell="${c.id}">Show on map</button></td></tr>`).join("");
  $("#job-table tbody").innerHTML = (rowsJobs + rowsSugg) || `<tr><td colspan="6" class="l">Choose an area in step 1 to see suggested jobs.</td></tr>`;
  $("#job-count").textContent = state.jobs.length ? `${state.jobs.length} on the list. The list is saved in this browser.` : "Nothing on the list yet. Add the suggested hotspots below, or any block from the map.";
  $("#export-jobs").disabled = !state.jobs.length;
  store.set("gt_jobs", state.jobs);
  $$("[data-del]").forEach((b) => b.addEventListener("click", () => { state.jobs.splice(+b.dataset.del, 1); store.set("gt_jobs", state.jobs); renderAct(); }));
  $$("[data-add]").forEach((b) => b.addEventListener("click", () => { const c = state.cells.find((x) => x.id === b.dataset.add); if (c) addJob(c); renderAct(); }));
  $$("[data-gotocell]").forEach((b) => b.addEventListener("click", () => { goTo("locate-body"); selectCell(b.dataset.gotocell, true); }));
  $$("[data-visit]").forEach((b) => b.addEventListener("click", () => { const j = state.jobs[+b.dataset.visit]; openVisitForm({ id: j.id, lat: j.lat, lon: j.lon, place: j.place, area: j.area }, $(`[data-vslot="${b.dataset.visit}"]`), b); }));
  $$("[data-goto]").forEach((b) => b.addEventListener("click", async () => {
    const j = state.jobs[+b.dataset.goto];
    const k = j.id.split("|")[0], [la, lo, r] = k.split(",").map(Number);
    if (state.area?.key !== k) await openArea(la, lo, r, j.area, false);
    goTo("locate-body"); selectCell(j.id, true);
  }));
}
function exportJobs() {
  const cols = ["Place", "Streets in the square", "Suburb", "Nearest numbered address", "Area", "Grid ref", "Latitude", "Longitude", "Google Maps", "Buildings", "% not billed", "Rand lost a month", "Rand lost a year", "Billing", "Latest crew visit", "Crew note", "Added"];
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [cols.map(q).join(",")].concat(state.jobs.map((j) => [j.place, (j.streets || []).join("; "), j.suburb, j.address, j.area, j.ref, j.lat, j.lon, gmaps(j.lat, j.lon), j.n, j.gapPct, Math.round(j.gapR / 12), j.gapR, j.sample ? "sample" : "municipal file", latestVisit(j.id) ? OUTCOMES[latestVisit(j.id).outcome].label : "Not visited", latestVisit(j.id)?.note || "", j.added.slice(0, 10)].map(q).join(",")));
  download(`gridtrace-inspection-list-${new Date().toISOString().slice(0, 10)}.csv`, lines.join("\n"));
}
$("#rec").addEventListener("input", renderAct);
$("#export-jobs").addEventListener("click", exportJobs);
$("#print-jobs").addEventListener("click", () => { document.body.classList.add("print-jobs"); window.print(); setTimeout(() => document.body.classList.remove("print-jobs"), 500); });

// ---------- crew visits ----------
// Crews record what they found at a hotspot. Visits are saved to Supabase under a random team code,
// so everyone with the crew link sees the same results. There is no public read: only the team code reads its visits.
const OUTCOMES = {
  illegal: { label: "Illegal connection", problem: true, color: "#7C3AED" },
  tampered: { label: "Tampered or bypassed meter", problem: true, color: "#7C3AED" },
  empty: { label: "Empty building", problem: false, color: "#0C1016" },
  fine: { label: "All fine", problem: false, color: "#0C1016" },
  other: { label: "Something else", problem: false, color: "#0C1016" },
};
const TEAM_RE = /^[a-z0-9]{16,40}$/;
const PHOTO_BUCKET = "gt-visit-photos";
const photoUrl = (path) => `${CFG.supabaseUrl}/storage/v1/object/public/${PHOTO_BUCKET}/${path}`;
function initTeam() {
  const fromUrl = new URLSearchParams(location.search).get("team");
  let t = fromUrl && TEAM_RE.test(fromUrl) ? fromUrl : store.get("gt_team", null);
  if (!t || !TEAM_RE.test(t)) {
    const b = crypto.getRandomValues(new Uint8Array(24));
    t = [...b].map((x) => "abcdefghijklmnopqrstuvwxyz0123456789"[x % 36]).join("");
  }
  state.team = t; store.set("gt_team", t);
  $("#copy-crew-link").addEventListener("click", (e) => {
    const a = state.area, u = `${location.origin}${location.pathname}?team=${state.team}${a ? `#area@${(+a.lat).toFixed(4)},${(+a.lon).toFixed(4)},${a.radius_km}` : ""}`;
    navigator.clipboard?.writeText(u).then(() => (e.target.textContent = "Crew link copied"), () => prompt("Copy this link for your crews", u));
  });
  $("#toggle-sample-visits").addEventListener("click", () => { state.sampleVisits = !state.sampleVisits; afterVisitsChange(); });
}
async function loadVisits() {
  const { data, error } = await sb.rpc("gt_team_visits", { p_team: state.team });
  if (error) { console.warn(error); $("#visit-note").textContent = "Crew visits could not be loaded just now. Please refresh in a minute."; return; }
  state.visits = data || [];
  afterVisitsChange();
}
function afterVisitsChange() {
  const steps = [renderActStatusOnly, renderVisits, drawVisitsOnMap, () => state.area && renderSide(),
    () => state.selectedId && $("#cell-card .ml-cardtop") && selectCell(state.selectedId, false)];
  for (const f of steps) { try { f(); } catch (e) { console.warn("refresh after visits", e); } }
}
function renderActStatusOnly() { $$("#job-table .gt-status").forEach((td, i) => { const j = state.jobs[i]; if (j) td.innerHTML = jobStatus(j); }); }
// Sample visits, made up from the top hotspots so the results can be seen before any crew goes out. Never saved.
function sampleVisits() {
  const pick = ["illegal", "fine", "tampered", "illegal", "empty", "illegal", "fine", "other"];
  return state.hot.slice(0, 8).map((c, i) => ({
    id: `sample-${i}`, sample: true, cell_id: c.id, area: state.areaName, place: placeName(c), lat: c.lat, lon: c.lon,
    outcome: pick[i], connections: pick[i] === "illegal" ? 1 + (i % 3) : pick[i] === "tampered" ? 1 : 0,
    note: { illegal: "Cable run from a neighbour's meter box", tampered: "Seal broken, meter bypassed", empty: "House locked, no one living there", fine: "Meters match the buildings", other: "Backyard rooms on one prepaid meter" }[pick[i]],
    photo_path: null, kwh_month: state.settings.kwh, tariff: state.settings.tariff,
    created_at: new Date(Date.now() - (i + 1) * 86400000 * 1.5).toISOString(),
  }));
}
const allVisits = () => (state.sampleVisits ? sampleVisits() : []).concat(state.visits);
const latestVisit = (cellId) => allVisits().find((v) => v.cell_id === cellId);
const recoveredMonth = (v) => (OUTCOMES[v.outcome]?.problem ? (v.connections || 0) * (v.kwh_month ?? state.settings.kwh) * (v.tariff ?? state.settings.tariff) : 0);
const shortDate = (t) => new Date(t).toLocaleDateString("en-ZA", { day: "numeric", month: "short" });
function jobStatus(j) {
  const v = latestVisit(j.id);
  if (!v) return `<span class="gt-vtag none">Not visited yet</span>`;
  return `<span class="gt-vtag ${OUTCOMES[v.outcome].problem ? "bad" : "ok"}">${esc(OUTCOMES[v.outcome].label)}${v.connections ? ` × ${v.connections}` : ""}</span><small>${shortDate(v.created_at)}${v.sample ? " · sample" : ""}${v.note ? ` · ${esc(v.note)}` : ""}</small>`;
}
function renderVisits() {
  const vs = allVisits(), problems = vs.filter((v) => OUTCOMES[v.outcome]?.problem);
  const conns = problems.reduce((s, v) => s + (v.connections || 0), 0), rec = vs.reduce((s, v) => s + recoveredMonth(v), 0);
  const smp = state.sampleVisits ? " (sample)" : "";
  $("#toggle-sample-visits").textContent = state.sampleVisits ? "Hide sample results" : "Show sample results";
  $("#toggle-sample-visits").hidden = !state.hot.length && !state.sampleVisits;
  $("#visit-sub").textContent = vs.length ? `${vs.length} visit${vs.length === 1 ? "" : "s"} recorded${state.sampleVisits ? ", including made-up sample visits" : ""}. Crews record visits from any hotspot card.` : "No visits yet. Send the crew link to your crews, and they record what they find from any hotspot card.";
  $("#visit-kpis").innerHTML = tiles([
    [fmtN(vs.length), `visits recorded${smp}`],
    [fmtN(conns), `illegal connections and tampered meters found${smp}`],
    [fmtR(rec), `recovered so far, a month${smp}`],
    [fmtR(rec * 12), `recovered so far, a year${smp}`],
  ]);
  $("#visit-note").textContent = `Each illegal connection or tampered meter counts as one household's typical use (${state.settings.kwh} kWh a month) at R${state.settings.tariff.toFixed(2)} per kWh, once it is fixed and billed. Empty buildings and "all fine" visits add nothing.`;
  $("#visit-list").innerHTML = vs.slice(0, 40).map((v) => `
    <li><div class="gt-vmain"><span class="gt-vtag ${OUTCOMES[v.outcome].problem ? "bad" : "ok"}">${esc(OUTCOMES[v.outcome].label)}${v.connections ? ` × ${v.connections}` : ""}</span>${v.sample ? `<span class="pd-tag">Sample</span>` : ""}
      <b>${esc(v.place || "A hotspot")}</b><small>${esc(v.area || "")} · ${shortDate(v.created_at)}${recoveredMonth(v) ? ` · about ${fmtR(recoveredMonth(v))} a month` : ""}</small>
      ${v.note ? `<p>${esc(v.note)}</p>` : ""}</div>
      ${v.photo_path ? `<a class="gt-vphoto" href="${photoUrl(v.photo_path)}" target="_blank" rel="noopener"><img src="${photoUrl(v.photo_path)}" alt="Photo the crew took" loading="lazy"></a>` : ""}
      <div class="gt-vacts"><button class="pd-btn" type="button" data-vgo="${esc(v.cell_id)}">Show on map</button>${v.sample ? "" : `<button class="pd-btn quiet" type="button" data-vdel="${v.id}">Delete</button>`}</div></li>`).join("");
  $$("[data-vgo]").forEach((b) => b.addEventListener("click", async () => {
    const id = b.dataset.vgo, k = id.split("|")[0], [la, lo, r] = k.split(",").map(Number), v = allVisits().find((x) => x.cell_id === id);
    if (state.area?.key !== k) await openArea(la, lo, r, v?.area || null, false);
    goTo("locate-body"); selectCell(id, true);
  }));
  $$("[data-vdel]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("Delete this visit for everyone on your team?")) return;
    const { error } = await sb.rpc("gt_delete_visit", { p_team: state.team, p_id: b.dataset.vdel });
    if (error) { b.textContent = "Could not delete"; return; }
    state.visits = state.visits.filter((v) => v.id !== b.dataset.vdel); afterVisitsChange();
  }));
}
function visitsHere(c) {
  const vs = allVisits().filter((v) => v.cell_id === c.id);
  if (!vs.length) return "";
  return `<h3>Crew visits here</h3><ul class="gt-vhere">${vs.slice(0, 5).map((v) => `<li><span class="gt-vtag ${OUTCOMES[v.outcome].problem ? "bad" : "ok"}">${esc(OUTCOMES[v.outcome].label)}${v.connections ? ` × ${v.connections}` : ""}</span> ${shortDate(v.created_at)}${v.sample ? " · sample" : ""}${v.note ? ` · ${esc(v.note)}` : ""}${v.photo_path ? `<a class="gt-vthumb" href="${photoUrl(v.photo_path)}" target="_blank" rel="noopener"><img src="${photoUrl(v.photo_path)}" alt="Photo the crew took" loading="lazy"></a>` : ""}</li>`).join("")}</ul>`;
}
function visitsGeoJSON() {
  const seen = new Set(), feats = [];
  for (const v of allVisits()) {
    if (seen.has(v.cell_id)) continue; seen.add(v.cell_id);
    feats.push({ type: "Feature", properties: { cell: v.cell_id, color: OUTCOMES[v.outcome].color }, geometry: { type: "Point", coordinates: [v.lon, v.lat] } });
  }
  return { type: "FeatureCollection", features: feats };
}
function drawVisitsOnMap() {
  if (!mapReady()) return;
  const map = state.map;
  if (state.mapKind === "gl") { map.getSource("visits")?.setData(visitsGeoJSON()); return; }
  if (state.visitLayer) map.removeLayer(state.visitLayer);
  state.visitLayer = L.layerGroup(visitsGeoJSON().features.map((f) => L.circleMarker([f.geometry.coordinates[1], f.geometry.coordinates[0]], { radius: 7, color: "#fff", weight: 2, fillColor: f.properties.color, fillOpacity: 1 })
    .on("click", () => selectCell(f.properties.cell, false)))).addTo(map);
}
function toast(text) {
  let t = $("#gt-toast");
  if (!t) { t = document.createElement("div"); t.id = "gt-toast"; t.className = "gt-toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
  t.textContent = text; t.classList.add("on"); clearTimeout(t.hideTimer); t.hideTimer = setTimeout(() => t.classList.remove("on"), 3500);
}
function openVisitForm(c, slot, openBtn) {
  state.visitFormFor = null;
  if (!slot) return;
  const old = $("#visit-form"); if (old && old.parentElement !== slot) old.parentElement.textContent = "";
  $$("[data-visit], #open-visit").forEach((b) => (b.hidden = false));
  if (openBtn) openBtn.hidden = true;
  slot.innerHTML = `
    <form class="gt-vform" id="visit-form">
      <h3>What did the crew find?</h3>
      <div class="gt-vopts" role="radiogroup" aria-label="What the crew found">${Object.entries(OUTCOMES).map(([k, o]) => `<label><input type="radio" name="outcome" value="${k}" required> ${o.label}</label>`).join("")}</div>
      <div class="pd-field" id="vconn-wrap" hidden><label for="vconn">How many connections or meters?</label><input class="pd-input" type="number" id="vconn" min="1" max="50" value="1" inputmode="numeric"></div>
      <div class="pd-field"><label for="vnote">Note (optional)</label><textarea class="pd-input" id="vnote" rows="2" maxlength="500" placeholder="For example: cable run from a neighbour's meter box"></textarea></div>
      <div class="pd-field"><label class="gt-file" for="vphoto">Add a photo (optional)</label><input type="file" id="vphoto" accept="image/*" capture="environment" hidden><span class="gt-hint" id="vphoto-name">Photograph the meter or connection, not people. Leave names, ID and phone numbers out of the note.</span></div>
      <div class="pd-btns"><button class="btn btn-primary" type="submit" id="vsave">Save visit</button><button class="btn btn-ghost" type="button" id="vcancel">Cancel</button></div>
      <p class="gt-hint" id="vmsg" role="status"></p>
    </form>`;
  const form = $("#visit-form");
  form.addEventListener("change", (e) => { if (e.target.name === "outcome") $("#vconn-wrap").hidden = !OUTCOMES[e.target.value].problem; });
  $("#vphoto").addEventListener("change", (e) => { const f = e.target.files?.[0]; $("#vphoto-name").textContent = f ? `Photo added: ${f.name}` : ""; });
  $("#vcancel").addEventListener("click", () => { slot.textContent = ""; if (openBtn) openBtn.hidden = false; });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const outcome = form.outcome.value, msg = $("#vmsg"), btn = $("#vsave");
    if (!outcome) { msg.textContent = "Pick what the crew found."; return; }
    btn.disabled = true; msg.textContent = "Saving…";
    try {
      let photo_path = null;
      const file = $("#vphoto").files?.[0];
      if (file) {
        msg.textContent = "Saving the photo…";
        const blob = await shrinkPhoto(file);
        photo_path = `${state.team}/${crypto.randomUUID()}.jpg`;
        const up = await sb.storage.from(PHOTO_BUCKET).upload(photo_path, blob, { contentType: "image/jpeg", upsert: false });
        if (up.error) throw up.error;
      }
      const row = {
        team: state.team, cell_id: c.id, area: (c.area || "").slice(0, 120), place: (c.place || "").slice(0, 200), lat: +c.lat.toFixed(6), lon: +c.lon.toFixed(6),
        outcome, connections: OUTCOMES[outcome].problem ? Math.min(50, Math.max(1, Math.round(+$("#vconn").value || 1))) : 0,
        note: $("#vnote").value.trim().slice(0, 500) || null, photo_path, kwh_month: state.settings.kwh, tariff: state.settings.tariff,
      };
      const { error } = await sb.from("gt_visits").insert(row);
      if (error) throw error;
      const inCard = slot.id === "visit-slot", label = esc(OUTCOMES[outcome].label);
      slot.innerHTML = inCard ? "" : `<p class="gt-saved">Saved: ${label}. This job is now marked as checked.</p>`;
      if (openBtn) openBtn.hidden = false;
      await loadVisits();
      toast(`Visit saved: ${OUTCOMES[outcome].label}`);
      if (inCard) { const card = $("#cell-card"); card.insertAdjacentHTML("beforeend", `<p class="gt-saved">Saved: ${label}. This block is now marked as checked on the map and in the crew list.</p>`); card.scrollIntoView({ behavior: "smooth", block: "start" }); }
    } catch (err) {
      console.warn(err);
      btn.disabled = false;
      msg.textContent = "The visit could not be saved. Check the phone's signal and press Save again.";
    }
  });
  form.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
// Shrink a phone photo to at most 1280 px and re-save it as JPEG. Re-saving also drops the photo's hidden location data.
async function shrinkPhoto(file) {
  const img = await createImageBitmap(file);
  for (const [max, q] of [[1280, 0.72], [960, 0.6], [720, 0.5]]) {
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const cv = document.createElement("canvas"); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
    cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
    const blob = await new Promise((r) => cv.toBlob(r, "image/jpeg", q));
    if (blob && blob.size < 580000) return blob;
  }
  throw new Error("photo too large");
}

// ---------- settings ----------
function initSettings() {
  if (state.settings.tariff === 2.6) { state.settings.tariff = TARIFF_DEFAULT; store.set("gt_settings", state.settings); }
  $("#set-kwh").value = state.settings.kwh; $("#set-tariff").value = state.settings.tariff;
  const save = () => {
    const kwh = Math.min(3000, Math.max(20, +$("#set-kwh").value || 300)), tariff = Math.min(20, Math.max(0.2, +$("#set-tariff").value || TARIFF_DEFAULT));
    state.settings = { kwh, tariff }; store.set("gt_settings", state.settings); refreshAfterChange();
  };
  $("#set-kwh").addEventListener("change", save); $("#set-tariff").addEventListener("change", save);
  $("#billing-file").addEventListener("change", (e) => { const f = e.target.files?.[0]; if (f) loadBillingFile(f); e.target.value = ""; });
  $("#erf-file").addEventListener("change", (e) => { const f = e.target.files?.[0]; if (f) loadErfFile(f); e.target.value = ""; });
  $("#billing-use").addEventListener("click", applyMapping);
  $("#billing-cancel").addEventListener("click", () => { $("#billing-map").hidden = true; $("#erf-step").hidden = true; $("#billing-msg").textContent = ""; });
  $("#billing-template").addEventListener("click", () => download("gridtrace-billing-template.csv", TEMPLATE));
  $("#erf-template").addEventListener("click", () => download("gridtrace-erf-locations-template.csv", "erf_number,latitude,longitude\n4512,-27.66881,27.23390\n4513,-27.66874,27.23412\n"));
  $("#billing-clear").addEventListener("click", () => { state.billing = null; pending.erf = null; refreshAfterChange(); drawReport(); $("#billing-msg").textContent = ""; });
}

// ---------- start ----------
function areaFromHash() {
  const m = location.hash.match(/^#(?:area|locate)@(-?\d+\.\d+),(\d+\.\d+),(\d(?:\.5)?)$/);
  return m ? { lat: +m[1], lon: +m[2], r: +m[3], name: null } : null;
}
drawSteps();
initTeam();
initSearch(); initSettings(); renderAct(); loadVisits();
loadFinance().then(initScreen).catch((e) => {
  console.error(e);
  $("#screen-kpis").innerHTML = `<li><b>–</b><span>The municipal figures could not be loaded just now. Please refresh in a minute.</span></li>`;
});
const fromHash = areaFromHash();
const first = fromHash || store.get("gt_last_area", null) || DEFAULT_AREA;
$("#q-radius").value = String(Math.min(3, Math.max(1, Math.round(first.r))));
if (fromHash) go(2);
initMap().then(() => openArea(first.lat, first.lon, first.r, first.name || null, !!fromHash));
