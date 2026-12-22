// Root 7 electricity loss hotspots: data ingest jobs.
// job=treasury  -> National Treasury Municipal Money (electricity billed, bulk purchases), audited actuals
// job=buildings -> OpenStreetMap building counts per grid cell for a pilot area, then sample billing
import { createClient } from "jsr:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const MM = "https://municipaldata.treasury.gov.za/api/cubes";
const UA = { "User-Agent": "Root7-ELH-demo/0.1 (+https://root7.co.za)" };

async function logRun(job: string, pilot: string | null, status: string, detail: unknown) {
  await sb.from("elh_ingest_runs").insert({ job, pilot_id: pilot, status, detail, finished_at: new Date().toISOString() });
}

async function treasury(years: number[]) {
  const munisRes = await fetch(`${MM}/municipalities/facts?pagesize=1000&fields=municipality.demarcation_code,municipality.name,municipality.province_name,municipality.category`, { headers: UA });
  const munis = (await munisRes.json()).data as Record<string, string>[];
  const meta = new Map(munis.map((m) => [m["municipality.demarcation_code"], m]));
  const cut = `item.code:"0300";"3300"|amount_type.code:AUDA|financial_year_end.year:${years.join(";")}`;
  const url = `${MM}/incexp_v2/aggregate?drilldown=demarcation.code|financial_year_end.year|item.code&cut=${encodeURIComponent(cut)}&aggregates=amount.sum&pagesize=10000`;
  const cells = (await (await fetch(url, { headers: UA })).json()).cells as Record<string, any>[];
  const rows = new Map<string, any>();
  for (const c of cells) {
    const code = c["demarcation.code"], yr = c["financial_year_end.year"];
    const k = `${code}|${yr}`;
    const m = meta.get(code);
    const r = rows.get(k) ?? {
      demarcation_code: code, fin_year: yr, name: m?.["municipality.name"] ?? null,
      province: m?.["municipality.province_name"] ?? null, category: m?.["municipality.category"] ?? null,
      elec_billed_zar: null, bulk_purchases_zar: null, retrieved_at: new Date().toISOString(),
    };
    if (c["item.code"] === "0300") r.elec_billed_zar = c["amount.sum"];
    if (c["item.code"] === "3300") r.bulk_purchases_zar = c["amount.sum"];
    rows.set(k, r);
  }
  const list = [...rows.values()];
  const { error } = await sb.from("elh_municipal_finance").upsert(list);
  if (error) throw error;
  return { rows: list.length, municipalities: meta.size, years };
}

async function buildings(pilotId: string) {
  const { data: p, error } = await sb.from("elh_pilot_areas").select("*").eq("id", pilotId).single();
  if (error || !p) throw error ?? new Error("pilot not found");
  const [s, w, n, e, d] = [p.south, p.west, p.north, p.east, p.cell_deg].map(Number);
  const q = `[out:json][timeout:120];nwr["building"](${s},${w},${n},${e});out center;`;
  const endpoints = [
    "GET https://overpass-api.de/api/interpreter",
    "POST https://overpass.openstreetmap.fr/api/interpreter",
    "GET https://overpass.openstreetmap.ru/api/interpreter",
    "POST https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  ];
  let els: any[] | null = null; const tried: string[] = [];
  for (const spec of endpoints) {
    const [method, ep] = spec.split(" ");
    let res: Response, txt: string;
    try {
      res = method === "GET"
        ? await fetch(`${ep}?data=${encodeURIComponent(q)}`, { headers: { "User-Agent": "Root7-electricity-loss-demo/0.1 (+https://root7.co.za)" } })
        : await fetch(ep, { method: "POST", headers: { "User-Agent": "Root7-electricity-loss-demo/0.1 (+https://root7.co.za)", "Content-Type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(q) });
      txt = await res.text();
    } catch (_err) { tried.push(`${new URL(ep).host} fetch failed`); continue; }
    if (res.ok) {
      try { const j = JSON.parse(txt); if (Array.isArray(j.elements) && j.elements.length) { els = j.elements; tried.push(`${new URL(ep).host} ok`); break; } tried.push(`${new URL(ep).host} empty ${String(j.remark ?? "").slice(0, 120)}`); continue; }
      catch { /* not JSON */ }
    }
    tried.push(`${new URL(ep).host} ${res.status} ${txt.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 120)}`);
  }
  if (!els) throw new Error("Overpass unavailable: " + tried.join(", "));
  const nRows = Math.ceil((n - s) / d - 1e-9), nCols = Math.ceil((e - w) / d - 1e-9);
  const counts = new Int32Array(nRows * nCols);
  for (const el of els) {
    const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
    if (lat == null || lon == null) continue;
    const r = Math.floor((lat - s) / d), c = Math.floor((lon - w) / d);
    if (r < 0 || c < 0 || r >= nRows || c >= nCols) continue;
    counts[r * nCols + c]++;
  }
  const now = new Date().toISOString();
  const cells = [];
  for (let r = 0; r < nRows; r++) for (let c = 0; c < nCols; c++) {
    cells.push({
      pilot_id: pilotId, cell_id: `${pilotId}-${r}-${c}`, row_i: r, col_i: c,
      south: +(s + r * d).toFixed(6), north: +(s + (r + 1) * d).toFixed(6),
      west: +(w + c * d).toFixed(6), east: +(w + (c + 1) * d).toFixed(6),
      building_count: counts[r * nCols + c], retrieved_at: now,
    });
  }
  for (let i = 0; i < cells.length; i += 500) {
    const { error: e2 } = await sb.from("elh_grid_cells").upsert(cells.slice(i, i + 500));
    if (e2) throw e2;
  }
  const { data: billed, error: e3 } = await sb.rpc("elh_generate_sample_billing", { p_pilot: pilotId });
  if (e3) throw e3;
  return { source: tried.join("; "), buildings: els.length, cells: cells.length, built_up_cells: cells.filter((x) => x.building_count > 0).length, billing_rows: billed };
}

Deno.serve(async (req) => {
  const { data: cfg } = await sb.from("elh_private_config").select("value").eq("key", "ingest_token").single();
  if (!cfg || req.headers.get("x-elh-token") !== cfg.value) return new Response("forbidden", { status: 403 });
  const body = await req.json().catch(() => ({}));
  const job = body.job as string;
  try {
    const out = job === "treasury" ? await treasury(body.years ?? [2022, 2023, 2024, 2025])
      : job === "buildings" ? await buildings(body.pilot_id ?? "kroonstad")
      : (() => { throw new Error("unknown job"); })();
    await logRun(job, body.pilot_id ?? null, "ok", out);
    return Response.json({ ok: true, ...out });
  } catch (err) {
    await logRun(job, body.pilot_id ?? null, "error", { message: String(err?.message ?? err) });
    return Response.json({ ok: false, error: String(err?.message ?? err) }, { status: 500 });
  }
});
