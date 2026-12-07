// Fonction « mcp » : la porte d'accès de ChatGPT et Claude au studio.
//
// C'est un serveur MCP (Model Context Protocol, transport HTTP « streamable », sans état).
// L'adresse contient le jeton personnel :  …/functions/v1/bcp?cle=<jeton>  (la fonction a été déployée sous le nom « bcp »)
// Sans le bon jeton, rien n'est accessible. Régénérer le jeton dans l'appli coupe l'accès.
//
// À déployer avec « Verify JWT » désactivé (ChatGPT et Claude n'envoient pas de jeton Supabase).

import { createClient } from "jsr:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const APP_URL = "https://unearchienvoyage.github.io/une-archi-en-voyage/";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, mcp-session-id, mcp-protocol-version",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Expose-Headers": "mcp-session-id",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// ───────────── Outils ─────────────

const RUBRIQUES = ["Observation archi", "Carnet de voyage", "Illustration", "Bonnes adresses", "Un autre regard"];
const FORMATS = ["photo", "carrousel", "reel", "story"];
const POST_STATUS = ["idee", "a_preparer", "en_creation", "pret", "programme", "publie"];
// Lecture seule par défaut. Pour autoriser l'écriture : secret MCP_ECRITURE = oui dans Supabase.
const ALLOW_WRITE = ["oui", "yes", "true", "1"].includes(
  (Deno.env.get("MCP_ECRITURE") ?? Deno.env.get("MCP_ÉCRITURE") ?? Deno.env.get("mcp_ecriture") ?? "").trim().toLowerCase(),
);

type Args = Record<string, unknown>;
type Tool = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  write?: boolean;
  run: (uid: string, a: Args) => Promise<unknown>;
};

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });

async function destinationId(uid: string, name: unknown): Promise<string | null | undefined> {
  const n = str(name);
  if (!n) return undefined;
  const { data } = await db.from("destinations").select("id,name").eq("user_id", uid);
  const hit = (data ?? []).find((d) => d.name.toLowerCase() === n.toLowerCase())
    ?? (data ?? []).find((d) => d.name.toLowerCase().includes(n.toLowerCase()));
  if (hit) return hit.id;
  throw new Error(`Destination « ${n} » introuvable. Destinations existantes : ${(data ?? []).map((d) => d.name).join(", ") || "aucune"}.`);
}

async function destNames(uid: string) {
  const { data } = await db.from("destinations").select("id,name").eq("user_id", uid);
  return new Map((data ?? []).map((d) => [d.id, d.name]));
}

async function blocNames(uid: string) {
  const { data } = await db.from("blocs").select("id,name").eq("user_id", uid);
  return new Map((data ?? []).map((b) => [b.id, b.name]));
}

// Jamais de photo ni d'adresse de photo dans les réponses.
function cleanPost(p: Record<string, unknown>, names: Map<string, string>, blocs: Map<string, string>) {
  return {
    id: p.id, titre: p.title, destination: names.get(p.destination_id as string) ?? null,
    bloc: blocs.get(p.bloc_id as string) ?? null, rubrique: p.rubrique,
    format: p.format, avancement: p.status, date_prevue: p.scheduled_at, legende: p.caption,
    lien_canva: p.canva_url ?? null, nb_photos: Array.isArray(p.photos) ? p.photos.length : 0,
  };
}

