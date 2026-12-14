// Accès générique et auto-découvrant à toute l'appli.
//
// Le connecteur ne connaît pas la liste des rubriques à l'avance : il lit la base à chaque appel
// (fonction SQL mcp_schema). Toute table qui a une colonne user_id, et tout champ ajouté plus tard,
// est donc accessible à ChatGPT dès sa mise en production, sans nouvelle commande.
//
// Sécurité : chaque requête est filtrée sur le compte du jeton (user_id). Les tables techniques et
// les champs secrets ne sont jamais exposés. Les suppressions demandent une confirmation explicite
// et passent par une corbeille restaurable (30 jours).

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

type Col = { name: string; type: string; nullable: boolean; has_default: boolean; comment: string | null };
type FK = { column: string; table: string; on_delete: string };
type TableInfo = { table: string; comment: string | null; columns: Col[]; primary_key: string[] | null; foreign_keys: FK[] | null; checks: string[] | null };
type Args = Record<string, unknown>;
type Row = Record<string, unknown>;
export type GTool = { name: string; title: string; description: string; inputSchema: Record<string, unknown>; write?: boolean; destructive?: boolean; run: (uid: string, a: Args) => Promise<unknown> };

/** Tables jamais exposées (jetons, technique). */
const HIDDEN_TABLES = new Set(["share_tokens", "instagram_link", "mcp_trash", "mcp_migrations"]);
/** Champs jamais exposés ni modifiables. */
const SECRET_COL = /(^|_)(token|secret|password|access_key|api_key)($|_)/i;
const READ_ONLY = new Set(["user_id", "created_at", "updated_at", "slot_label"]);
/** Champs photo : une photo privée de l'appli n'est jamais transmise, seules les adresses https le sont. */
const PHOTO_COL = /(^|_)(photo|photos|cover_url|photo_url|ref|image|images)$/i; // original_ref / current_ref : photos privées aussi
// « documents » (billets, PDF) : fichiers privés, seuls leurs noms sont transmis (voir clean)

/** Noms français des rubriques connues. Une nouvelle table garde simplement son nom technique. */
const NOMS: Record<string, string> = {
  destinations: "destinations", posts: "posts", blocs: "blocs", ideas: "idees", collabs: "collaborations",
  places: "lieux", mood_photos: "mood_board", vrac_photos: "a_trier", itinerary_stops: "itineraire",
  departements: "departements", shares: "partages", suggestions: "suggestions",
  mood_categories: "categories_mood_board", reservations: "reservations", budget_lines: "budget", budget_categories: "categories_budget",
  photo_edits: "retouches", photo_presets: "presets_photo",
};
/** Champ servant de nom lisible, pour retrouver un élément par son nom. */
const LABEL_COLS = ["name", "title", "label", "partner", "text", "place_name", "caption", "ref"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });

