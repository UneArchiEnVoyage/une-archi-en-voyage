// Fonction « share » : reçoit un lien partagé et lance son analyse.
//
// Deux façons de l'appeler :
//  - depuis le Raccourci Apple : POST { "token": "<jeton personnel>", "url": "<lien>" }
//  - depuis l'application (connectée) : POST { "url": "<lien>" } avec l'en-tête Authorization
//
// Elle enregistre le partage dans la table « shares », puis demande à GitHub
// de lancer l'action « process-share » qui fait le vrai travail (vidéo → IA → lieux).

import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GITHUB_TOKEN = Deno.env.get("GH_DISPATCH_TOKEN") ?? "";
const GITHUB_REPO = Deno.env.get("GH_REPO") ?? ""; // ex. « maelig/une-archi-en-voyage »

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
  });
}

/** Trouve le premier lien http(s) dans un texte (les applis partagent souvent « texte + lien »). */
export function extractUrl(input: string): string | null {
  const m = input.match(/https?:\/\/[^\s<>"']+/i);
  if (!m) return null;
  return m[0].replace(/[),.;!?]+$/, "");
}

export function detectPlatform(url: string): string {
  const host = new URL(url).hostname.replace(/^www\./, "");
  if (host.endsWith("tiktok.com")) return "tiktok";
  if (host.endsWith("instagram.com")) return "instagram";
  if (
    host === "maps.app.goo.gl" || host === "goo.gl" ||
    host.startsWith("maps.google.") || (host.startsWith("google.") && url.includes("/maps")) ||
    host === "g.co"
  ) return "google_maps";
  if (host.endsWith("youtube.com") || host === "youtu.be") return "youtube";
  return "autre";
}

async function dispatch(shareId: string) {
  if (!GITHUB_TOKEN || !GITHUB_REPO) return "GitHub non configuré";
  const r = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/dispatches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "une-archi-en-voyage",
    },
    body: JSON.stringify({ event_type: "process-share", client_payload: { share_id: shareId } }),
  });
  return r.ok ? null : `GitHub a répondu ${r.status}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée" }, 405);

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Corps de requête illisible" }, 400);
  }

  const raw = String(body.url ?? body.text ?? "");
  const url = extractUrl(raw);
  if (!url) return json({ error: "Aucun lien trouvé dans le partage" }, 400);

  const admin = createClient(SUPABASE_URL, SERVICE_KEY);

  // Identifier l'utilisateur : jeton du Raccourci, ou session de l'application.
  let userId: string | null = null;
  if (typeof body.token === "string" && body.token.length >= 32) {
    const { data } = await admin.from("share_tokens").select("user_id").eq("token", body.token).maybeSingle();
    userId = data?.user_id ?? null;
  } else {
    const auth = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
    if (auth) {
      const { data } = await admin.auth.getUser(auth);
      userId = data.user?.id ?? null;
    }
  }
  if (!userId) return json({ error: "Jeton invalide : réinstallez le Raccourci depuis Réglages" }, 401);

  const platform = detectPlatform(url);
  const { data: share, error } = await admin
    .from("shares")
    .insert({ user_id: userId, url, platform })
    .select("id")
    .single();
  if (error) return json({ error: "Enregistrement impossible" }, 500);

  const dispatchError = await dispatch(share.id);
  if (dispatchError) {
    await admin.from("shares").update({ status: "erreur", error: dispatchError }).eq("id", share.id);
    return json({ ok: false, message: "Lien enregistré, mais l'analyse n'a pas pu démarrer." }, 502);
  }

  // Message court affiché par le Raccourci en notification.
  return json({ ok: true, message: "Ajouté à Une archi en voyage ✓ Les lieux arrivent dans « À valider »." });
});