const tools: Tool[] = [
  {
    name: "lister_posts",
    title: "Lister les posts",
    description: "Liste les posts Instagram préparés ou publiés dans le studio d'Une archi en voyage (titre, destination, rubrique, format, avancement, date prévue, légende). Filtres facultatifs.",
    inputSchema: obj({
      destination: { type: "string", description: "Nom de la destination (ex. Stockholm)" },
      avancement: { type: "string", enum: POST_STATUS },
      apres: { type: "string", description: "Date ISO : posts prévus à partir de cette date" },
      avant: { type: "string", description: "Date ISO : posts prévus avant cette date" },
    }),
    async run(uid, a) {
      let q = db.from("posts").select("*").eq("user_id", uid).order("scheduled_at", { ascending: true, nullsFirst: false });
      const did = await destinationId(uid, a.destination);
      if (did) q = q.eq("destination_id", did);
      if (str(a.avancement)) q = q.eq("status", a.avancement as string);
      if (str(a.apres)) q = q.gte("scheduled_at", a.apres as string);
      if (str(a.avant)) q = q.lt("scheduled_at", a.avant as string);
      const { data, error } = await q;
      if (error) throw error;
      const [names, blocs] = await Promise.all([destNames(uid), blocNames(uid)]);
      return (data ?? []).map((p) => cleanPost(p, names, blocs));
    },
  },
  {
    name: "lister_destinations",
    title: "Lister les destinations",
    description: "Liste les destinations (blocs éditoriaux : voyages, escapades, Bretagne secrète) avec le lien de la liste Google Maps et le nombre de posts.",
    inputSchema: obj({}),
    async run(uid) {
      const [{ data: d }, { data: p }] = await Promise.all([
        db.from("destinations").select("*").eq("user_id", uid).order("created_at"),
        db.from("posts").select("destination_id,status").eq("user_id", uid),
      ]);
      return (d ?? []).map((x) => ({
        id: x.id, nom: x.name, pays: x.country, type: x.kind, statut: x.status, liste_google_maps: x.maps_list_url, notes: x.notes,
        photo_de_couverture: x.cover_url ? "oui" : "non",
        posts: (p ?? []).filter((y) => y.destination_id === x.id).length,
        posts_publies: (p ?? []).filter((y) => y.destination_id === x.id && y.status === "publie").length,
      }));
    },
  },
  {
    name: "lister_blocs",
    title: "Lister les blocs",
    description: "Liste les blocs de 9 publications dans l'ordre du feed (le premier est en haut du feed), avec leur destination et leur remplissage.",
    inputSchema: obj({}),
    async run(uid) {
      const [{ data: b }, { data: p }, names] = await Promise.all([
        db.from("blocs").select("*").eq("user_id", uid).order("position", { ascending: false }),
        db.from("posts").select("bloc_id,status").eq("user_id", uid),
        destNames(uid),
      ]);
      return (b ?? []).map((x, i) => ({
        ordre: i + 1, id: x.id, nom: x.name, destination: names.get(x.destination_id) ?? null,
        posts: (p ?? []).filter((y) => y.bloc_id === x.id).length,
      }));
    },
  },
  {
    name: "lister_idees",
    title: "Lister les idées",
    description: "Liste les idées de contenus notées (texte, destination, rubrique, format).",
    inputSchema: obj({ destination: { type: "string" } }),
    async run(uid, a) {
      let q = db.from("ideas").select("*").eq("user_id", uid).order("created_at", { ascending: false });
      const did = await destinationId(uid, a.destination);
      if (did) q = q.eq("destination_id", did);
      const { data } = await q;
      const names = await destNames(uid);
      return (data ?? []).map((i) => ({ id: i.id, idee: i.text, detail: i.detail, destination: names.get(i.destination_id) ?? null, rubrique: i.rubrique, format: i.format }));
    },
  },
  {
    name: "lister_collaborations",
    title: "Lister les collaborations",
    description: "Liste les collaborations (hôtels, restaurants, activités) avec dates, livrables et statut.",
    inputSchema: obj({ destination: { type: "string" } }),
    async run(uid, a) {
      let q = db.from("collabs").select("*").eq("user_id", uid).order("date");
      const did = await destinationId(uid, a.destination);
      if (did) q = q.eq("destination_id", did);
      const { data } = await q;
      const names = await destNames(uid);
      return (data ?? []).map((c) => ({ id: c.id, partenaire: c.partner, type: c.kind, date: c.date, a_livrer: c.deliverable, statut: c.status, destination: names.get(c.destination_id) ?? null, notes: c.notes }));
    },
  },
  {
    name: "lister_lieux",
    title: "Lister les lieux enregistrés",
    description: "Liste les lieux enregistrés sur la carte de l'appli (nom, catégorie, ville, pays, statut, notes). Filtre facultatif par ville ou pays.",
    inputSchema: obj({ ville_ou_pays: { type: "string" } }),
    async run(uid, a) {
      let q = db.from("places").select("id,name,category,status,city,country,address,notes,website,source_url").eq("user_id", uid).order("country");
      const f = str(a.ville_ou_pays);
      if (f) q = q.or(`city.ilike.%${f.replace(/[,()%]/g, "")}%,country.ilike.%${f.replace(/[,()%]/g, "")}%`);
      const { data } = await q.limit(300);
      return data ?? [];
    },
  },
  {
    name: "search",
    title: "Rechercher",
    description: "Recherche un mot dans les posts, idées, destinations et collaborations.",
    inputSchema: obj({ query: { type: "string" } }, ["query"]),
    async run(uid, a) {
      const t = (str(a.query) ?? "").replace(/[,()%]/g, "");
      const like = `%${t}%`;
      const [p, i, d, c] = await Promise.all([
        db.from("posts").select("id,title,caption").eq("user_id", uid).or(`title.ilike.${like},caption.ilike.${like},rubrique.ilike.${like}`).limit(20),
        db.from("ideas").select("id,text").eq("user_id", uid).or(`text.ilike.${like},detail.ilike.${like}`).limit(20),
        db.from("destinations").select("id,name").eq("user_id", uid).ilike("name", like).limit(20),
        db.from("collabs").select("id,partner").eq("user_id", uid).ilike("partner", like).limit(20),
      ]);
      const results = [
        ...(p.data ?? []).map((x) => ({ id: `post:${x.id}`, title: `Post : ${x.title || (x.caption ?? "").slice(0, 50)}`, url: APP_URL })),
        ...(i.data ?? []).map((x) => ({ id: `idee:${x.id}`, title: `Idée : ${x.text.slice(0, 60)}`, url: APP_URL })),
        ...(d.data ?? []).map((x) => ({ id: `destination:${x.id}`, title: `Destination : ${x.name}`, url: APP_URL })),
        ...(c.data ?? []).map((x) => ({ id: `collab:${x.id}`, title: `Collaboration : ${x.partner}`, url: APP_URL })),
      ];
      return { results };
    },
  },
  {
    name: "fetch",
    title: "Ouvrir un élément",
    description: "Renvoie le contenu complet d'un élément trouvé avec search (id de la forme post:…, idee:…, destination:…, collab:…).",
    inputSchema: obj({ id: { type: "string" } }, ["id"]),
    async run(uid, a) {
      const [kind, id] = String(a.id).split(":");
      const table = { post: "posts", idee: "ideas", destination: "destinations", collab: "collabs" }[kind];
      if (!table || !id) throw new Error("Identifiant inconnu.");
      const { data } = await db.from(table).select("*").eq("user_id", uid).eq("id", id).maybeSingle();
      if (!data) throw new Error("Élément introuvable.");
      const { user_id: _u, photos: _p, cover_url: _c, photo_url: _ph, ...rest } = data;
      return { id: a.id, title: rest.title ?? rest.text ?? rest.name ?? rest.partner, text: JSON.stringify(rest, null, 2), url: APP_URL };
    },
  },
  {
    name: "ajouter_idee",
    title: "Ajouter une idée",
    description: "Note une nouvelle idée de contenu dans le studio.",
    write: true,
    inputSchema: obj({
      idee: { type: "string" }, detail: { type: "string" }, destination: { type: "string" },
      rubrique: { type: "string", enum: RUBRIQUES }, format: { type: "string", enum: FORMATS },
    }, ["idee"]),
    async run(uid, a) {
      const { data, error } = await db.from("ideas").insert({
        user_id: uid, text: str(a.idee), detail: str(a.detail) ?? null, destination_id: (await destinationId(uid, a.destination)) ?? null,
        rubrique: str(a.rubrique) ?? null, format: str(a.format) ?? null,
      }).select("id").single();
      if (error) throw error;
      return { ok: true, id: data.id };
    },
  },
  {
    name: "creer_post",
    title: "Créer un post",
    description: "Prépare un nouveau post Instagram dans le studio (sans photos : elles s'ajoutent depuis l'appli).",
    write: true,
    inputSchema: obj({
      titre: { type: "string" }, legende: { type: "string" }, destination: { type: "string" },
      rubrique: { type: "string", enum: RUBRIQUES }, format: { type: "string", enum: FORMATS },
      date_prevue: { type: "string", description: "Date et heure ISO 8601, heure de Paris si non précisé" },
      avancement: { type: "string", enum: POST_STATUS },
    }, ["titre"]),
    async run(uid, a) {
      const { data, error } = await db.from("posts").insert({
        user_id: uid, title: str(a.titre), caption: str(a.legende) ?? null, destination_id: (await destinationId(uid, a.destination)) ?? null,
        rubrique: str(a.rubrique) ?? null, format: str(a.format) ?? "carrousel", scheduled_at: str(a.date_prevue) ?? null,
        status: str(a.avancement) ?? "a_preparer",
      }).select("id").single();
      if (error) throw error;
      return { ok: true, id: data.id };
    },
  },
  {
    name: "modifier_post",
    title: "Modifier un post",
    description: "Modifie un post existant (légende, titre, date, avancement, rubrique, format, destination). Seuls les champs fournis changent.",
    write: true,
    inputSchema: obj({
      id: { type: "string" }, titre: { type: "string" }, legende: { type: "string" }, destination: { type: "string" },
      rubrique: { type: "string", enum: RUBRIQUES }, format: { type: "string", enum: FORMATS },
      date_prevue: { type: "string" }, avancement: { type: "string", enum: POST_STATUS },
    }, ["id"]),
    async run(uid, a) {
      const patch: Record<string, unknown> = {};
      if (a.titre !== undefined) patch.title = str(a.titre) ?? null;
      if (a.legende !== undefined) patch.caption = str(a.legende) ?? null;
      if (a.rubrique !== undefined) patch.rubrique = str(a.rubrique) ?? null;
      if (a.format !== undefined) patch.format = a.format;
      if (a.date_prevue !== undefined) patch.scheduled_at = str(a.date_prevue) ?? null;
      if (a.avancement !== undefined) patch.status = a.avancement;
      if (a.destination !== undefined) patch.destination_id = (await destinationId(uid, a.destination)) ?? null;
      const { data, error } = await db.from("posts").update(patch).eq("user_id", uid).eq("id", a.id as string).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("Post introuvable.");
      return { ok: true };
    },
  },
  {
    name: "ajouter_destination",
    title: "Ajouter une destination",
    description: "Crée une nouvelle destination (bloc éditorial).",
    write: true,
    inputSchema: obj({
      nom: { type: "string" }, pays: { type: "string" }, type: { type: "string", enum: ["voyage", "escapade", "bretagne"] },
      liste_google_maps: { type: "string" }, notes: { type: "string" },
    }, ["nom"]),
    async run(uid, a) {
      const { data, error } = await db.from("destinations").insert({
        user_id: uid, name: str(a.nom), country: str(a.pays) ?? null, kind: str(a.type) ?? "voyage",
        maps_list_url: str(a.liste_google_maps) ?? null, notes: str(a.notes) ?? null,
      }).select("id").single();
      if (error) throw error;
      return { ok: true, id: data.id };
    },
  },
  {
    name: "ajouter_collaboration",
    title: "Ajouter une collaboration",
    description: "Enregistre une collaboration (hôtel, restaurant, activité…).",
    write: true,
    inputSchema: obj({
      partenaire: { type: "string" }, type: { type: "string", enum: ["hotel", "restaurant", "activite", "autre"] },
      destination: { type: "string" }, date: { type: "string", description: "AAAA-MM-JJ" }, a_livrer: { type: "string" },
      statut: { type: "string", enum: ["en_discussion", "confirme", "livre"] }, notes: { type: "string" },
    }, ["partenaire"]),
    async run(uid, a) {
      const { data, error } = await db.from("collabs").insert({
        user_id: uid, partner: str(a.partenaire), kind: str(a.type) ?? "autre", destination_id: (await destinationId(uid, a.destination)) ?? null,
        date: str(a.date) ?? null, deliverable: str(a.a_livrer) ?? null, status: str(a.statut) ?? "en_discussion", notes: str(a.notes) ?? null,
      }).select("id").single();
      if (error) throw error;
      return { ok: true, id: data.id };
    },
  },
];

