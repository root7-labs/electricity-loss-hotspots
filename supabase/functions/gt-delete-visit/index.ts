// GridTrace: delete a crew visit together with its photo.
// Needs the visit's id and its team's code. The code is checked here, because the public role can't delete stored photos
// and must not be able to. Stored files have to be removed through the Storage API; deleting them with SQL leaves the file behind.
import { createClient } from "jsr:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BUCKET = "gt-visit-photos";
const TEAM_RE = /^[a-z0-9]{16,40}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// Same as photoFolder() in app.js: the folder is a one-way fingerprint of the team code, so a photo's address never shows the code.
async function photoFolder(team: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`gridtrace-photos:${team}`));
  return [...new Uint8Array(h)].slice(0, 16).map((x) => x.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "use POST" }, 405);
  const body = await req.json().catch(() => null);
  const team = body?.team, id = body?.id;
  if (typeof team !== "string" || !TEAM_RE.test(team) || typeof id !== "string" || !UUID_RE.test(id)) return json({ error: "bad request" }, 400);
  try {
    const { data: visit, error } = await sb.from("gt_visits").select("id,photo_path").eq("id", id).eq("team", team).maybeSingle();
    if (error) throw error;
    // The same answer for a wrong code and for a visit that is already gone.
    if (!visit) return json({ deleted: false, photo_removed: false });
    // The photo goes first: if that fails the visit stays, so the crew can press Delete again.
    // Anyone can write a visit row, so only a photo in the team's own folder is ever removed.
    let photo_removed = false;
    if (visit.photo_path && visit.photo_path.startsWith(`${await photoFolder(team)}/`)) {
      const { data: gone, error: photoError } = await sb.storage.from(BUCKET).remove([visit.photo_path]);
      if (photoError) throw photoError;
      photo_removed = (gone?.length ?? 0) > 0;
    }
    const { data: rows, error: rowError } = await sb.from("gt_visits").delete().eq("id", id).eq("team", team).select("id");
    if (rowError) throw rowError;
    return json({ deleted: (rows?.length ?? 0) > 0, photo_removed });
  } catch (e) {
    console.error(e);
    return json({ error: "could not delete" }, 502);
  }
});
