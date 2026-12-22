import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const CFG = window.ELH_CONFIG;
const sb = createClient(CFG.supabaseUrl, CFG.supabaseKey);
const $ = (s, el = document) => el.querySelector(s);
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

const state = { finance: [], pilot: null, cells: [], hot: [], inspections: [], local: JSON.parse(localStorage.getItem("elh_jobs") || "[]"), map: null, mapKind: null, selected: null };

// ---------- tabs ----------
function showTab(name) {
  document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
  document.querySelectorAll(".tab").forEach((t) => (t.hidden = t.id !== `tab-${name}`));
  if (name === "locate") initMap();
  if (name === "act") renderAct();
  history.replaceState(null, "", `#${name}`);
}
document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));

// ---------- data ----------
async function fetchAll(table, select, filter) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    let q = sb.from(table).select(select).range(from, from + 999);
    if (filter) q = filter(q);
    const { data, error } = await q;
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}

async function load() {
  const [finance, pilotRes, cells, insp, runs] = await Promise.all([
    fetchAll("elh_municipal_finance", "*"),
    sb.from("elh_pilot_areas").select("*").eq("id", CFG.pilotId).single(),
    fetchAll("elh_hotspots", "*", (q) => q.eq("pilot_id", CFG.pilotId)),
    sb.from("elh_inspections").select("*").eq("pilot_id", CFG.pilotId).order("id"),
    sb.from("elh_ingest_runs").select("job,status,finished_at").eq("status", "ok").order("id", { ascending: false }).limit(10),
  ]);
  state.finance = finance;
  state.pilot = pilotRes.data;
  state.cells = cells.filter((c) => c.building_count > 0);
  state.inspections = insp.data || [];
  state.hot = state.cells
    .filter((c) => c.building_count >= 12 && c.gap_pct >= 30)
    .sort((a, b) => b.gap_rand_12m - a.gap_rand_12m);
  const last = (job) => (runs.data || []).find((r) => r.job === job)?.finished_at;
  const d = (t) => (t ? new Date(t).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" }) : "not yet");
  $("#screen-source").textContent = `National Treasury, Municipal Money · audited actuals · read ${d(last("treasury"))}`;
  $("#data-fresh").textContent = `Municipal figures read from National Treasury on ${d(last("treasury"))}. Buildings read from OpenStreetMap on ${d(last("buildings"))}. Both refresh from the cloud data job.`;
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
  return { rows, both, comparable, mid, left: both.length - comparable.length };
}

function renderScreen() {
  const year = +$("#f-year").value, prov = $("#f-prov").value, show = $("#f-show").value;
  const { comparable, mid, left } = screenRows(year);
  const pool = comparable.filter((r) => !prov || r.province === prov);
  const over = pool.filter((r) => r.ratio > 1).length;
  const gapSum = pool.reduce((s, r) => s + r.gap, 0);
  $("#screen-kpis").innerHTML = [
    [pool.length, `municipalities compared, ${fyLabel(year)}`],
    [`R${mid.toFixed(2)}`, "middle value: bulk bought per R1 billed, all of South Africa"],
    [`${over}`, "paid more for bulk electricity than they billed"],
    [fmtR(gapSum), "would be billed if each matched the middle value"],
  ].map(([v, l]) => `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div></div>`).join("");

  const sorted = [...pool].sort((a, b) => (show === "rand" ? b.gap - a.gap : b.ratio - a.ratio));
  const top = sorted.slice(0, 15);
  const pilot = pool.find((r) => r.demarcation_code === state.pilot?.demarcation_code);
  if (pilot && !top.includes(pilot)) top.push(pilot);
  $("#rank-table tbody").innerHTML = top.map((r) => {
    const isPilot = r === pilot;
    const pct = Math.min(100, (r.ratio / 2.5) * 100), mark = (1 / 2.5) * 100;
    return `<tr class="${isPilot ? "pilot" : ""}">
      <td class="num">${sorted.indexOf(r) + 1}</td>
      <td>${esc(r.name)}${isPilot ? ' <span class="pill pill-real">Pilot area</span>' : ""}</td>
      <td class="muted">${esc(r.province)}</td>
      <td class="num">${fmtR(r.elec_billed_zar)}</td>
      <td class="num">${fmtR(r.bulk_purchases_zar)}</td>
      <td class="num"><span class="ratio"><span class="bar"><i class="${r.ratio > 1 ? "over" : ""}" style="width:${pct}%"></i><b style="left:${mark}%"></b></span>R${r.ratio.toFixed(2)}</span></td>
      <td class="num">${r.gap > 0 ? fmtR(r.gap) : "–"}</td>
      <td>${isPilot ? '<button class="btn btn-primary" data-open-pilot>Find the hotspots</button>' : ""}</td>
    </tr>`;
  }).join("");
  const pb = $("[data-open-pilot]");
  if (pb) pb.addEventListener("click", () => showTab("locate"));
  $("#rank-note").textContent = `${left} municipalities left out because the two figures are too far apart to compare (below R0.40 or above R2.50 per R1 billed). District municipalities are not shown. Audited actuals as reported to National Treasury; not checked against annual financial statements.`;
}

// ---------- 2. locate ----------
const gapColor = ["interpolate", ["linear"], ["get", "gap_pct"], 0, "#2c4a43", 12, "#3f6f5f", 25, "#f2b45a", 50, "#e8603c"];
function cellsGeoJSON() {
  return {
    type: "FeatureCollection",
    features: state.cells.map((c) => ({
      type: "Feature", id: c.row_i * 10000 + c.col_i,
      properties: { cell_id: c.cell_id, gap_pct: Math.max(0, +c.gap_pct || 0), buildings: c.building_count },
      geometry: { type: "Polygon", coordinates: [[[c.west, c.south], [c.east, c.south], [c.east, c.north], [c.west, c.north], [c.west, c.south]]] },
    })),
  };
}
const label = (c) => `Square ${String.fromCharCode(65 + (c.row_i % 26))}${c.row_i >= 26 ? Math.floor(c.row_i / 26) : ""}-${c.col_i + 1}`;

function renderPilotSide() {
  const p = state.pilot;
  const muni = state.finance.find((r) => r.demarcation_code === p.demarcation_code);
  $("#pilot-title").textContent = `${p.town}, ${muni?.name ?? p.demarcation_code}`;
  const buildings = state.cells.reduce((s, c) => s + c.building_count, 0);
  const gapAll = state.cells.reduce((s, c) => s + +c.gap_kwh_12m, 0);
  const randHot = state.hot.reduce((s, c) => s + +c.gap_rand_12m, 0);
  $("#pilot-kpis").innerHTML = [
    [fmtN(buildings), "buildings counted (OpenStreetMap)"],
    [fmtN(state.cells.length), "built-up squares checked"],
    [fmtKwh(gapAll), "expected use not billed in a year"],
    [fmtR(randHot), `at stake a year in ${state.hot.length} hotspots`],
  ].map(([v, l]) => `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div></div>`).join("");
  $("#hot-list").innerHTML = state.hot.slice(0, 10).map((c) => `
    <li data-cell="${c.cell_id}"><div><div class="t">${label(c)}</div><div class="s">${c.building_count} buildings · ${Math.round(c.gap_pct)}% not billed</div></div><div class="r">${fmtR(c.gap_rand_12m)}</div></li>`).join("");
  document.querySelectorAll("#hot-list li").forEach((li) => li.addEventListener("click", () => selectCell(li.dataset.cell, true)));
}

function hasWebGL() {
  try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; }
}
const GIBS_LIGHTS = "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png";
const ATTRIB = "Buildings © OpenStreetMap contributors (ODbL) · Night lights: NASA Black Marble (GIBS)";