const INSTRUCTIONS =
  "Studio Instagram de Maëlig (@unearchienvoyage, architecte d'intérieur, voyage et architecture). " +
  "Les posts sont rangés par destination (bloc éditorial), avec une rubrique et un format. " +
  "Avancement : a_preparer, en_creation, pret, publie. Les dates sont à l'heure de Paris.";

// ───────────── Protocole ─────────────

type Rpc = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: Record<string, unknown> };

async function handle(msg: Rpc, uid: string) {
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: msg.id, error: { code, message } });
  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      return ok({
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "une-archi-en-voyage", title: "Une archi en voyage", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({
        tools: tools.filter((t) => ALLOW_WRITE || !t.write).map((t) => ({
          name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema,
          annotations: { title: t.title, readOnlyHint: !t.write, destructiveHint: false, openWorldHint: false },
        })),
      });
    case "tools/call": {
      const tool = tools.find((t) => t.name === msg.params?.name && (ALLOW_WRITE || !t.write));
      if (!tool) return fail(-32602, "Outil inconnu");
      try {
        const out = await tool.run(uid, (msg.params?.arguments ?? {}) as Args);
        const structured = Array.isArray(out) ? { items: out } : out;
        return ok({ content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: structured, isError: false });
      } catch (e) {
        const message = e instanceof Error ? e.message : (e as { message?: string })?.message ?? String(e);
        return ok({ content: [{ type: "text", text: `Erreur : ${message}` }], isError: true });
      }
    }
    case "resources/list":
      return ok({ resources: [] });
    case "prompts/list":
      return ok({ prompts: [] });
    default:
      return fail(-32601, `Méthode non prise en charge : ${msg.method}`);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return new Response("Méthode non prise en charge", { status: 405, headers: { ...cors, Allow: "POST" } });

  const key = new URL(req.url).searchParams.get("cle") ?? "";
  if (!/^[0-9a-f]{32,}$/.test(key)) return json({ error: "Clé manquante ou invalide" }, 401);
  const { data: tok } = await db.from("share_tokens").select("user_id").eq("token", key).maybeSingle();
  if (!tok) return json({ error: "Clé manquante ou invalide" }, 401);

  let body: Rpc | Rpc[];
  try { body = await req.json(); } catch { return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON invalide" } }, 400); }

  const batch = Array.isArray(body) ? body : [body];
  const replies = [];
  for (const m of batch) {
    if (m.id === undefined || m.id === null) continue; // notifications : pas de réponse
    replies.push(await handle(m, tok.user_id));
  }
  if (!replies.length) return new Response(null, { status: 202, headers: cors });
  return json(Array.isArray(body) ? replies : replies[0]);
});
