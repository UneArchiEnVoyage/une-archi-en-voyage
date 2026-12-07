// Fonction « instagram » : relie le compte Instagram de Maëlig et lit son vrai feed.
// Le jeton Meta reste côté serveur (table instagram_link, inaccessible depuis l'appli).
// Lecture seule : cette fonction ne publie rien et n'envoie aucune photo.
// À déployer avec « Verify JWT » désactivé : l'utilisateur est vérifié ci-dessous.

import { createClient } from "jsr:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const IG = "https://graph.instagram.com";
const DAY = 86400_000;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function ig(path: string, token: string, params: Record<string, string> = {}) {
  const u = new URL(IG + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set("access_token", token);
  const r = await fetch(u);
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.error) throw new Error(data.error?.message ?? `Instagram a répondu ${r.status}`);
  return data;
}

/** Prolonge le jeton de 60 jours s'il a plus de 7 jours (Meta exige au moins 24 h). */
async function maybeRefresh(row: { user_id: string; token: string; refreshed_at: string }) {
  if (Date.now() - new Date(row.refreshed_at).getTime() < 7 * DAY) return row.token;
  try {
    const r = await ig("/refresh_access_token", row.token, { grant_type: "ig_refresh_token" });
    await db.from("instagram_link").update({
      token: r.access_token, refreshed_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + (r.expires_in ?? 5184000) * 1000).toISOString(),
    }).eq("user_id", row.user_id);
    return r.access_token as string;
  } catch {
    return row.token;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Méthode non prise en charge" }, 405);

  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: auth } = await db.auth.getUser(jwt);
  const uid = auth.user?.id;
  if (!uid) return json({ error: "Connexion à l'appli requise" }, 401);

  const body = await req.json().catch(() => ({}));
  try {
    switch (body.action) {
      case "connect": {
        const token = String(body.token ?? "").trim();
        if (token.length < 20) return json({ error: "Jeton manquant ou incomplet" }, 400);
        const me = await ig("/me", token, { fields: "user_id,username,account_type" });
        await db.from("instagram_link").upsert({
          user_id: uid, token, ig_user_id: String(me.user_id ?? me.id), username: me.username,
          expires_at: new Date(Date.now() + 60 * DAY).toISOString(), refreshed_at: new Date().toISOString(),
        });
        return json({ ok: true, username: me.username, account_type: me.account_type });
      }
      case "status": {
        const { data } = await db.from("instagram_link").select("username,expires_at").eq("user_id", uid).maybeSingle();
        return json({ linked: !!data, username: data?.username ?? null, expires_at: data?.expires_at ?? null });
      }
      case "disconnect": {
        await db.from("instagram_link").delete().eq("user_id", uid);
        return json({ ok: true });
      }
      case "feed": {
        const { data: row } = await db.from("instagram_link").select("*").eq("user_id", uid).maybeSingle();
        if (!row) return json({ linked: false, media: [] });
        const token = await maybeRefresh(row);
        const [me, media] = await Promise.all([
          ig("/me", token, { fields: "username,followers_count,media_count,profile_picture_url" }),
          ig("/me/media", token, {
            fields: "id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count",
            limit: String(Math.min(Number(body.limit) || 60, 100)),
          }),
        ]);
        return json({ linked: true, profile: me, media: media.data ?? [] });
      }
      default:
        return json({ error: "Action inconnue" }, 400);
    }
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
});