async function initMap() {
  if (state.map) { if (state.mapKind === "gl") state.map.resize(); else state.map.invalidateSize(); return; }
  renderPilotSide();
  let ok = false;
  if (window.maplibregl && hasWebGL()) {
    try { await initGL(); ok = true; } catch (e) {
      console.warn("WebGL map failed, using the 2D map", e);
      try { state.map?.remove(); } catch {}
      $("#map").innerHTML = ""; $("#map").className = ""; state.map = null;
    }
  }
  if (!ok) initLeaflet();
  $("#lyr-grid").addEventListener("change", (e) => setLayer("grid", e.target.checked));
  $("#lyr-lights").addEventListener("change", (e) => setLayer("lights", e.target.checked));
}

async function initGL() {
  const p = state.pilot;
  let style = "https://tiles.openfreemap.org/styles/dark";
  try { const r = await fetch(style, { method: "HEAD" }); if (!r.ok) style = "https://tiles.openfreemap.org/styles/positron"; } catch { style = "https://tiles.openfreemap.org/styles/positron"; }
  const map = new maplibregl.Map({
    container: "map", style,
    bounds: [[+p.west, +p.south], [+p.east, +p.north]], fitBoundsOptions: { padding: 30 },
    attributionControl: { compact: false, customAttribution: ATTRIB },
  });
  state.map = map; state.mapKind = "gl";
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
  const loaded = new Promise((res, rej) => {
    map.once("load", res);
    setTimeout(() => rej(new Error("map did not load in 10 s")), 10000);
  });
  map.on("load", () => {
    map.addSource("lights", { type: "raster", tileSize: 256, maxzoom: 8, tiles: [GIBS_LIGHTS] });
    map.addLayer({ id: "lights", type: "raster", source: "lights", paint: { "raster-opacity": 0.75 }, layout: { visibility: $("#lyr-lights").checked ? "visible" : "none" } });
    map.addSource("cells", { type: "geojson", data: cellsGeoJSON() });
    map.addLayer({ id: "cells-fill", type: "fill", source: "cells", paint: {
      "fill-color": gapColor,
      "fill-opacity": ["interpolate", ["linear"], ["get", "buildings"], 1, 0.25, 20, 0.6, 80, 0.75] } });
    map.addLayer({ id: "cells-line", type: "line", source: "cells", paint: {
      "line-color": ["case", ["boolean", ["feature-state", "sel"], false], "#ece8df", "rgba(236,232,223,0.12)"],
      "line-width": ["case", ["boolean", ["feature-state", "sel"], false], 2.5, 0.5] } });
    map.on("click", "cells-fill", (e) => selectCell(e.features[0].properties.cell_id, false));
    map.on("mouseenter", "cells-fill", () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", "cells-fill", () => (map.getCanvas().style.cursor = ""));
    document.body.dataset.mapReady = "1";
  });
  await loaded;
}

// 2D map for computers without WebGL (older office PCs, some remote desktops)
const STOPS = [[0, "#2c4a43"], [12, "#3f6f5f"], [25, "#f2b45a"], [50, "#e8603c"]];
function gapHex(v) {
  v = Math.max(0, +v || 0);
  if (v >= 50) return STOPS[3][1];
  let i = 0; while (i < STOPS.length - 2 && v > STOPS[i + 1][0]) i++;
  const [a, ca] = STOPS[i], [b, cb] = STOPS[i + 1], t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  const h = (c) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));
  const x = h(ca), y = h(cb);
  return "#" + x.map((n, k) => Math.round(n + (y[k] - n) * t).toString(16).padStart(2, "0")).join("");
}
const fillOp = (n) => (n <= 1 ? 0.25 : n <= 20 ? 0.25 + (n - 1) / 19 * 0.35 : n <= 80 ? 0.6 + (n - 20) / 60 * 0.15 : 0.75);
function initLeaflet() {
  const p = state.pilot;
  const map = L.map("map", { zoomControl: false, attributionControl: true, preferCanvas: false });
  state.map = map; state.mapKind = "leaflet"; state.cellLayers = new Map();
  L.control.zoom({ position: "bottomright" }).addTo(map);
  map.attributionControl.setPrefix(false);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, className: "base-dark",
    attribution: "Map © OpenStreetMap contributors" }).addTo(map);
  state.lightsLayer = L.tileLayer(GIBS_LIGHTS, { maxNativeZoom: 8, maxZoom: 19, opacity: 0.75, attribution: "Night lights: NASA Black Marble (GIBS)" });
  if ($("#lyr-lights").checked) state.lightsLayer.addTo(map);
  state.gridLayer = L.geoJSON(cellsGeoJSON(), {
    style: (f) => ({ fillColor: gapHex(f.properties.gap_pct), fillOpacity: fillOp(f.properties.buildings), color: "rgba(236,232,223,0.12)", weight: 0.5 }),
    onEachFeature: (f, layer) => { state.cellLayers.set(f.properties.cell_id, layer); layer.on("click", () => selectCell(f.properties.cell_id, false)); },
  }).addTo(map);
  map.fitBounds([[+p.south, +p.west], [+p.north, +p.east]], { padding: [30, 30] });
  document.body.dataset.mapReady = "1";
}

