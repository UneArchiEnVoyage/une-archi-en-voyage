/*
 * Mode hors connexion.
 *
 * Toutes les requêtes de l'appli vers la base passent par `offlineFetch` (branché sur le client Supabase) :
 *  - en ligne : la requête part normalement, et chaque réponse est recopiée dans une base locale (IndexedDB) ;
 *  - hors ligne : les lectures sont rejouées sur cette copie locale (filtres, tri, limite), et les modifications
 *    sont appliquées à la copie locale puis mises en file d'attente ;
 *  - au retour du réseau : la file est envoyée dans l'ordre. Chaque nouvel élément reçoit son identifiant dès sa
 *    création sur l'appareil : un envoi répété ne crée donc jamais de doublon.
 * Les photos et documents d'un voyage sont copiés sur l'appareil par « Télécharger ce voyage ».
 */

const DB = "archi-offline";
const ROWS = "rows";      // clé : "table|id" → { t, r }
const OUTBOX = "outbox";  // file d'attente des modifications
const META = "meta";      // voyages téléchargés, dernière synchronisation…
const NO_ID = new Set(["departements"]); // tables sans colonne id

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((res, rej) => {
    const q = indexedDB.open(DB, 1);
    q.onupgradeneeded = () => {
      q.result.createObjectStore(ROWS);
      q.result.createObjectStore(OUTBOX, { autoIncrement: true });
      q.result.createObjectStore(META);
    };
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  });
  return dbp;
}
function req<T>(r: IDBRequest<T>): Promise<T> { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function store(name: string, mode: IDBTransactionMode) { return (await db()).transaction(name, mode).objectStore(name); }

export async function metaGet<T>(k: string): Promise<T | undefined> { try { return await req((await store(META, "readonly")).get(k)); } catch { return undefined; } }
export async function metaSet(k: string, v: unknown) { try { await req((await store(META, "readwrite")).put(v, k)); } catch { /* rien */ } }

type Row = Record<string, unknown>;
const rowKey = (t: string, r: Row) => `${t}|${r.id ?? JSON.stringify([r.user_id, r.name])}`;

/** Copie locale en mémoire, chargée une fois depuis IndexedDB. */
let mem: Map<string, Map<string, Row>> | null = null;
async function local(): Promise<Map<string, Map<string, Row>>> {
  if (mem) return mem;
  const m = new Map<string, Map<string, Row>>();
  try {
    const s = await store(ROWS, "readonly");
    const all = await req(s.getAll()) as { t: string; r: Row }[];
    for (const { t, r } of all) { if (!m.has(t)) m.set(t, new Map()); m.get(t)!.set(rowKey(t, r), r); }
  } catch { /* base locale indisponible */ }
  mem = m;
  return m;
}
async function persist(puts: { t: string; r: Row }[], dels: string[]) {
  if (!puts.length && !dels.length) return;
  try {
    const s = await store(ROWS, "readwrite");
    for (const p of puts) s.put(p, rowKey(p.t, p.r));
    for (const k of dels) s.delete(k);
  } catch { /* rien */ }
}
const table = (m: Map<string, Map<string, Row>>, t: string) => { if (!m.has(t)) m.set(t, new Map()); return m.get(t)!; };

/* ───── Filtres PostgREST (sous-ensemble utilisé par l'appli) ───── */
type Filter = { col: string; op: string; val: string; not: boolean };
const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);
function parse(url: URL) {
  const filters: Filter[] = [];
  for (const [k, v] of url.searchParams) {
    if (RESERVED.has(k) || k === "or" || k === "and") continue;
    let not = false, s = v;
    if (s.startsWith("not.")) { not = true; s = s.slice(4); }
    const i = s.indexOf(".");
    filters.push({ col: k, op: s.slice(0, i), val: s.slice(i + 1), not });
  }
  const order = (url.searchParams.get("order") ?? "").split(",").filter(Boolean).map((o) => {
    const [col, ...mods] = o.split(".");
    return { col, desc: mods.includes("desc"), nullsFirst: mods.includes("nullsfirst") };
  });
  const limit = url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : undefined;
  const offset = Number(url.searchParams.get("offset") ?? 0);
  return { filters, order, limit, offset, hasOr: url.searchParams.has("or") };
}
const unq = (s: string) => s.replace(/^"(.*)"$/, "$1");
function test(r: Row, f: Filter): boolean {
  const v = r[f.col];
  const sv = v === null || v === undefined ? null : typeof v === "object" ? JSON.stringify(v) : String(v);
  const num = (x: string) => (x !== "" && !isNaN(Number(x)) ? Number(x) : x);
  let ok: boolean;
  switch (f.op) {
    case "eq": ok = sv === unq(f.val); break;
    case "neq": ok = sv !== unq(f.val); break;
    case "is": ok = f.val === "null" ? sv === null : sv === f.val; break;
    case "in": ok = f.val.replace(/^\(|\)$/g, "").split(",").map(unq).includes(sv ?? "\u0000"); break;
    case "lt": ok = sv !== null && num(sv) < num(f.val); break;
    case "lte": ok = sv !== null && num(sv) <= num(f.val); break;
    case "gt": ok = sv !== null && num(sv) > num(f.val); break;
    case "gte": ok = sv !== null && num(sv) >= num(f.val); break;
    case "like": case "ilike": {
      const re = new RegExp("^" + f.val.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/[%*]/g, ".*") + "$", f.op === "ilike" ? "i" : "");
      ok = sv !== null && re.test(sv); break;
    }
    case "cs": { // contient (listes JSON)
      try { const want = JSON.parse(f.val) as unknown[]; ok = Array.isArray(v) && want.every((w) => (v as unknown[]).includes(w)); } catch { ok = true; }
      break;
    }
    default: ok = true; // filtre inconnu : on ne filtre pas
  }
  return f.not ? !ok : ok;
}
function query(rows: Row[], url: URL): Row[] {
  const q = parse(url);
  let out = rows.filter((r) => q.filters.every((f) => test(r, f)));
  if (q.order.length) out = [...out].sort((a, b) => {
    for (const o of q.order) {
      const x = a[o.col], y = b[o.col];
      if (x === y) continue;
      if (x === null || x === undefined) return o.nullsFirst ? -1 : 1;
      if (y === null || y === undefined) return o.nullsFirst ? 1 : -1;
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      if (c) return o.desc ? -c : c;
    }
    return 0;
  });
  return out.slice(q.offset, q.limit !== undefined ? q.offset + q.limit : undefined);
}

