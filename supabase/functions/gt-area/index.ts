// GridTrace: place search and area backup for anywhere in South Africa.
// op=search -> place search through Photon (komoot), with Nominatim as backup. Both use OpenStreetMap data (ODbL).
//   Results are cached for 30 days and calls are rate-limited to stay inside the services' usage policies.
// op=area -> backup analysis of an area (up to 4 km by 4 km) for browsers that cannot reach Overpass themselves.
//   Browsers normally read buildings and streets straight from Overpass (see app.js).
// op=load_tiles (token-protected) -> fills gt_places from the place names in OpenFreeMap vector tiles (OpenStreetMap data).
// op=load_places (token-protected) -> fills gt_places, GridTrace's own list of South African place names.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { VectorTile } from "npm:@mapbox/vector-tile@2.0.3";
import Pbf from "npm:pbf@4.0.1";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const UA = "Root7-GridTrace/1.0 (+https://root7.co.za; hello@root7.co.za)";
const SA = { s: -35.2, n: -22.0, w: 16.3, e: 33.0 };
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function recentCalls(kind: string, seconds: number) {
  const since = new Date(Date.now() - seconds * 1000).toISOString();
  const { count } = await sb.from("gt_calls").select("id", { count: "exact", head: true }).eq("kind", kind).gte("at", since);
  return count ?? 0;
}
async function logCall(kind: string) { await sb.from("gt_calls").insert({ kind }); }