function setLayer(which, on) {
  const map = state.map; if (!map) return;
  if (state.mapKind === "gl") {
    if (!map.getLayer("cells-fill")) return;
    (which === "grid" ? ["cells-fill", "cells-line"] : ["lights"]).forEach((l) => map.setLayoutProperty(l, "visibility", on ? "visible" : "none"));
  } else {
    const layer = which === "grid" ? state.gridLayer : state.lightsLayer;
    if (on) layer.addTo(map); else map.removeLayer(layer);
    if (which === "lights" && on && map.hasLayer(state.gridLayer)) state.gridLayer.bringToFront();
  }
}

function highlightCell(c, fly) {
  const map = state.map;
  const center = [(+c.west + +c.east) / 2, (+c.south + +c.north) / 2];
  if (state.mapKind === "gl") {
    if (state.selected != null) map.setFeatureState({ source: "cells", id: state.selected }, { sel: false });
    state.selected = c.row_i * 10000 + c.col_i;
    map.setFeatureState({ source: "cells", id: state.selected }, { sel: true });
    if (fly) map.flyTo({ center, zoom: 15.2, speed: 0.9 });
  } else {
    if (state.selectedLayer) state.selectedLayer.setStyle({ color: "rgba(236,232,223,0.12)", weight: 0.5 });
    const layer = state.cellLayers.get(c.cell_id);
    if (layer) { layer.setStyle({ color: "#ece8df", weight: 2.5 }); layer.bringToFront(); state.selectedLayer = layer; }
    if (fly) map.flyTo([center[1], center[0]], 15, { duration: 1 });
  }
}

