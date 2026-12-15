// Fonction « copier-photo » : récupère une photo venue d'un lien internet, pour qu'elle reste visible hors connexion.
//
// Appel depuis l'application (connectée) : POST { "url": "<lien http(s) de l'image>" }
// avec l'en-tête Authorization de l'utilisatrice. Un navigateur n'a pas le droit d'aller
// chercher une image sur un autre site : c'est donc le serveur qui la télécharge, puis la renvoie.
// Rien n'est enregistré ni transmis ailleurs.

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MAX_BYTES = 25 * 1024 * 1024;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
  });
}

/** Refuse les adresses internes (le serveur ne doit pas aller lire son propre réseau). */
function interne(host: string): boolean {
  if (host === "localhost" || host.endsWith(".local") || host.startsWith("[")) return true;
  return /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);

  let url: URL;
  try {
    const body = await req.json();
    url = new URL(String(body.url ?? ""));
  } catch {
    return json({ error: "Lien invalide" }, 400);
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || interne(url.hostname)) {
    return json({ error: "Lien refusé" }, 400);
  }

  let res: Response;
  try {
    res = await fetch(url, {
      redirect: "follow",
      headers: { "User-Agent": "Mozilla/5.0 (compatible; UneArchiEnVoyage/1.0)", Accept: "image/*" },
    });
  } catch {
    return json({ error: "Site injoignable" }, 502);
  }
  if (!res.ok) return json({ error: `Le site a refusé (${res.status})` }, 502);

  const type = res.headers.get("content-type") ?? "";
  if (!type.startsWith("image/")) return json({ error: "Ce lien n'est pas une image" }, 415);

  if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) return json({ error: "Image trop lourde" }, 413);
  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_BYTES) return json({ error: "Image trop lourde" }, 413);

  return new Response(buf, { headers: { ...cors, "Content-Type": type, "Cache-Control": "no-store" } });
});
