// Fonction « mcp » : la porte d'accès de ChatGPT et Claude au studio.
//
// C'est un serveur MCP (Model Context Protocol, transport HTTP « streamable », sans état).
// L'adresse contient le jeton personnel :  …/functions/v1/bcp?cle=<jeton>  (la fonction a été déployée sous le nom « bcp »)
// Sans le bon jeton, rien n'est accessible. Régénérer le jeton dans l'appli coupe l'accès.
//
// À déployer avec « Verify JWT » désactivé (ChatGPT et Claude n'envoient pas de jeton Supabase).

import { createClient } from "jsr:@supabase/supabase-js@2";
import { makeGeneric } from "./generique.ts";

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
// Accès complet : lecture, ajouts, modifications et suppressions (à la demande de Maëlig). Jamais de photo de l'iPhone.
// Pour revenir à la lecture seule : secret MCP_ECRITURE = non dans Supabase.
const ALLOW_WRITE = (Deno.env.get("MCP_ECRITURE") ?? "").trim().toLowerCase() !== "non";

type Args = Record<string, unknown>;
type Tool = {
  destructive?: boolean;
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  write?: boolean;
  run: (uid: string, a: Args) => Promise<unknown>;
};

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });

/** Octets → base64 (pour joindre une image à une réponse MCP). */
function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function destinationId(uid: string, name: unknown): Promise<string | null | undefined> {
  const n = str(name);
  if (!n) return undefined;
  const { data } = await db.from("destinations").select("id,name").eq("user_id", uid);
  const hit = (data ?? []).find((d) => d.name.toLowerCase() === n.toLowerCase())
    ?? (data ?? []).find((d) => d.name.toLowerCase().includes(n.toLowerCase()));
  if (hit) return hit.id;
  throw new Error(`Destination « ${n} » introuvable. Destinations existantes : ${(data ?? []).map((d) => d.name).join(", ") || "aucune"}.`);
}

async function blocId(uid: string, name: unknown): Promise<{ id: string; destination_id: string | null } | undefined> {
  const n = str(name);
  if (!n) return undefined;
  const { data } = await db.from("blocs").select("id,name,destination_id").eq("user_id", uid);
  const hit = (data ?? []).find((b) => b.name.toLowerCase() === n.toLowerCase())
    ?? (data ?? []).find((b) => b.name.toLowerCase().includes(n.toLowerCase()));
  if (hit) return hit;
  throw new Error(`Bloc « ${n} » introuvable. Blocs existants : ${(data ?? []).map((b) => b.name).join(", ") || "aucun"}.`);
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
    id: p.id, numero: p.slot_label ?? null, titre: p.title, destination: names.get(p.destination_id as string) ?? null,
    bloc: blocs.get(p.bloc_id as string) ?? null, rubrique: p.rubrique,
    format: p.format, avancement: p.status, date_prevue: p.scheduled_at, legende: p.caption,
    lien_canva: p.canva_url ?? null, nb_photos: Array.isArray(p.photos) ? p.photos.length : 0,
  };
}