async function selectCell(cellId, fly) {
  const c = state.cells.find((x) => x.cell_id === cellId);
  if (!c || !state.map) return;
  highlightCell(c, fly);
  document.querySelectorAll("#hot-list li").forEach((li) => li.classList.toggle("active", li.dataset.cell === cellId));
  const { data: months } = await sb.from("elh_billing_sample").select("period,billed_kwh,accounts").eq("pilot_id", c.pilot_id).eq("cell_id", c.cell_id).order("period");
  const expMonth = c.building_count * state.pilot.kwh_per_building_month;
  const card = $("#cell-card");
  card.hidden = false;
  card.innerHTML = `
    <button class="close" aria-label="Close">×</button>
    <h3>${label(c)}</h3>
    <div class="muted small">About 250 m × 280 m · ${c.gap_pct >= 30 && c.building_count >= 12 ? '<span style="color:var(--hot)">Hotspot</span>' : "Not a hotspot"}</div>
    <div class="facts">
      <div><span>Buildings</span><b>${c.building_count}</b></div>
      <div><span>Accounts billed</span><b>${c.accounts}</b> <span class="pill pill-sample" style="display:inline-flex">sample</span></div>
      <div><span>Expected use a year</span><b>${fmtKwh(c.expected_kwh_12m)}</b></div>
      <div><span>Billed a year</span><b>${fmtKwh(c.billed_kwh_12m)}</b></div>
      <div><span>Not billed</span><b>${Math.max(0, Math.round(c.gap_pct || 0))}%</b></div>
      <div><span>At stake a year</span><b>${fmtR(c.gap_rand_12m)}</b></div>
    </div>
    <div class="chart-cap"><span><i style="background:#ece8df55"></i>Expected</span><span><i style="background:var(--warn)"></i>Billed (sample)</span><span>Jul 2025 to Jun 2026</span></div>
    ${barChart(months || [], expMonth)}
    <div class="card-actions">
      <button class="btn btn-primary" id="add-job">Add to inspection list</button>
    </div>`;
  card.querySelector(".close").addEventListener("click", () => (card.hidden = true));
  const already = state.local.includes(c.cell_id) || state.inspections.some((i) => i.cell_id === c.cell_id);
  const btn = $("#add-job");
  if (already) { btn.textContent = "On the inspection list"; btn.disabled = true; btn.classList.remove("btn-primary"); }
  btn.addEventListener("click", () => {
    if (!state.local.includes(c.cell_id)) state.local.push(c.cell_id);
    localStorage.setItem("elh_jobs", JSON.stringify(state.local));
    btn.textContent = "Added to the inspection list"; btn.classList.remove("btn-primary");
  });
}