export function makeGeneric(db: SupabaseClient) {
  let cache: { at: number; tables: Map<string, TableInfo> } | null = null;

  async function schema(): Promise<Map<string, TableInfo>> {
    if (cache && Date.now() - cache.at < 15_000) return cache.tables;
    const { data, error } = await db.rpc("mcp_schema");
    if (error) throw new Error("Le connecteur générique n'est pas encore activé dans la base (fonction mcp_schema manquante).");
    const tables = new Map<string, TableInfo>();
    for (const t of (data as TableInfo[]) ?? []) if (!HIDDEN_TABLES.has(t.table)) tables.set(t.table, t);
    cache = { at: Date.now(), tables };
    return tables;
  }

  const publicName = (table: string) => NOMS[table] ?? table;
  async function resolveTable(name: unknown): Promise<TableInfo> {
    const n = str(name)?.toLowerCase().replace(/[\s-]+/g, "_");
    const tables = await schema();
    const hit = [...tables.values()].find((t) => t.table === n || publicName(t.table) === n);
    if (!hit) throw new Error(`Rubrique « ${name} » inconnue. Rubriques disponibles : ${[...tables.keys()].map(publicName).join(", ")}.`);
    return hit;
  }

  const cols = (t: TableInfo) => t.columns.filter((c) => !SECRET_COL.test(c.name));
  const keyCols = (t: TableInfo) => (t.primary_key ?? ["id"]).filter((k) => k !== "user_id");
  const fkOf = (t: TableInfo, col: string) => (t.foreign_keys ?? []).find((f) => f.column === col && f.table !== "users");

  /** Valeurs autorisées d'un champ, lues dans les contraintes CHECK de la base. */
  function enumOf(t: TableInfo, col: string): string[] | undefined {
    for (const c of t.checks ?? []) {
      const m = c.match(/\((?:\()?(\w+)\s*=\s*ANY\s*\(\s*(?:\()?ARRAY\[(.+?)\]/i);
      if (m && m[1] === col) return [...m[2].matchAll(/'((?:[^']|'')*)'/g)].map((x) => x[1].replace(/''/g, "'"));
    }
    return undefined;
  }

  function jsonType(pg: string): string {
    if (/^(integer|bigint|smallint)/.test(pg)) return "entier";
    if (/^(double|real|numeric)/.test(pg)) return "nombre";
    if (pg === "boolean") return "oui/non (true/false)";
    if (pg === "date") return "date (AAAA-MM-JJ)";
    if (pg.startsWith("timestamp")) return "date et heure (ISO, heure de Paris)";
    if (pg === "uuid") return "identifiant";
    if (pg.startsWith("jsonb") || pg.startsWith("json")) return "objet ou liste JSON";
    if (pg.endsWith("[]")) return "liste";
    return "texte";
  }

  async function describe(t: TableInfo) {
    const tables = await schema();
    const enfants = [...tables.values()].flatMap((o) => (o.foreign_keys ?? []).filter((f) => f.table === t.table).map((f) => `${publicName(o.table)}.${f.column}`));
    return {
      rubrique: publicName(t.table),
      table: t.table,
      description: t.comment ?? undefined,
      identifiant: keyCols(t).join(" + "),
      champs: cols(t).filter((c) => c.name !== "user_id").map((c) => {
        const fk = fkOf(t, c.name);
        return {
          nom: c.name,
          type: jsonType(c.type),
          obligatoire_a_la_creation: !c.nullable && !c.has_default && !READ_ONLY.has(c.name),
          modifiable: !READ_ONLY.has(c.name) && !(keyCols(t).includes(c.name) && c.name === "id"),
          valeurs_possibles: enumOf(t, c.name),
          lien_vers: fk ? `${publicName(fk.table)} (identifiant ou nom)` : undefined,
          photo: PHOTO_COL.test(c.name) ? "adresse https uniquement ; les photos privées de l'appli ne sont pas transmises" : undefined,
          description: c.comment ?? undefined,
        };
      }),
      elements_lies: enfants.length ? enfants : undefined,
    };
  }

  /** Nettoie une ligne avant de la renvoyer : pas de user_id, pas de secret, pas de photo privée. */
  function clean(t: TableInfo, r: Row): Row {
    const out: Row = {};
    for (const c of cols(t)) {
      if (c.name === "user_id") continue;
      let v = r[c.name];
      if (c.name === "documents" && Array.isArray(v)) {
        // Documents privés (billets, PDF) : seuls leurs noms sont transmis
        v = v.map((d) => (d && typeof d === "object" ? { nom: (d as Row).name ?? null, type: (d as Row).type ?? null, lien: /^https:\/\//.test(String((d as Row).ref ?? "")) ? (d as Row).ref : undefined } : d));
      } else if (PHOTO_COL.test(c.name)) {
        const hide = (x: unknown) => (typeof x === "string" && x && !/^https?:\/\//.test(x) ? "(photo privée de l'appli)" : x);
        v = Array.isArray(v) ? v.map(hide) : hide(v);
      }
      out[c.name] = v;
    }
    return out;
  }

  /** Retrouve l'identifiant d'un élément lié, à partir de son identifiant ou de son nom. */
  async function resolveRef(uid: string, table: string, v: unknown): Promise<unknown> {
    if (v === null || v === "") return null;
    if (typeof v !== "string" || UUID.test(v)) return v;
    const tables = await schema();
    const t = tables.get(table);
    if (!t) return v;
    const label = LABEL_COLS.find((l) => t.columns.some((c) => c.name === l));
    if (!label) return v;
    const { data } = await db.from(table).select(`id,${label}`).eq("user_id", uid);
    const rows = (data ?? []) as unknown as Row[];
    const low = v.toLowerCase();
    const hit = rows.find((r) => String(r[label] ?? "").toLowerCase() === low) ?? rows.find((r) => String(r[label] ?? "").toLowerCase().includes(low));
    if (!hit) throw new Error(`${publicName(table)} « ${v} » introuvable.`);
    return hit.id;
  }

  /** Vérifie et prépare les valeurs envoyées par ChatGPT. */
  async function prepare(uid: string, t: TableInfo, values: unknown, creating: boolean): Promise<Row> {
    if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error("« valeurs » doit être un objet { champ: valeur }.");
    const known = new Map(cols(t).map((c) => [c.name, c]));
    const out: Row = {};
    for (const [k0, v] of Object.entries(values as Row)) {
      // « destination » est accepté pour « destination_id », etc.
      const k = known.has(k0) ? k0 : known.has(`${k0}_id`) ? `${k0}_id` : k0;
      const c = known.get(k);
      if (!c || SECRET_COL.test(k)) throw new Error(`Champ « ${k0} » inconnu dans ${publicName(t.table)}. Champs possibles : ${[...known.keys()].filter((n) => !READ_ONLY.has(n)).join(", ")}.`);
      if (READ_ONLY.has(k)) continue;
      if (k === "id" && !creating) continue;
      const allowed = enumOf(t, k);
      if (allowed && v !== null && !(Array.isArray(v) ? v : [v]).every((x) => allowed.includes(String(x)))) throw new Error(`Valeur « ${v} » impossible pour ${k}. Choix : ${allowed.join(", ")}.`);
      if (PHOTO_COL.test(k) && v !== null) {
        const bad = (x: unknown) => typeof x !== "string" || !/^https:\/\//.test(x);
        const ok = (x: unknown) => typeof x === "string" && (!bad(x) || x === "(photo privée de l'appli)");
        if (Array.isArray(v) ? v.some((x) => !ok(x)) : bad(v)) throw new Error(`${k} : seules des adresses d'image en https:// sont acceptées.`);
      }
      if (k === "documents" && v !== null) {
        if (!Array.isArray(v) || v.some((d) => !d || typeof d !== "object" || !/^https:\/\//.test(String((d as Row).ref ?? (d as Row).lien ?? ""))))
          throw new Error("documents : seuls des liens https sont acceptés, sous la forme [{ \"name\": \"Billet\", \"ref\": \"https://…\" }]. Les fichiers privés s'ajoutent depuis l'appli.");
        out[k] = (v as Row[]).map((d) => ({ name: d.name ?? d.nom ?? "Document", ref: d.ref ?? d.lien, type: d.type ?? "lien" }));
        continue;
      }
      const fk = fkOf(t, k);
      out[k] = fk ? await resolveRef(uid, fk.table, v) : v;
    }
    if (creating) {
      const missing = cols(t).filter((c) => !c.nullable && !c.has_default && !READ_ONLY.has(c.name) && out[c.name] === undefined).map((c) => c.name);
      if (missing.length) throw new Error(`Champs obligatoires manquants pour ${publicName(t.table)} : ${missing.join(", ")}.`);
      out.user_id = uid;
    }
    return out;
  }

  /** Filtre « cet élément » : par identifiant (ou clé), toujours limité au compte. */
  function byKey(t: TableInfo, q: any, uid: string, id: unknown) {
    const keys = keyCols(t);
    q = q.eq("user_id", uid);
    if (keys.length === 1) return q.eq(keys[0], id);
    if (id && typeof id === "object") { for (const k of keys) q = q.eq(k, (id as Row)[k]); return q; }
    throw new Error(`Identifiant attendu : objet { ${keys.join(", ")} }.`);
  }
  const ids = (a: Args) => (Array.isArray(a.ids) ? a.ids : a.id !== undefined ? [a.id] : []);

  // ───────────── Commandes ─────────────
  const tools: GTool[] = [
    {
      name: "decouvrir", title: "Découvrir l'appli",
      description: "À appeler en premier en cas de doute. Décrit TOUT ce que contient l'appli Une archi en voyage, toujours à jour : chaque rubrique (destinations, posts, blocs, itinéraire, à trier, mood board, idées, collaborations, lieux… et toutes celles ajoutées depuis), ses champs, leurs valeurs possibles, les liens entre rubriques et les commandes disponibles. Avec « rubrique », donne le détail d'une seule rubrique.",
      inputSchema: obj({ rubrique: { type: "string", description: "Facultatif : nom d'une rubrique (ex. itineraire)" } }),
      async run(_uid: string, a: Args) {
        if (str(a.rubrique)) return await describe(await resolveTable(a.rubrique));
        const tables = await schema();
        return {
          appli: "Une archi en voyage",
          principe: "Chaque rubrique se manipule avec les mêmes commandes génériques : lister, lire, creer, modifier, supprimer, reordonner, exporter, importer. Les éléments liés se désignent par leur identifiant ou leur nom (ex. destination: \"Stockholm\"). Tout changement est visible immédiatement sur tous les appareils.",
          commandes: {
            lister: "rechercher et filtrer les éléments d'une rubrique",
            lire: "un élément complet par son identifiant",
            creer: "ajouter un ou plusieurs éléments",
            modifier: "changer des champs d'un ou plusieurs éléments (fusion possible des champs JSON)",
            supprimer: "supprimer (confirmation obligatoire, élément gardé 30 jours en corbeille avec ses éléments liés)",
            corbeille: "voir les suppressions récentes", restaurer: "annuler une suppression",
            reordonner: "changer l'ordre (champ position)",
            exporter: "tout ou partie des données en JSON", importer: "ajouter des éléments en lot",
          },
          photos: "Les photos de l'iPhone restent privées dans l'appli. Pour une image, donner une adresse https.",
          rubriques: [...tables.values()].map((t) => ({ rubrique: publicName(t.table), description: t.comment ?? undefined, champs: cols(t).filter((c) => !READ_ONLY.has(c.name)).map((c) => c.name) })),
        };
      },
    },
    {
      name: "lister", title: "Lister ou rechercher",
      description: "Liste les éléments de n'importe quelle rubrique de l'appli (voir « decouvrir »), avec filtres, recherche texte, tri et pagination.",
      inputSchema: obj({
        rubrique: { type: "string", description: "Ex. destinations, posts, itineraire, a_trier, mood_board, idees, collaborations, lieux, blocs…" },
        filtres: { type: "object", description: "{ champ: valeur } ; une liste = « l'une de ces valeurs » ; un lien peut se donner par son nom (ex. { \"destination\": \"Stockholm\", \"plan\": \"beau\" })" },
        recherche: { type: "string", description: "Texte cherché dans tous les champs texte" },
        tri: { type: "string", description: "Champ de tri" }, ordre: { type: "string", enum: ["croissant", "decroissant"] },
        limite: { type: "integer", description: "50 par défaut, 500 au maximum" }, decalage: { type: "integer" },
      }, ["rubrique"]),
      async run(uid: string, a: Args) {
        const t = await resolveTable(a.rubrique);
        let q = db.from(t.table).select("*", { count: "exact" }).eq("user_id", uid);
        if (a.filtres && typeof a.filtres === "object") {
          const f = await prepare(uid, t, a.filtres, false);
          for (const [k, v] of Object.entries(f)) q = Array.isArray(v) && !PHOTO_COL.test(k) ? q.in(k, v) : v === null ? q.is(k, null) : q.eq(k, v);
        }
        if (str(a.recherche)) {
          const txt = cols(t).filter((c) => c.type === "text" && !PHOTO_COL.test(c.name)).map((c) => `${c.name}.ilike.%${String(a.recherche).replace(/[,()%]/g, " ")}%`);
          if (txt.length) q = q.or(txt.join(","));
        }
        const sort = str(a.tri) ?? (t.columns.some((c) => c.name === "position") ? "position" : t.columns.some((c) => c.name === "created_at") ? "created_at" : undefined);
        if (sort) q = q.order(sort, { ascending: a.ordre !== "decroissant" });
        const lim = Math.min(Math.max(Number(a.limite) || 50, 1), 500), off = Math.max(Number(a.decalage) || 0, 0);
        const { data, error, count } = await q.range(off, off + lim - 1);
        if (error) throw error;
        return { rubrique: publicName(t.table), total: count, elements: (data ?? []).map((r) => clean(t, r)) };
      },
    },
    {
      name: "lire", title: "Lire un élément",
      description: "Renvoie un élément complet de n'importe quelle rubrique, avec la liste de ses éléments liés.",
      inputSchema: obj({ rubrique: { type: "string" }, id: { description: "Identifiant de l'élément" } }, ["rubrique", "id"]),
      async run(uid: string, a: Args) {
        const t = await resolveTable(a.rubrique);
        const { data, error } = await byKey(t, db.from(t.table).select("*"), uid, a.id).maybeSingle();
        if (error) throw error;
        if (!data) throw new Error("Élément introuvable.");
        const tables = await schema();
        const lies: Record<string, number> = {};
        if (keyCols(t).length === 1 && keyCols(t)[0] === "id") {
          for (const o of tables.values()) for (const f of o.foreign_keys ?? []) if (f.table === t.table) {
            const { count } = await db.from(o.table).select("*", { count: "exact", head: true }).eq("user_id", uid).eq(f.column, a.id as string);
            if (count) lies[publicName(o.table)] = count;
          }
        }
        return { ...clean(t, data), _elements_lies: Object.keys(lies).length ? lies : undefined };
      },
    },
    {
      name: "creer", title: "Créer",
      description: "Ajoute un élément (« valeurs ») ou plusieurs (« elements ») dans n'importe quelle rubrique. Voir « decouvrir » pour les champs.",
      write: true,
      inputSchema: obj({ rubrique: { type: "string" }, valeurs: { type: "object" }, elements: { type: "array", items: { type: "object" } } }, ["rubrique"]),
      async run(uid: string, a: Args) {
        const t = await resolveTable(a.rubrique);
        const list = Array.isArray(a.elements) ? a.elements : a.valeurs ? [a.valeurs] : [];
        if (!list.length) throw new Error("Rien à créer : donner « valeurs » ou « elements ».");
        if (list.length > 300) throw new Error("300 éléments au maximum par appel.");
        const rows = [];
        for (const v of list) rows.push(await prepare(uid, t, v, true));
        const { data, error } = await db.from(t.table).insert(rows).select("*");
        if (error) throw error;
        return { cree: data?.length ?? 0, elements: (data ?? []).map((r) => clean(t, r)) };
      },
    },
    {
      name: "modifier", title: "Modifier",
      description: "Change des champs d'un ou plusieurs éléments de n'importe quelle rubrique. Avec « fusionner »: true, les champs JSON (ex. réglages day_titles) sont complétés au lieu d'être remplacés.",
      write: true,
      inputSchema: obj({ rubrique: { type: "string" }, id: {}, ids: { type: "array" }, valeurs: { type: "object" }, fusionner: { type: "boolean" } }, ["rubrique", "valeurs"]),
      async run(uid: string, a: Args) {
        const t = await resolveTable(a.rubrique);
        const list = ids(a);
        if (!list.length) throw new Error("Donner « id » ou « ids ».");
        const v = await prepare(uid, t, a.valeurs, false);
        const out = [];
        for (const id of list) {
          let patch = v;
          if (Array.isArray(v.documents)) {
            // Les documents privés déjà présents (billets, PDF ajoutés dans l'appli) sont toujours conservés
            const { data: cur } = await byKey(t, db.from(t.table).select("documents"), uid, id).maybeSingle();
            const keep = ((cur?.documents as Row[]) ?? []).filter((d) => !/^https:\/\//.test(String(d.ref ?? "")));
            patch = { ...v, documents: [...keep, ...(v.documents as Row[])] };
          }
          if (a.fusionner) {
            const { data: cur } = await byKey(t, db.from(t.table).select("*"), uid, id).maybeSingle();
            if (!cur) throw new Error(`Élément ${JSON.stringify(id)} introuvable.`);
            patch = { ...patch };
            for (const [k, nv] of Object.entries(v)) if (nv && typeof nv === "object" && !Array.isArray(nv) && cur[k] && typeof cur[k] === "object") patch[k] = { ...(cur[k] as Row), ...(nv as Row) };
          }
          const { data, error } = await byKey(t, db.from(t.table).update(patch), uid, id).select("*");
          if (error) throw error;
          if (!data?.length) throw new Error(`Élément ${JSON.stringify(id)} introuvable.`);
          out.push(clean(t, data[0]));
        }
        return { modifie: out.length, elements: out };
      },
    },
    {
      name: "supprimer", title: "Supprimer",
      description: "Supprime un ou plusieurs éléments. Protection : il faut demander l'accord de Maëlig puis passer confirmation = \"SUPPRIMER\". Les éléments et tout ce qui leur est lié (ex. l'itinéraire d'une destination) vont en corbeille 30 jours, restaurables avec « restaurer ».",
      write: true, destructive: true,
      inputSchema: obj({ rubrique: { type: "string" }, id: {}, ids: { type: "array" }, confirmation: { type: "string", description: "Écrire exactement SUPPRIMER, après accord de Maëlig" } }, ["rubrique", "confirmation"]),
      async run(uid: string, a: Args) {
        if (a.confirmation !== "SUPPRIMER") throw new Error("Suppression refusée : demandez d'abord l'accord de Maëlig, puis renvoyez avec confirmation = \"SUPPRIMER\".");
        const t = await resolveTable(a.rubrique);
        const list = ids(a);
        if (!list.length) throw new Error("Donner « id » ou « ids ».");
        if (list.length > 50) throw new Error("50 éléments au maximum par suppression.");
        const tables = await schema();
        const lot = crypto.randomUUID();
        const trash: Row[] = [];
        const done: unknown[] = [];
        for (const id of list) {
          const { data: row } = await byKey(t, db.from(t.table).select("*"), uid, id).maybeSingle();
          if (!row) throw new Error(`Élément ${JSON.stringify(id)} introuvable : rien n'a été supprimé.`);
          trash.push({ user_id: uid, lot, table_name: t.table, rang: 0, data: row });
          // Éléments liés supprimés en cascade : gardés aussi en corbeille
          if (row.id) for (const o of tables.values()) for (const f of o.foreign_keys ?? []) if (f.table === t.table && f.on_delete === "c") {
            const { data: kids } = await db.from(o.table).select("*").eq("user_id", uid).eq(f.column, row.id as string);
            for (const k of kids ?? []) trash.push({ user_id: uid, lot, table_name: o.table, rang: 1, data: k });
          }
          done.push(id);
        }
        const { error: te } = await db.from("mcp_trash").insert(trash);
        if (te) throw new Error("Corbeille indisponible : suppression annulée par sécurité.");
        for (const id of done) {
          const { error } = await byKey(t, db.from(t.table).delete(), uid, id);
          if (error) throw error;
        }
        return { supprime: done.length, elements_lies_mis_en_corbeille: trash.length - done.length, corbeille_lot: lot, annuler: "restaurer avec ce lot" };
      },
    },
    {
      name: "corbeille", title: "Voir la corbeille",
      description: "Liste les suppressions des 30 derniers jours (par lot), restaurables avec « restaurer ».",
      inputSchema: obj({}),
      async run(uid: string, _a: Args) {
        const since = new Date(Date.now() - 30 * 864e5).toISOString();
        await db.from("mcp_trash").delete().eq("user_id", uid).lt("deleted_at", since);
        const { data } = await db.from("mcp_trash").select("lot,table_name,rang,data,deleted_at").eq("user_id", uid).order("deleted_at", { ascending: false }).limit(500);
        const lots = new Map<string, { lot: string; supprime_le: string; elements: string[] }>();
        for (const r of data ?? []) {
          const l = lots.get(r.lot) ?? { lot: r.lot, supprime_le: r.deleted_at, elements: [] as string[] };
          const label = LABEL_COLS.map((c) => (r.data as Row)[c]).find((x) => typeof x === "string") as string | undefined;
          l.elements.push(`${publicName(r.table_name)}${r.rang ? " (lié)" : ""} : ${label ?? (r.data as Row).id}`);
          lots.set(r.lot, l);
        }
        return [...lots.values()];
      },
    },
    {
      name: "restaurer", title: "Restaurer une suppression",
      description: "Remet en place tout un lot supprimé (élément et éléments liés).",
      write: true,
      inputSchema: obj({ lot: { type: "string" } }, ["lot"]),
      async run(uid: string, a: Args) {
        const { data } = await db.from("mcp_trash").select("*").eq("user_id", uid).eq("lot", a.lot as string).order("rang");
        if (!data?.length) throw new Error("Lot introuvable dans la corbeille.");
        for (const r of data) {
          const { error } = await db.from(r.table_name).upsert({ ...(r.data as Row), user_id: uid });
          if (error) throw new Error(`Restauration incomplète (${publicName(r.table_name)}) : ${error.message}`);
        }
        await db.from("mcp_trash").delete().eq("user_id", uid).eq("lot", a.lot as string);
        return { restaure: data.length };
      },
    },
    {
      name: "reordonner", title: "Réordonner",
      description: "Change l'ordre d'éléments : donner les identifiants dans l'ordre voulu (le premier prend la position 1). Ex. étapes d'une journée de l'itinéraire, photos à trier.",
      write: true,
      inputSchema: obj({ rubrique: { type: "string" }, ids: { type: "array" }, champ: { type: "string", description: "position par défaut" } }, ["rubrique", "ids"]),
      async run(uid: string, a: Args) {
        const t = await resolveTable(a.rubrique);
        const champ = str(a.champ) ?? "position";
        if (!t.columns.some((c) => c.name === champ)) throw new Error(`${publicName(t.table)} n'a pas de champ « ${champ} ».`);
        const list = ids(a);
        for (let i = 0; i < list.length; i++) {
          const { error } = await byKey(t, db.from(t.table).update({ [champ]: i + 1 }), uid, list[i]);
          if (error) throw error;
        }
        return { ok: true, ordre: list };
      },
    },
    {
      name: "exporter", title: "Exporter",
      description: "Exporte en JSON une rubrique (ou toutes), éventuellement filtrée. Les photos privées ne sont pas exportées.",
      inputSchema: obj({ rubrique: { type: "string", description: "Facultatif : toutes les rubriques sinon" }, filtres: { type: "object" } }),
      async run(uid: string, a: Args) {
        const tables = str(a.rubrique) ? [await resolveTable(a.rubrique)] : [...(await schema()).values()];
        const out: Record<string, unknown> = {};
        for (const t of tables) {
          let q = db.from(t.table).select("*").eq("user_id", uid);
          if (a.filtres && tables.length === 1) for (const [k, v] of Object.entries(await prepare(uid, t, a.filtres, false))) q = q.eq(k, v);
          const { data } = await q.limit(2000);
          out[publicName(t.table)] = (data ?? []).map((r) => clean(t, r));
        }
        return out;
      },
    },
    {
      name: "importer", title: "Importer",
      description: "Ajoute en lot des éléments dans une rubrique (ex. un itinéraire complet, une liste de lieux). Même format que « creer » avec « elements ».",
      write: true,
      inputSchema: obj({ rubrique: { type: "string" }, elements: { type: "array", items: { type: "object" } } }, ["rubrique", "elements"]),
      async run(uid: string, a: Args) {
        return await tools[3].run(uid, { rubrique: a.rubrique, elements: a.elements });
      },
    },
  ];
  return tools;
}