// ---------- search ----------
async function search(qRaw: string) {
  const q = qRaw.trim().replace(/\s+/g, " ").slice(0, 120);
  if (q.length < 2) return { results: [] };
  const key = q.toLowerCase();
  const { data: hit } = await sb.from("gt_geocode_cache").select("data,created_at").eq("q", key).maybeSingle();
  if (hit && Date.now() - new Date(hit.created_at).getTime() < 30 * 864e5) return { results: hit.data, cached: true };
  let results: any[] = [];
  // 1. Photon (komoot, OpenStreetMap data): open to cloud servers, fair use
  if ((await recentCalls("photon", 60)) > 60) throw new Error("busy");
  await logCall("photon");
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=10&lang=en&bbox=${SA.w},${SA.s},${SA.e},${SA.n}`;
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (res.ok) {
      const fc = await res.json();
      results = (fc.features ?? []).filter((f: any) => (f.properties?.countrycode ?? "").toUpperCase() === "ZA").map((f: any) => {
        const pr = f.properties; const [lon, lat] = f.geometry.coordinates;
        const parts = [pr.name, pr.street && pr.housenumber ? `${pr.housenumber} ${pr.street}` : pr.street, pr.district, pr.city ?? pr.town, pr.county, pr.state].filter(Boolean);
        return {
          name: pr.name ?? (pr.street ? `${pr.housenumber ?? ""} ${pr.street}`.trim() : parts[0]),
          display: [...new Set(parts)].join(", "),
          lat, lon, kind: pr.osm_value ?? pr.type,
          municipality: pr.county ?? null, town: pr.city ?? pr.town ?? pr.district ?? null, province: pr.state ?? null,
          bbox: pr.extent ? [pr.extent[3], pr.extent[1], pr.extent[0], pr.extent[2]] : null,
        };
      }).slice(0, 8);
    }
  } catch (_e) { /* fall through */ }
  // 2. Nominatim backup: at most 1 request a second across the app
  if (!results.length) {
    for (let i = 0; i < 5 && (await recentCalls("nominatim", 1.2)) > 0; i++) await sleep(1200);
    await logCall("nominatim");
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=za&limit=8&addressdetails=1&accept-language=en&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, { headers: { "User-Agent": UA, "Referer": "https://root7.co.za/" } });
    if (res.ok) {
      const raw = await res.json() as any[];
      results = raw.map((r) => {
        const a = r.address ?? {};
        return { name: r.name || r.display_name.split(",")[0], display: r.display_name, lat: +r.lat, lon: +r.lon, kind: r.addresstype || r.type,
          municipality: a.municipality ?? a.county ?? null, town: a.city ?? a.town ?? a.village ?? a.suburb ?? null, province: a.state ?? null,
          bbox: r.boundingbox?.map(Number) ?? null };
      });
    }
  }
  if (!results.length) return { results: [] };
  await sb.from("gt_geocode_cache").upsert({ q: key, data: results, created_at: new Date().toISOString() });
  return { results };
}


// ---------- area (backup for browsers that cannot reach OpenStreetMap; same grid as app.js) ----------
const CELL = 0.0025;
const ROAD_W: Record<string, number> = { residential: 7, living_street: 7, unclassified: 6, tertiary: 5, service: 3, secondary: 4, pedestrian: 3, primary: 3, trunk: 2, motorway: 1, track: 2, footway: 1, path: 1 };
const PLACE_W: Record<string, number> = { neighbourhood: 0.8, suburb: 0.85, quarter: 0.85, township: 0.9, locality: 1, village: 1, hamlet: 1, isolated_dwelling: 1.2, town: 1.4, city: 2.5 };
function areaGrid(latIn: number, lonIn: number, rIn: number) {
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
const OVERPASS = ["https://overpass.private.coffee/api/interpreter", "https://overpass.openstreetmap.fr/api/interpreter", "https://overpass-api.de/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"];
async function overpassJson(q: string, allowEmpty = true) {
  const tried: string[] = [];
  for (const ep of OVERPASS) {
    for (const method of ["POST", "GET"]) {
      try {
        const res = method === "POST"
          ? await fetch(ep, { method, headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(q) })
          : await fetch(`${ep}?data=${encodeURIComponent(q)}`, { headers: { "User-Agent": UA } });
        const t = await res.text();
        const host = `${new URL(ep).host} ${method}`;
        if (res.ok) {
          try {
            const j = JSON.parse(t);
            if (Array.isArray(j.elements) && !j.remark && (allowEmpty || j.elements.length)) return { els: j.elements as any[], src: host, tried };
            tried.push(`${host} ${String(j.remark ?? "empty").slice(0, 60)}`); break;
          } catch { tried.push(`${host} not json: ${t.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 80)}`); continue; }
        }
        tried.push(`${host} ${res.status} ${t.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 60)}`);
        if (res.status >= 500) break;
      } catch { tried.push(`${new URL(ep).host} ${method} failed`); }
    }
  }
  throw new Error("OpenStreetMap servers are busy (" + tried.join(" | ") + ")");
}
async function area(latIn: number, lonIn: number, rIn: number) {
  if (!(latIn >= SA.s && latIn <= SA.n && lonIn >= SA.w && lonIn <= SA.e)) throw new Error("outside South Africa");
  const g = areaGrid(latIn, lonIn, Math.min(rIn, 2));
  const { data: hit } = await sb.from("gt_areas").select("data,created_at").eq("key", g.key).maybeSingle();
  if (hit && Date.now() - new Date(hit.created_at).getTime() < 30 * 864e5) return hit.data;
  if ((await recentCalls("overpass", 60)) >= 6) throw new Error("busy");
  await logCall("overpass");
  const bb = `${g.south},${g.west},${g.north},${g.east}`, pad = 0.02;
  const bbWide = `${g.south - pad},${g.west - pad},${g.north + pad},${g.east + pad}`;
  const [els, els2] = await Promise.all([
    overpassJson(`[out:json][timeout:100];nwr["building"](${bb});out center qt;`),
    overpassJson(`[out:json][timeout:100];way["highway"]["name"](${bb});out tags geom qt;nwr["place"]["name"](${bbWide});out center tags qt;nwr["addr:housenumber"]["addr:street"](${bb});out center tags qt;`),
  ]);
  const { rows, cols, south, west, cell_lon: cl } = g;
  const cos = Math.cos(g.lat * Math.PI / 180);
  const idx = (la: number, lo: number) => { const r = Math.floor((la - south) / CELL), c = Math.floor((lo - west) / cl); return r < 0 || c < 0 || r >= rows || c >= cols ? -1 : r * cols + c; };
  const n = new Int32Array(rows * cols); let buildings = 0;
  for (const el of els) { const la = el.lat ?? el.center?.lat, lo = el.lon ?? el.center?.lon; if (la == null) continue; const i = idx(la, lo); if (i >= 0) { n[i]++; buildings++; } }
  const streets = new Map<number, Map<string, number>>(), addrs = new Map<number, { t: string; d: number }>(), places: any[] = []; let roads = 0;
  for (const el of els2) {
    const t = el.tags || {};
    if (t.highway && el.geometry) {
      roads++;
      const w = ROAD_W[t.highway] ?? 2, gm = el.geometry, seen = new Set<number>();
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
  const nearest = (la: number, lo: number) => { let best: string | null = null, bd = Infinity; for (const p of places) { const d = Math.hypot(la - p.lat, (lo - p.lon) * cos) * (PLACE_W[p.kind] ?? 1); if (d < bd) { bd = d; best = p.name; } } return bd < 0.06 ? best : null; };
  const cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const i = r * cols + c; if (!n[i]) continue;
    const sm = streets.get(i);
    cells.push({ r, c, n: n[i], st: sm ? [...sm.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]).slice(0, 4) : [], pl: nearest(south + (r + 0.5) * CELL, west + (c + 0.5) * cl), ad: addrs.get(i)?.t ?? null });
  }
  const out = { ...g, buildings, named_roads: roads, places: places.length, addresses: addrs.size, centre_place: nearest(g.lat, g.lon), retrieved_at: new Date().toISOString(), cells };
  await sb.from("gt_areas").upsert({ key: g.key, lat: g.lat, lon: g.lon, radius_km: g.radius_km, buildings, data: out, created_at: out.retrieved_at });
  return out;
}


// ---------- load place names from OpenFreeMap vector tiles (protected) ----------
// South Africa's neighbours (world.geo.json outlines, from Natural Earth, public domain). A place inside South Africa's
// box and outside every neighbour counts as South African; this keeps coastal suburbs that a rough coastline would cut off.
let neighbours: number[][][][] | null = null;
async function loadNeighbours() {
  if (neighbours) return neighbours;
  const out: number[][][][] = [];
  for (const iso of ["LSO", "SWZ", "NAM", "BWA", "ZWE", "MOZ"]) {
    const gj = await (await fetch(`https://cdn.jsdelivr.net/gh/johan/world.geo.json@master/countries/${iso}.geo.json`)).json();
    const g = gj.features[0].geometry;
    out.push(...(g.type === "Polygon" ? [g.coordinates] : g.coordinates));
  }
  return (neighbours = out);
}
function inRing(lon: number, lat: number, ring: number[][]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
async function inSA(lon: number, lat: number) {
  if (!(lat >= SA.s && lat <= SA.n && lon >= SA.w && lon <= SA.e)) return false;
  for (const poly of await loadNeighbours()) if (inRing(lon, lat, poly[0]) && !poly.slice(1).some((h) => inRing(lon, lat, h))) return false;
  return true;
}
const KEEP = new Set(["city", "town", "village", "suburb", "neighbourhood", "quarter", "hamlet", "locality", "township", "isolated_dwelling"]);
let tileTpl = "";
async function loadTiles(z: number, x0: number, x1: number, y0: number, y1: number, dry: boolean) {
  if (!tileTpl) tileTpl = (await (await fetch("https://tiles.openfreemap.org/planet")).json()).tiles[0];
  const jobs: [number, number][] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push([x, y]);
  if (jobs.length > 600) throw new Error("too many tiles in one call");
  const N = 2 ** z, rows = new Map<string, any>(), classes: Record<string, number> = {};
  let fetched = 0, failed = 0, outside = 0;
  const now = new Date().toISOString();
  const work = async () => {
    while (jobs.length) {
      const [tx, ty] = jobs.pop()!;
      try {
        const res = await fetch(tileTpl.replace("{z}", String(z)).replace("{x}", String(tx)).replace("{y}", String(ty)), { headers: { "User-Agent": UA } });
        if (res.status === 204 || res.status === 404) { fetched++; continue; }
        if (!res.ok) { failed++; continue; }
        fetched++;
        const L = new VectorTile(new Pbf(new Uint8Array(await res.arrayBuffer()))).layers.place;
        if (!L) continue;
        for (let i = 0; i < L.length; i++) {
          const f = L.feature(i), kind = String(f.properties.class ?? ""), name = String(f.properties["name:latin"] ?? f.properties.name ?? "");
          if (!KEEP.has(kind) || !name) continue;
          const p = f.loadGeometry()[0][0];
          if (p.x < 0 || p.y < 0 || p.x >= f.extent || p.y >= f.extent) continue;
          const X = (tx + p.x / f.extent) / N, Y = (ty + p.y / f.extent) / N;
          const lon = X * 360 - 180, lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * Y))) * 180) / Math.PI;
          if (!(await inSA(lon, lat))) { outside++; continue; }
          classes[kind] = (classes[kind] ?? 0) + 1;
          const id = `t${name.toLowerCase()}|${lat.toFixed(3)},${lon.toFixed(3)}`;
          rows.set(id, { osm_id: id, name, kind, lat: +lat.toFixed(6), lon: +lon.toFixed(6), province: null, population: null, retrieved_at: now });
        }
      } catch { failed++; }
    }
  };
  await Promise.all(Array.from({ length: 8 }, work));
  const list = [...rows.values()];
  if (!dry) for (let i = 0; i < list.length; i += 1000) {
    const { error } = await sb.from("gt_places").upsert(list.slice(i, i + 1000), { onConflict: "osm_id" });
    if (error) throw error;
  }
  return { z, tiles: fetched, failed, outside, places: list.length, classes, sample: list.slice(0, 8).map((r) => `${r.name} (${r.kind})`) };
}