/* ───── Réponses ───── */
function respond(rows: Row[], init: Request | { headers: Headers }, method: string, status = 200): Response {
  const accept = init.headers.get("accept") ?? "";
  const headers = new Headers({ "content-type": "application/json", "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}` });
  if (method === "HEAD") return new Response(null, { status: 200, headers });
  if (accept.includes("vnd.pgrst.object")) {
    if (rows.length !== 1) return new Response(JSON.stringify({ code: "PGRST116", message: "0 ou plusieurs lignes", details: "hors connexion", hint: null }), { status: 406, headers });
    return new Response(JSON.stringify(rows[0]), { status, headers });
  }
  return new Response(JSON.stringify(rows), { status, headers });
}

/* ───── Mise à jour de la copie locale ───── */
async function absorb(t: string, url: URL, rows: Row[], full: boolean) {
  const m = await local(); const tb = table(m, t);
  const dels: string[] = [];
  // Requête complète (sans limite) : les lignes disparues côté serveur disparaissent aussi ici
  if (full) {
    const q = parse(url);
    if (!q.hasOr && q.limit === undefined && !q.offset) {
      const keep = new Set(rows.map((r) => rowKey(t, r)));
      for (const [k, r] of tb) if (q.filters.every((f) => test(r, f)) && !keep.has(k)) { tb.delete(k); dels.push(k); }
    }
  }
  const puts = rows.filter((r) => r && typeof r === "object").map((r) => { const k = rowKey(t, r); const merged = { ...(tb.get(k) ?? {}), ...r }; tb.set(k, merged); return { t, r: merged }; });
  await persist(puts, dels);
}
async function applyLocal(t: string, method: string, url: URL, body: unknown): Promise<Row[]> {
  const m = await local(); const tb = table(m, t);
  if (method === "POST") {
    const list = (Array.isArray(body) ? body : [body]) as Row[];
    const tpl = tb.values().next().value as Row | undefined;
    const now = new Date().toISOString();
    const out = list.map((r) => {
      const row: Row = { created_at: now, ...r };
      if (tpl) for (const [k, v] of Object.entries(tpl)) if (!(k in row)) row[k] = Array.isArray(v) ? [] : typeof v === "boolean" ? false : null;
      const k = rowKey(t, row); const merged = { ...(tb.get(k) ?? {}), ...row }; tb.set(k, merged); return merged;
    });
    await persist(out.map((r) => ({ t, r })), []);
    return out;
  }
  const hit = [...tb.entries()].filter(([, r]) => parse(url).filters.every((f) => test(r, f)));
  if (method === "PATCH") {
    const out = hit.map(([k, r]) => { const n = { ...r, ...(body as Row) }; tb.set(k, n); return n; });
    await persist(out.map((r) => ({ t, r })), []);
    return out;
  }
  if (method === "DELETE") {
    for (const [k] of hit) tb.delete(k);
    await persist([], hit.map(([k]) => k));
    return hit.map(([, r]) => r);
  }
  return [];
}

/* ───── File d'attente ───── */
type Op = { url: string; method: string; body: string | null; prefer: string | null; accept: string | null; at: number };
let listeners: (() => void)[] = [];
export const onOfflineChange = (f: () => void) => { listeners.push(f); return () => { listeners = listeners.filter((x) => x !== f); }; };
const notify = () => listeners.forEach((f) => f());
export async function pendingCount(): Promise<number> { try { return await req((await store(OUTBOX, "readonly")).count()); } catch { return 0; } }
async function enqueue(op: Op) { try { await req((await store(OUTBOX, "readwrite")).add(op)); } catch { /* rien */ } notify(); }

let authHeaders: () => Promise<Record<string, string>> = async () => ({});
export function setAuthHeaders(f: () => Promise<Record<string, string>>) { authHeaders = f; }

let flushing = false;
/** Envoie les modifications faites hors connexion, dans l'ordre. */
export async function flushOutbox(): Promise<number> {
  if (flushing || !navigator.onLine) return 0;
  flushing = true; let sent = 0;
  try {
    for (;;) {
      const s = await store(OUTBOX, "readonly");
      const keys = await req(s.getAllKeys());
      if (!keys.length) break;
      const op = await req(s.get(keys[0])) as Op;
      const h = new Headers({ "content-type": "application/json", ...(await authHeaders()) });
      if (op.prefer) h.set("prefer", op.prefer);
      if (op.accept) h.set("accept", op.accept);
      let res: Response;
      try { res = await realFetch(op.url, { method: op.method, headers: h, body: op.body }); } catch { break; } // toujours pas de réseau
      // 409 sur un ajout : il était déjà arrivé (même identifiant) → rien à refaire, pas de doublon
      if (!res.ok && res.status !== 409) {
        if (res.status === 401 || res.status >= 500) break; // on réessaiera
        const errs = (await metaGet<string[]>("sync-errors")) ?? [];
        await metaSet("sync-errors", [...errs.slice(-19), `${new Date().toLocaleString("fr-FR")} · ${op.method} ${new URL(op.url).pathname} · ${res.status}`]);
      }
      await req((await store(OUTBOX, "readwrite")).delete(keys[0]));
      sent++;
    }
  } finally { flushing = false; }
  if (sent) { await metaSet("last-sync", Date.now()); window.dispatchEvent(new Event("studio-resync")); }
  notify();
  return sent;
}

/* ───── fetch branché sur Supabase ───── */
const realFetch: typeof fetch = (...a) => fetch(...a);
export const offlineFetch: typeof fetch = async (input, init) => {
  const request = new Request(input as RequestInfo, init);
  const url = new URL(request.url);
  const m = url.pathname.match(/\/rest\/v1\/([^/?]+)$/);
  if (!m || m[1] === "rpc") return realFetch(input as RequestInfo, init);
  const t = m[1];
  const method = request.method.toUpperCase();
  let bodyText: string | null = null;
  if (method !== "GET" && method !== "HEAD") bodyText = init?.body != null ? String(init.body) : await request.clone().text();

  // Chaque nouvel élément reçoit son identifiant tout de suite : jamais de doublon à la synchronisation
  let body: unknown = bodyText ? JSON.parse(bodyText) : null;
  if (method === "POST" && body && !NO_ID.has(t) && !(request.headers.get("prefer") ?? "").includes("merge-duplicates")) {
    const add = (r: Row) => (r.id ? r : { ...r, id: crypto.randomUUID() });
    body = Array.isArray(body) ? body.map(add) : add(body as Row);
    bodyText = JSON.stringify(body);
  }

  if (navigator.onLine) {
    try {
      const res = await realFetch(request.url, { method, headers: request.headers, body: bodyText ?? undefined, signal: init?.signal });
      if (res.ok && method !== "HEAD") {
        const copy = res.clone();
        copy.json().then((data) => {
          const rows = (Array.isArray(data) ? data : data ? [data] : []) as Row[];
          if (method === "GET") absorb(t, url, rows, true);
          else if (method === "DELETE") applyLocal(t, "DELETE", url, null);
          else if (rows.length) absorb(t, url, rows, false);
          else applyLocal(t, method, url, body);
        }).catch(() => { if (method !== "GET") applyLocal(t, method, url, body); });
      }
      return res;
    } catch (e) {
      if ((e as Error)?.name === "AbortError") throw e;
      // réseau perdu en cours de route : on bascule hors connexion
    }
  }

  // ─ Hors connexion ─
  if (method === "GET" || method === "HEAD") {
    const rows = query([...table(await local(), t).values()], url);
    return respond(rows, request, method);
  }
  const rows = await applyLocal(t, method, url, body);
  await enqueue({ url: request.url, method, body: bodyText, prefer: request.headers.get("prefer"), accept: request.headers.get("accept"), at: Date.now() });
  const wantsRows = (request.headers.get("prefer") ?? "").includes("return=representation");
  return wantsRows ? respond(rows, request, method, method === "POST" ? 201 : 200) : new Response(null, { status: method === "POST" ? 201 : 204 });
};

/** Lignes locales d'une table (pour « Télécharger ce voyage »). */
export async function localRows(t: string): Promise<Row[]> { return [...table(await local(), t).values()]; }

if (typeof window !== "undefined") {
  window.addEventListener("online", () => { notify(); flushOutbox(); });
  window.addEventListener("offline", notify);
  setInterval(() => { if (navigator.onLine) flushOutbox(); }, 30_000);
}