// ───── Saison, durée (mêmes règles que l'appli) ─────
const DEPARTEMENTS = ["Ille-et-Vilaine", "Côtes-d’Armor", "Finistère", "Morbihan"];
const SAISONS = ["Printemps", "Été", "Automne", "Hiver"];
const SUD = ["afrique du sud", "argentine", "australie", "bolivie", "botswana", "brésil", "bresil", "chili", "fidji", "lesotho", "madagascar", "malawi", "maurice", "mozambique", "namibie", "nouvelle-zélande", "nouvelle-zelande", "paraguay", "pérou", "perou", "polynésie", "polynesie", "réunion", "reunion", "mayotte", "nouvelle-calédonie", "nouvelle-caledonie", "samoa", "tonga", "uruguay", "zambie", "zimbabwe", "eswatini", "angola", "tanzanie", "seychelles", "vanuatu", "indonésie", "indonesie"];
function hemisphere(x: Record<string, unknown>) {
  if (x.hemisphere) return x.hemisphere as string;
  const hay = `${x.country ?? ""} ${x.name ?? ""}`.toLowerCase();
  return SUD.some((c) => hay.includes(c)) ? "sud" : "nord";
}
function saison(x: Record<string, unknown>): string | null {
  if (!x.start_date) return null;
  const a = new Date(`${x.start_date}T12:00:00Z`).getTime();
  const b = x.end_date ? new Date(`${x.end_date}T12:00:00Z`).getTime() : a;
  const m = new Date((a + b) / 2).getUTCMonth();
  const n = m <= 1 || m === 11 ? "Hiver" : m <= 4 ? "Printemps" : m <= 7 ? "Été" : "Automne";
  if (hemisphere(x) === "nord") return n;
  return ({ Hiver: "Été", Printemps: "Automne", "Été": "Hiver", Automne: "Printemps" } as Record<string, string>)[n];
}
function duree(x: Record<string, unknown>): number | null {
  if (!x.start_date || !x.end_date) return null;
  return Math.round((new Date(x.end_date as string).getTime() - new Date(x.start_date as string).getTime()) / 86400000) + 1;
}
function normDep(v: unknown): string | null {
  const t = str(v);
  if (!t) return null;
  const k = t.toLowerCase().replace(/['’\s-]/g, "");
  const hit = DEPARTEMENTS.find((d) => d.toLowerCase().replace(/['’\s-]/g, "") === k);
  if (!hit) throw new Error(`Département inconnu. Choix : ${DEPARTEMENTS.join(", ")}.`);
  return hit;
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
    description: "Liste les destinations avec catégorie (voyage, escapade = Escapades & découvertes, bretagne = Bretagne secrète), département breton, dates, durée, saison (selon l'hémisphère), statut, lien de liste Google Maps et nombre de posts. Filtres cumulables et tri facultatifs.",
    inputSchema: obj({
      categorie: { type: "string", enum: ["voyage", "escapade", "bretagne"] },
      departement: { type: "string", enum: ["Ille-et-Vilaine", "Côtes-d’Armor", "Finistère", "Morbihan"] },
      saison: { type: "string", enum: ["Printemps", "Été", "Automne", "Hiver"] },
      statut: { type: "string", enum: ["a_venir", "en_cours", "termine"] },
      tri: { type: "string", enum: ["date", "alpha", "saison"], description: "date = plus récent d'abord" },
    }),
    async run(uid, a) {
      const [{ data: d }, { data: p }] = await Promise.all([
        db.from("destinations").select("*").eq("user_id", uid),
        db.from("posts").select("destination_id,status").eq("user_id", uid),
      ]);
      let list = (d ?? []).map((x) => ({
        id: x.id, nom: x.name, pays: x.country, categorie: x.kind, departement: x.department ?? null,
        date_debut: x.start_date ?? null, date_fin: x.end_date ?? null, duree_jours: duree(x), saison: saison(x),
        hemisphere: hemisphere(x), statut: x.status, liste_google_maps: x.maps_list_url, notes: x.notes,
        photo_de_couverture: x.cover_url ? "oui" : "non",
        posts: (p ?? []).filter((y) => y.destination_id === x.id).length,
        posts_publies: (p ?? []).filter((y) => y.destination_id === x.id && y.status === "publie").length,
      }));
      if (a.categorie) list = list.filter((x) => x.categorie === a.categorie);
      if (a.departement) list = list.filter((x) => x.departement === normDep(a.departement));
      if (a.saison) list = list.filter((x) => x.saison === a.saison);
      if (a.statut) list = list.filter((x) => x.statut === a.statut);
      const byDate = (x: typeof list[0], y: typeof list[0]) => (y.date_debut ?? "").localeCompare(x.date_debut ?? "") || x.nom.localeCompare(y.nom, "fr");
      if (a.tri === "alpha") list.sort((x, y) => x.nom.localeCompare(y.nom, "fr"));
      else if (a.tri === "saison") list.sort((x, y) => ((SAISONS.indexOf(x.saison ?? "") + 10) % 10) - ((SAISONS.indexOf(y.saison ?? "") + 10) % 10) || byDate(x, y));
      else list.sort(byDate);
      return list;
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
    description: "Prépare un nouveau post Instagram dans le studio, éventuellement rangé dans un bloc. Les photos s'ajoutent depuis l'appli sur l'iPhone.",
    write: true,
    inputSchema: obj({
      titre: { type: "string" }, legende: { type: "string" }, destination: { type: "string" },
      rubrique: { type: "string", enum: RUBRIQUES }, format: { type: "string", enum: FORMATS },
      date_prevue: { type: "string", description: "Date et heure ISO 8601, heure de Paris si non précisé" },
      avancement: { type: "string", enum: POST_STATUS },
      bloc: { type: "string", description: "Nom du bloc (ex. Budapest bloc 01) ; la destination en découle" },
      lien_canva: { type: "string" },
    }, ["titre"]),
    async run(uid, a) {
      const b = await blocId(uid, a.bloc);
      const { data, error } = await db.from("posts").insert({
        user_id: uid, title: str(a.titre), caption: str(a.legende) ?? null,
        destination_id: b?.destination_id ?? (await destinationId(uid, a.destination)) ?? null,
        bloc_id: b?.id ?? null, canva_url: str(a.lien_canva) ?? null,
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
      bloc: { type: "string", description: "Nom du bloc où ranger le post" }, lien_canva: { type: "string" },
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
      if (a.lien_canva !== undefined) patch.canva_url = str(a.lien_canva) ?? null;
      if (a.bloc !== undefined) {
        const b = await blocId(uid, a.bloc);
        patch.bloc_id = b?.id ?? null;
        if (b?.destination_id) patch.destination_id = b.destination_id;
      }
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
      departement: { type: "string", enum: ["Ille-et-Vilaine", "Côtes-d’Armor", "Finistère", "Morbihan"] },
      date_debut: { type: "string", description: "AAAA-MM-JJ" }, date_fin: { type: "string", description: "AAAA-MM-JJ" },
      statut: { type: "string", enum: ["a_venir", "en_cours", "termine"] },
      hemisphere: { type: "string", enum: ["nord", "sud"], description: "Seulement pour corriger le calcul automatique" },
    }, ["nom"]),
    async run(uid, a) {
      const { data, error } = await db.from("destinations").insert({
        user_id: uid, name: str(a.nom), country: str(a.pays) ?? null, kind: str(a.type) ?? "voyage",
        maps_list_url: str(a.liste_google_maps) ?? null, notes: str(a.notes) ?? null,
        department: normDep(a.departement), start_date: str(a.date_debut) ?? null, end_date: str(a.date_fin) ?? null,
        status: str(a.statut) ?? "a_venir", hemisphere: str(a.hemisphere) ?? null,
      }).select("id").single();
      if (!error) await db.from("blocs").insert({ user_id: uid, name: `${str(a.nom)} bloc 01`, destination_id: data.id });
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
  /* ───── Blocs ───── */
  {
    name: "creer_bloc", title: "Créer un bloc", write: true,
    description: "Crée un bloc de 9 publications pour une destination. Il est placé en haut du feed (publié en dernier).",
    inputSchema: obj({ nom: { type: "string" }, destination: { type: "string" } }, ["destination"]),
    async run(uid, a) {
      const did = await destinationId(uid, a.destination);
      const { count } = await db.from("blocs").select("id", { count: "exact", head: true }).eq("user_id", uid).eq("destination_id", did!);
      const { data: d } = await db.from("destinations").select("name").eq("id", did!).single();
      const name = str(a.nom) ?? `${d?.name ?? "Bloc"} bloc ${String((count ?? 0) + 1).padStart(2, "0")}`;
      const { data, error } = await db.from("blocs").insert({ user_id: uid, name, destination_id: did }).select("id").single();
      if (error) throw error;
      return { ok: true, id: data.id, nom: name };
    },
  },
  {
    name: "renommer_bloc", title: "Renommer un bloc", write: true,
    description: "Renomme un bloc.",
    inputSchema: obj({ bloc: { type: "string" }, nouveau_nom: { type: "string" } }, ["bloc", "nouveau_nom"]),
    async run(uid, a) {
      const b = await blocId(uid, a.bloc);
      const { error } = await db.from("blocs").update({ name: str(a.nouveau_nom) }).eq("user_id", uid).eq("id", b!.id);
      if (error) throw error;
      return { ok: true };
    },
  },
  {
    name: "deplacer_bloc", title: "Déplacer un bloc", write: true,
    description: "Place un bloc entier juste avant ou juste après un autre bloc dans le feed (ses posts suivent). « avant » = plus haut dans le feed.",
    inputSchema: obj({ bloc: { type: "string" }, position: { type: "string", enum: ["avant", "apres"] }, reference: { type: "string", description: "Nom du bloc de référence" } }, ["bloc", "position", "reference"]),
    async run(uid, a) {
      const b = await blocId(uid, a.bloc), r = await blocId(uid, a.reference);
      const { data } = await db.from("blocs").select("id,position").eq("user_id", uid).order("position", { ascending: false });
      const list = (data ?? []).filter((x) => x.id !== b!.id);
      const i = list.findIndex((x) => x.id === r!.id);
      const above = a.position === "avant" ? list[i - 1] : list[i];
      const below = a.position === "avant" ? list[i] : list[i + 1];
      const pos = !above ? below.position + 1000 : !below ? above.position - 1000 : (above.position + below.position) / 2;
      const { error } = await db.from("blocs").update({ position: pos }).eq("id", b!.id);
      if (error) throw error;
      return { ok: true };
    },
  },
  {
    name: "supprimer_bloc", title: "Supprimer un bloc", write: true, destructive: true,
    description: "Supprime un bloc. Ses posts ne sont pas supprimés : ils restent, à ranger dans un autre bloc.",
    inputSchema: obj({ bloc: { type: "string" } }, ["bloc"]),
    async run(uid, a) {
      const b = await blocId(uid, a.bloc);
      const { error } = await db.from("blocs").delete().eq("user_id", uid).eq("id", b!.id);
      if (error) throw error;
      return { ok: true };
    },
  },
  /* ───── Modifications ───── */
  {
    name: "modifier_idee", title: "Modifier une idée", write: true,
    description: "Modifie une idée (texte, détail, destination, rubrique, format). Seuls les champs fournis changent.",
    inputSchema: obj({ id: { type: "string" }, idee: { type: "string" }, detail: { type: "string" }, destination: { type: "string" }, rubrique: { type: "string", enum: RUBRIQUES }, format: { type: "string", enum: FORMATS } }, ["id"]),
    async run(uid, a) {
      const patch: Record<string, unknown> = {};
      if (a.idee !== undefined) patch.text = str(a.idee);
      if (a.detail !== undefined) patch.detail = str(a.detail) ?? null;
      if (a.rubrique !== undefined) patch.rubrique = str(a.rubrique) ?? null;
      if (a.format !== undefined) patch.format = str(a.format) ?? null;
      if (a.destination !== undefined) patch.destination_id = (await destinationId(uid, a.destination)) ?? null;
      const { data, error } = await db.from("ideas").update(patch).eq("user_id", uid).eq("id", a.id as string).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("Idée introuvable.");
      return { ok: true };
    },
  },
  {
    name: "modifier_destination", title: "Modifier une destination", write: true,
    description: "Modifie une destination (nom, pays, catégorie, statut, département breton, dates de début et de fin, hémisphère, lien de liste Google Maps, notes). La durée et la saison se recalculent seules.",
    inputSchema: obj({ destination: { type: "string", description: "Nom actuel" }, nom: { type: "string" }, pays: { type: "string" }, type: { type: "string", enum: ["voyage", "escapade", "bretagne"] }, statut: { type: "string", enum: ["a_venir", "en_cours", "termine"] }, liste_google_maps: { type: "string" }, notes: { type: "string" }, departement: { type: "string", enum: ["Ille-et-Vilaine", "Côtes-d’Armor", "Finistère", "Morbihan"] }, date_debut: { type: "string", description: "AAAA-MM-JJ, vide pour effacer" }, date_fin: { type: "string", description: "AAAA-MM-JJ, vide pour effacer" }, hemisphere: { type: "string", enum: ["nord", "sud", "auto"] } }, ["destination"]),
    async run(uid, a) {
      const did = await destinationId(uid, a.destination);
      const patch: Record<string, unknown> = {};
      if (a.nom !== undefined) patch.name = str(a.nom);
      if (a.pays !== undefined) patch.country = str(a.pays) ?? null;
      if (a.type !== undefined) patch.kind = a.type;
      if (a.statut !== undefined) patch.status = a.statut;
      if (a.liste_google_maps !== undefined) patch.maps_list_url = str(a.liste_google_maps) ?? null;
      if (a.notes !== undefined) patch.notes = str(a.notes) ?? null;
      if (a.departement !== undefined) patch.department = normDep(a.departement);
      if (a.date_debut !== undefined) patch.start_date = str(a.date_debut) ?? null;
      if (a.date_fin !== undefined) patch.end_date = str(a.date_fin) ?? null;
      if (a.hemisphere !== undefined) patch.hemisphere = a.hemisphere === "auto" ? null : a.hemisphere;
      const { error } = await db.from("destinations").update(patch).eq("user_id", uid).eq("id", did!);
      if (error) throw error;
      return { ok: true };
    },
  },
  {
    name: "modifier_collaboration", title: "Modifier une collaboration", write: true,
    description: "Modifie une collaboration (partenaire, type, date, livrable, statut, notes).",
    inputSchema: obj({ id: { type: "string" }, partenaire: { type: "string" }, type: { type: "string", enum: ["hotel", "restaurant", "activite", "autre"] }, date: { type: "string" }, a_livrer: { type: "string" }, statut: { type: "string", enum: ["en_discussion", "confirme", "livre"] }, notes: { type: "string" } }, ["id"]),
    async run(uid, a) {
      const patch: Record<string, unknown> = {};
      if (a.partenaire !== undefined) patch.partner = str(a.partenaire);
      if (a.type !== undefined) patch.kind = a.type;
      if (a.date !== undefined) patch.date = str(a.date) ?? null;
      if (a.a_livrer !== undefined) patch.deliverable = str(a.a_livrer) ?? null;
      if (a.statut !== undefined) patch.status = a.statut;
      if (a.notes !== undefined) patch.notes = str(a.notes) ?? null;
      const { data, error } = await db.from("collabs").update(patch).eq("user_id", uid).eq("id", a.id as string).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("Collaboration introuvable.");
      return { ok: true };
    },
  },
  {
    name: "modifier_lieu", title: "Modifier un lieu", write: true,
    description: "Modifie un lieu de la carte (statut : a_decouvrir, a_visiter, visite ; catégorie ; notes ; destination).",
    inputSchema: obj({ id: { type: "string" }, statut: { type: "string", enum: ["a_decouvrir", "a_visiter", "visite"] }, categorie: { type: "string" }, notes: { type: "string" }, destination: { type: "string" } }, ["id"]),
    async run(uid, a) {
      const patch: Record<string, unknown> = {};
      if (a.statut !== undefined) patch.status = a.statut;
      if (a.categorie !== undefined) patch.category = str(a.categorie);
      if (a.notes !== undefined) patch.notes = str(a.notes) ?? null;
      if (a.destination !== undefined) patch.destination_id = (await destinationId(uid, a.destination)) ?? null;
      const { data, error } = await db.from("places").update(patch).eq("user_id", uid).eq("id", a.id as string).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("Lieu introuvable.");
      return { ok: true };
    },
  },
  {
    name: "ajouter_image_par_lien", title: "Ajouter une image par lien", write: true,
    description: "Ajoute à un post une image déjà en ligne, par son adresse web (https://…). Ne peut pas ajouter une photo de l'iPhone : celles-ci restent sur l'appareil et s'ajoutent depuis l'appli.",
    inputSchema: obj({ id: { type: "string", description: "Id du post" }, url: { type: "string" } }, ["id", "url"]),
    async run(uid, a) {
      const url = str(a.url);
      if (!url || !/^https:\/\//.test(url)) throw new Error("Adresse d'image invalide (https:// attendu).");
      const { data: p } = await db.from("posts").select("photos").eq("user_id", uid).eq("id", a.id as string).maybeSingle();
      if (!p) throw new Error("Post introuvable.");
      const { error } = await db.from("posts").update({ photos: [...(p.photos ?? []), url] }).eq("id", a.id as string);
      if (error) throw error;
      return { ok: true };
    },
  },
  {
    name: "voir_photos", title: "Voir les miniatures des photos", write: false,
    description: "Montre les photos d'À trier (ou d'une destination) : chaque miniature (≈ 400 px) est jointe directement à la réponse, pour être regardée. Aucun lien n'est donné, donc rien ne peut être téléchargé depuis ici. Les originaux restent privés et ne sont jamais donnés. Une photo seulement présente sur l'iPhone, pas encore envoyée dans le cloud, n'a pas de miniature : le statut l'indique.",
    inputSchema: obj({
      destination: { type: "string", description: "Nom de la destination (facultatif)" },
      limite: { type: "integer", description: "Nombre de photos (5 par défaut, 10 au maximum)" },
    }),
    async run(uid, a) {
      const destId = await destinationId(uid, a.destination);
      let q = db.from("vrac_photos").select("id,destination_id,bloc_id,position,post_id,taken_at,ref")
        .eq("user_id", uid).order("position", { ascending: true }).limit(Math.min(Number(a.limite) || 5, 10));
      if (destId) q = q.eq("destination_id", destId);
      const { data, error } = await q;
      if (error) throw error;
      const photos = [];
      const __blocks: { type: string; data: string; mimeType: string }[] = [];
      for (const r of data ?? []) {
        let statut: string;
        if (typeof r.ref === "string" && r.ref.startsWith("cloud:")) {
          const thumb = r.ref.slice("cloud:".length).replace(/\.jpg$/, "_t.jpg");
          const { data: blob, error: e } = await db.storage.from("prive").download(thumb);
          if (blob && !e) {
            __blocks.push({ type: "image", data: toBase64(new Uint8Array(await blob.arrayBuffer())), mimeType: "image/jpeg" });
            statut = "miniature jointe ci-dessous";
          } else statut = "pas encore de miniature : ouvrir l'appli sur l'iPhone une fois";
        } else statut = "sur l'iPhone seulement, pas encore envoyée dans le cloud";
        photos.push({ id: r.id, destination_id: r.destination_id, bloc_id: r.bloc_id, position: r.position, post_id: r.post_id, taken_at: r.taken_at, statut });
      }
      return { total: photos.length, photos, __blocks };
    },
  },
  /* ───── Suppressions (à la demande de Maëlig) ───── */
  ...([
    ["supprimer_post", "Supprimer un post", "posts", "Supprime définitivement un post (ses photos restent sur l'iPhone)."],
    ["supprimer_idee", "Supprimer une idée", "ideas", "Supprime définitivement une idée."],
    ["supprimer_collaboration", "Supprimer une collaboration", "collabs", "Supprime définitivement une collaboration."],
    ["supprimer_lieu", "Supprimer un lieu", "places", "Supprime définitivement un lieu de la carte."],
    ["supprimer_destination", "Supprimer une destination", "destinations", "Supprime définitivement une destination et ses blocs. Ses posts et idées sont gardés (posts « à ranger dans un bloc »)."],
  ] as const).map(([name, title, table, description]): Tool => ({
    name, title, description, write: true, destructive: true,
    inputSchema: obj({ id: { type: "string" } }, ["id"]),
    async run(uid, a) {
      if (table === "destinations") await db.from("blocs").delete().eq("user_id", uid).eq("destination_id", a.id as string);
      const { data, error } = await db.from(table).delete().eq("user_id", uid).eq("id", a.id as string).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("Élément introuvable.");
      return { ok: true };
    },
  })),
];

// Commandes génériques : couvrent toute l'appli, y compris les rubriques et champs ajoutés plus tard.
tools.push(...makeGeneric(db));

const INSTRUCTIONS =
  "Studio Instagram de Maëlig (@unearchienvoyage, architecte d'intérieur, voyage et architecture). " +
  "Les posts sont rangés par destination (bloc éditorial), avec une rubrique et un format. " +
  "Avancement : idee, a_preparer, en_creation, pret, programme, publie. Les dates sont à l'heure de Paris. " +
  "ACCÈS COMPLET ET ÉVOLUTIF : l'appli contient plus que les posts (itinéraire jour par jour beau temps / pluie / réel, " +
  "infos pratiques, rubrique « à trier », mood board, idées, collaborations, lieux, réglages…) et de nouvelles rubriques " +
  "s'ajoutent régulièrement. En cas de doute, appeler d'abord « decouvrir » : la liste des rubriques et de leurs champs y est " +
  "toujours à jour. Les commandes génériques (lister, lire, creer, modifier, supprimer, reordonner, exporter, importer, " +
  "corbeille, restaurer) fonctionnent sur toutes les rubriques. Pour un itinéraire, créer des étapes dans la rubrique " +
  "« itineraire » (une étape par lieu, avec jour, heure, plan beau/pluie, note et idée de prise de vue) plutôt que du texte dans les notes. " +
  "Publications : chaque post a une numérotation automatique « Bloc N – Post M » (champ slot_label / numero), calculée selon sa position réelle et mise à jour seule à chaque déplacement ; ne jamais l'écrire dans le titre, qui est un titre personnalisé facultatif. " +
  "Itinéraire : une étape a aussi catégorie, durée, tarif par personne et devise, horaires d'ouverture, site, lien et statut de réservation, trajet vers l'étape suivante (travel) et photos. Déplacer une étape = modifier son jour (day) et sa position ; la dupliquer = la créer à nouveau dans un autre plan ou jour. " +
  "À trier (a_trier) : chaque photo a une section de pré-tri (bloc_id ; vide = « Non classées ») et une place libre (position). Une photo placée dans un post garde sa ligne avec post_id rempli : elle est alors masquée dans À trier ; vider post_id (et retirer la photo du post) la remet exactement à sa place. Ne jamais supprimer une photo pour la « déplacer ». Pour voir les photos, utiliser voir_photos : elle joint des miniatures à regarder directement dans la réponse, sans lien ; les originaux ne sont jamais transmis. " +
  "Retouches : la rubrique retouches garde, pour chaque photo retouchée dans l'appli, l'original (toujours conservé) et les réglages ; presets_photo contient les réglages favoris de Maëlig. Ne pas modifier current_ref/original_ref à la main. " +
  "Mood board : chaque inspiration (rubrique mood_board) peut avoir plusieurs catégories (category_ids, identifiants de categories_mood_board ; category_id = la première), une taille et un cadre de vignette (tile_size, frame, focal_x/focal_y), des idées photo (shot, framing, angle) et vidéo (video_idea, movement, reel_concept), des lieux associés (lieux), un moment et une météo idéals, et peut être reliée à une étape (stop_id). " +
  "Réservations (rubrique reservations) et budget (rubrique budget, lignes prevu ou reel, taux de conversion vers l'euro) sont reliables aux étapes ; une réservation ne compte dans le budget que via une ligne liée (reservation_id). " +
  "Lieux partagés : une étape, une inspiration et une réservation se relient au même lieu (rubrique lieux) par place_id ; modifier l'adresse ou la position du lieu met à jour toutes les fiches liées, et une étape « reel » liée marque le lieu comme visité. Avant de créer un lieu, chercher s'il existe déjà (lister lieux, recherche). " +
  "Ne jamais supprimer sans l'accord explicite de Maëlig.";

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
        serverInfo: { name: "une-archi-en-voyage", title: "Une archi en voyage", version: "2.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({
        tools: tools.filter((t) => ALLOW_WRITE || !t.write).map((t) => ({
          name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema,
          annotations: { title: t.title, readOnlyHint: !t.write, destructiveHint: !!t.destructive, openWorldHint: false },
        })),
      });
    case "tools/call": {
      const tool = tools.find((t) => t.name === msg.params?.name && (ALLOW_WRITE || !t.write));
      if (!tool) return fail(-32602, "Outil inconnu");
      try {
        const out = await tool.run(uid, (msg.params?.arguments ?? {}) as Args);
        // Images jointes à la réponse (ex. voir_photos) : sorties du texte, affichées directement, jamais sous forme de lien.
        const images = out && typeof out === "object" && !Array.isArray(out) && Array.isArray((out as { __blocks?: unknown }).__blocks)
          ? (out as { __blocks: unknown[] }).__blocks : [];
        const body = out && typeof out === "object" && !Array.isArray(out) ? (({ __blocks: _b, ...rest }) => rest)(out as Record<string, unknown>) : out;
        const structured = Array.isArray(body) ? { items: body } : body;
        return ok({ content: [{ type: "text", text: JSON.stringify(body) }, ...images], structuredContent: structured, isError: false });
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