// ---------- load places (protected; fills gt_places from OpenStreetMap, one province at a time) ----------
const PROVINCES: Record<string, string> = { "ZA-EC": "Eastern Cape", "ZA-FS": "Free State", "ZA-GP": "Gauteng", "ZA-KZN": "KwaZulu-Natal", "ZA-LP": "Limpopo", "ZA-MP": "Mpumalanga", "ZA-NC": "Northern Cape", "ZA-NW": "North West", "ZA-WC": "Western Cape" };
async function loadPlaces(code: string) {
  const prov = PROVINCES[code]; if (!prov) throw new Error("unknown province");
  const q = `[out:json][timeout:170];area["ISO3166-2"="${code}"]->.p;nwr["place"~"^(city|town|village|suburb|neighbourhood|quarter|hamlet|locality|township)$"]["name"](area.p);out center tags qt;`;
  const { els, src, tried } = await overpassJson(q, false);
  const now = new Date().toISOString();
  const rows = els.map((el) => ({
    osm_id: `${el.type[0]}${el.id}`, name: el.tags.name, kind: el.tags.place,
    lat: el.lat ?? el.center?.lat, lon: el.lon ?? el.center?.lon, province: prov,
    population: /^\d+$/.test(el.tags.population ?? "") ? +el.tags.population : null, retrieved_at: now,
  })).filter((r) => r.lat != null);
  for (let i = 0; i < rows.length; i += 1000) {
    const { error } = await sb.from("gt_places").upsert(rows.slice(i, i + 1000));
    if (error) throw error;
  }
  return { province: prov, places: rows.length, source: src, tried };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const u = new URL(req.url);
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  const p = (k: string) => body[k] ?? u.searchParams.get(k);
  try {
    const op = p("op");
    if (op === "search") return json(await search(String(p("q") ?? "")));
    if (op === "area") return json(await area(+p("lat"), +p("lon"), +(p("r") ?? 2)));
    if (op === "load_tiles") {
      const { data: cfg } = await sb.from("elh_private_config").select("value").eq("key", "ingest_token").single();
      if (!cfg || req.headers.get("x-elh-token") !== cfg.value) return json({ error: "forbidden" }, 403);
      return json(await loadTiles(+p("z"), +p("x0"), +p("x1"), +p("y0"), +p("y1"), String(p("dry")) === "1"));
    }
    if (op === "load_places") {
      const { data: cfg } = await sb.from("elh_private_config").select("value").eq("key", "ingest_token").single();
      if (!cfg || req.headers.get("x-elh-token") !== cfg.value) return json({ error: "forbidden" }, 403);
      const out = await loadPlaces(String(p("province")));
      await sb.from("elh_ingest_runs").insert({ job: "places", status: "ok", detail: out, finished_at: new Date().toISOString() });
      return json(out);
    }
    return json({ error: "unknown op" }, 400);
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    return json({ error: msg }, msg === "busy" ? 429 : msg === "outside South Africa" ? 400 : 502);
  }
});