function barChart(months, expMonth) {
  const W = 298, H = 96, pad = 4, n = 12, bw = (W - pad * 2) / n;
  const season = { 6: 1.22, 7: 1.25, 8: 1.15, 12: 0.9, 1: 0.88 };
  const exp = months.map((m) => expMonth * (season[new Date(m.period).getUTCMonth() + 1] ?? 1));
  const max = Math.max(1, ...exp, ...months.map((m) => +m.billed_kwh));
  const bars = months.map((m, i) => {
    const x = pad + i * bw, he = (exp[i] / max) * (H - 14), hb = (+m.billed_kwh / max) * (H - 14);
    return `<rect x="${x + 2}" y="${H - 12 - he}" width="${bw - 4}" height="${he}" rx="2" fill="#ece8df" opacity="0.18"/>
            <rect x="${x + 5}" y="${H - 12 - hb}" width="${bw - 10}" height="${hb}" rx="2" fill="#f2b45a"/>
            <text x="${x + bw / 2}" y="${H - 1}" font-size="8" fill="#9aa5a8" text-anchor="middle" font-family="IBM Plex Mono">${"JASONDJFMAMJ"[i]}</text>`;
  }).join("");
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Expected and billed use by month">${bars}</svg>`;
}

// ---------- 3. act ----------
function renderAct() {
  const topN = 15, rec = +$("#rec").value / 100;
  $("#rec-label").textContent = `${Math.round(rec * 100)}%`;
  $("#topn-label").textContent = topN;
  const top = state.hot.slice(0, topN);
  const stake = top.reduce((s, c) => s + +c.gap_rand_12m, 0);
  const kwh = top.reduce((s, c) => s + +c.gap_kwh_12m, 0);
  $("#act-kpis").innerHTML = [
    [fmtR(stake), `at stake a year in the top ${top.length} hotspots`],
    [fmtR(stake * rec), "recovered a year at this rate"],
    [fmtKwh(kwh * rec), "billed again a year"],
  ].map(([v, l]) => `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div></div>`).join("");

  const byCell = new Map(state.cells.map((c) => [c.cell_id, c]));
  const jobs = [
    ...state.inspections.map((i) => ({ cell: byCell.get(i.cell_id), status: i.status, finding: i.finding, sample: true })),
    ...state.local.filter((id) => !state.inspections.some((i) => i.cell_id === id)).map((id) => ({ cell: byCell.get(id), status: "Planned", local: true })),
    ...top.filter((c) => !state.inspections.some((i) => i.cell_id === c.cell_id) && !state.local.includes(c.cell_id)).slice(0, 8).map((c) => ({ cell: c, status: null })),
  ].filter((j) => j.cell);
  $("#job-table tbody").innerHTML = jobs.map((j) => {
    const c = j.cell;
    const st = j.status ? `<span class="status ${j.status === "Done" ? "done" : j.status === "In progress" ? "prog" : ""}">${esc(j.status)}</span>${j.local ? ' <span class="muted small">this browser</span>' : ""}${j.finding ? `<div class="muted small">${esc(j.finding)}</div>` : ""}` : '<span class="muted small">Suggested</span>';
    return `<tr><td>${label(c)}</td><td class="num">${c.building_count}</td><td class="num">${Math.round(c.gap_pct)}%</td><td class="num">${fmtR(c.gap_rand_12m)}</td><td>${st}</td>
      <td><button class="btn" data-goto="${c.cell_id}">Show on map</button></td></tr>`;
  }).join("");
  document.querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", async () => { showTab("locate"); await waitMap(); selectCell(b.dataset.goto, true); }));
}
$("#rec").addEventListener("input", renderAct);
const waitMap = () => new Promise((res) => { const t = () => (document.body.dataset.mapReady ? res() : setTimeout(t, 100)); t(); });

// ---------- start ----------
load().then(() => {
  initScreen();
  const start = location.hash.replace("#", "") || "screen";
  showTab(["screen", "locate", "act", "data"].includes(start) ? start : "screen");
}).catch((e) => {
  console.error(e);
  $("#screen-kpis").innerHTML = `<p class="loading">The data could not be loaded just now. Please refresh in a minute.</p>`;
});
