import { useEffect, useState } from "react";
import { supabase } from "../supabase";

/*
 * Photos de l'appli.
 * Depuis le 8 décembre 2026 (accord de Maëlig) : chaque photo est copiée en très bonne qualité (2048 px)
 * dans l'espace PRIVÉ « prive » de Supabase, lisible seulement avec sa connexion (liens signés temporaires),
 * pour s'afficher sur l'iPhone, l'iPad et le Mac. Référence en base : « cloud:<uid>/<id>.jpg ».
 * L'original reste aussi sur l'appareil où il a été ajouté (publication Instagram en qualité d'origine).
 * Anciennes références : « local:<id> » (cet appareil seulement, envoyées automatiquement) et liens https.
 */

const DB = "archi-photos";
const STORE = "photos";
const LOCAL = "local:";
const CLOUD = "cloud:";
const BUCKET = "prive";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const r = fn(db.transaction(STORE, mode).objectStore(STORE));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
const idbGet = (k: string) => tx<Blob | undefined>("readonly", (s) => s.get(k)).catch(() => undefined);
const idbPut = (k: string, v: unknown) => tx("readwrite", (s) => s.put(v, k)).catch(() => undefined);
const idbDel = (k: string) => tx("readwrite", (s) => s.delete(k)).catch(() => undefined);

export const isLocal = (ref: string | null | undefined) => !!ref && ref.startsWith(LOCAL);
export const isCloud = (ref: string | null | undefined) => !!ref && ref.startsWith(CLOUD);

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const keyOf = (ref: string) => (isLocal(ref) ? ref.slice(LOCAL.length) : ref);

/** Envoie une image (déjà réduite) dans l'espace privé. Renvoie « cloud:… » ou null si impossible. */
export let lastPhotoError: string | null = null;
async function upload(blob: Blob): Promise<string | null> {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) { lastPhotoError = "Pas connectée"; return null; }
  const path = `${u.user.id}/${newId()}.jpg`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: "image/jpeg" });
  if (error) { lastPhotoError = error.message; return null; }
  lastPhotoError = null;
  return CLOUD + path;
}

/** Compte les photos encore « local: » dans les données, et combien sont présentes sur cet appareil. */
export async function localPhotoStatus(): Promise<{ total: number; here: number }> {
  const refs: string[] = [];
  const { data: posts } = await supabase.from("posts").select("photos");
  for (const p of posts ?? []) for (const r of (p.photos ?? []) as string[]) if (isLocal(r)) refs.push(r);
  const { data: dests } = await supabase.from("destinations").select("cover_url").like("cover_url", "local:%");
  for (const d of dests ?? []) refs.push(d.cover_url);
  const { data: places } = await supabase.from("places").select("photo_url").like("photo_url", "local:%");
  for (const pl of places ?? []) refs.push(pl.photo_url);
  const keys = await tx<IDBValidKey[]>("readonly", (s) => s.getAllKeys()).catch(() => [] as IDBValidKey[]);
  let boards = 0;
  for (const k of keys) if (typeof k === "string" && k.startsWith("board:")) boards += ((await tx<string[] | undefined>("readonly", (s) => s.get(k)).catch(() => undefined)) ?? []).length;
  let here = boards;
  for (const r of refs) if (await idbGet(keyOf(r))) here++;
  return { total: refs.length + boards, here };
}

/**
 * Enregistre une photo : copie privée en ligne (2048 px) + original et aperçu sur cet appareil.
 * Sans réseau, elle reste sur l'appareil (« local: ») et part en ligne plus tard.
 */
export async function savePhoto(file: File): Promise<string> {
  const original = file.slice(0, file.size, file.type || "image/jpeg");
  const big = await shrink(file, 2048, 0.9).catch(() => null);
  const preview = await shrink(file, 1200, 0.82).catch(() => null);
  const cloud = big ? await upload(big).catch(() => null) : null;
  if (cloud && big) await makeThumb(cloud, big).catch(() => undefined);
  const ref = cloud ?? LOCAL + newId();
  await idbPut(keyOf(ref), original);
  if (preview) await idbPut(keyOf(ref) + ":p", preview);
  try { await navigator.storage?.persist?.(); } catch { /* facultatif */ }
  return ref;
}

export async function deletePhoto(ref: string) {
  await idbDel(keyOf(ref));
  await idbDel(keyOf(ref) + ":p");
  if (isCloud(ref)) await supabase.storage.from(BUCKET).remove([ref.slice(CLOUD.length), thumbPath(ref)]).catch(() => undefined);
}

/* ───── Miniatures pour le connecteur (≈ 400 px, à côté de la copie en ligne) ───── */
const thumbPath = (cloud: string) => cloud.slice(CLOUD.length).replace(/\.jpg$/, "_t.jpg");

async function makeThumb(cloud: string, src: Blob): Promise<void> {
  const small = await shrink(src, 400, 0.8).catch(() => null);
  if (!small) return;
  await supabase.storage.from(BUCKET).upload(thumbPath(cloud), small, { contentType: "image/jpeg", upsert: true });
}

/** Complète les miniatures manquantes des photos déjà en ligne (une seule fois par photo). */
async function syncThumbs(): Promise<number> {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return 0;
  const uid = u.user.id;
  const { data: files } = await supabase.storage.from(BUCKET).list(uid, { limit: 2000 });
  const names = new Set((files ?? []).map((f) => f.name));
  let n = 0;
  for (const f of files ?? []) {
    if (!f.name.endsWith(".jpg") || f.name.endsWith("_t.jpg") || names.has(f.name.replace(/\.jpg$/, "_t.jpg"))) continue;
    const { data: s } = await supabase.storage.from(BUCKET).createSignedUrl(`${uid}/${f.name}`, 300);
    const src = s?.signedUrl ? await fetch(s.signedUrl).then((r) => (r.ok ? r.blob() : null)).catch(() => null) : null;
    if (src) { await makeThumb(`${CLOUD}${uid}/${f.name}`, src).catch(() => undefined); n++; }
  }
  return n;
}

/* ───── Liens signés (valables 6 h), mis en cache ───── */
const signed = new Map<string, { url: string; until: number }>();
const pending = new Map<string, Promise<string | null>>();
async function signedUrl(ref: string): Promise<string | null> {
  const hit = signed.get(ref);
  if (hit && hit.until > Date.now()) return hit.url;
  const wait = pending.get(ref);
  if (wait) return wait;
  const p = supabase.storage.from(BUCKET).createSignedUrl(ref.slice(CLOUD.length), 6 * 3600).then(({ data }) => {
    pending.delete(ref);
    if (!data?.signedUrl) return null;
    signed.set(ref, { url: data.signedUrl, until: Date.now() + 5.5 * 3600_000 });
    return data.signedUrl;
  });
  pending.set(ref, p);
  return p;
}

/** Fichier d'origine d'une photo, pour la partager vers Instagram. */
export async function photoFile(ref: string, name: string): Promise<File | null> {
  let blob: Blob | undefined = await idbGet(keyOf(ref));
  if (!blob && isCloud(ref)) {
    const url = await signedUrl(ref);
    blob = url ? await fetch(url).then((r) => (r.ok ? r.blob() : undefined)).catch(() => undefined) : undefined;
  } else if (!blob && ref.startsWith("http")) {
    blob = await fetch(ref).then((r) => (r.ok ? r.blob() : undefined)).catch(() => undefined);
  }
  if (!blob) return null;
  const type = blob.type || "image/jpeg";
  const ext = type.includes("png") ? "png" : type.includes("heic") ? "heic" : "jpg";
  return new File([blob], `${name}.${ext}`, { type });
}

const cache = new Map<string, string>();

/** Adresse affichable d'une photo (copie de l'appareil si présente, sinon espace privé). */
export function usePhoto(ref: string | null | undefined): string | null {
  const [src, setSrc] = useState<string | null>(() => (ref && ref.startsWith("http") ? ref : cache.get(ref ?? "") ?? null));
  useEffect(() => {
    if (!ref) return setSrc(null);
    if (ref.startsWith("http")) {
      // Lien internet : si la copie a été faite au téléchargement, on l'affiche hors connexion
      let alive = true;
      idbGet(ref + ":p").then((b) => { if (!alive) return; setSrc(b ? URL.createObjectURL(b) : ref); }).catch(() => { if (alive) setSrc(ref); });
      return () => { alive = false; };
    }
    const hit = cache.get(ref);
    if (hit && (hit.startsWith("blob:") || navigator.onLine)) return setSrc(hit);
    let alive = true;
    (async () => {
      const k = keyOf(ref);
      const b = (await idbGet(k + ":p")) ?? (await idbGet(k));
      let url: string | null = b ? URL.createObjectURL(b) : null;
      if (!url && isCloud(ref)) url = await signedUrl(ref);
      if (url) cache.set(ref, url);
      if (alive) setSrc(url);
    })().catch(() => { if (alive) setSrc(null); });
    return () => { alive = false; };
  }, [ref]);
  return src;
}

/* ───── Miniatures légères (galeries de centaines de photos) ─────
 * Fabriquées une seule fois sur l'appareil (≈ 400 px), gardées dans le téléphone : affichage rapide et fluide.
 * Au plus 4 fabrications à la fois pour ne pas ralentir le défilement. */
const thumbs = new Map<string, string>();
const thumbWait = new Map<string, Promise<string | null>>();
let running = 0;
const queue: (() => void)[] = [];
const slot = () => new Promise<void>((res) => { if (running < 4) { running++; res(); } else queue.push(() => { running++; res(); }); });
const release = () => { running--; queue.shift()?.(); };
function thumbOf(ref: string): Promise<string | null> {
  const hit = thumbs.get(ref); if (hit) return Promise.resolve(hit);
  const w = thumbWait.get(ref); if (w) return w;
  const job = (async () => {
    const k = keyOf(ref) + ":t";
    const cached = await idbGet(k);
    if (cached) { const u = URL.createObjectURL(cached); thumbs.set(ref, u); return u; }
    await slot();
    try {
      let src: Blob | undefined = (await idbGet(keyOf(ref) + ":p")) ?? (await idbGet(keyOf(ref)));
      if (!src && isCloud(ref)) { const url = await signedUrl(ref); src = url ? await fetch(url).then((r) => (r.ok ? r.blob() : undefined)).catch(() => undefined) : undefined; }
      if (!src) return null;
      const small = await shrink(src, 400, 0.8).catch(() => null);
      const out = small ?? src;
      if (small) await idbPut(k, small);
      const u = URL.createObjectURL(out); thumbs.set(ref, u); return u;
    } finally { release(); thumbWait.delete(ref); }
  })().catch(() => null);
  thumbWait.set(ref, job);
  return job;
}
export function usePhotoThumb(ref: string | null | undefined, visible: boolean): string | null {
  const [src, setSrc] = useState<string | null>(() => (ref && ref.startsWith("http") ? ref : thumbs.get(ref ?? "") ?? null));
  useEffect(() => {
    if (!ref) return setSrc(null);
    if (ref.startsWith("http")) {
      let alive = true;
      idbGet(ref + ":p").then((b) => { if (!alive) return; setSrc(b ? URL.createObjectURL(b) : ref); }).catch(() => { if (alive) setSrc(ref); });
      return () => { alive = false; };
    }
    const hit = thumbs.get(ref); if (hit) return setSrc(hit);
    if (!visible) return;
    let alive = true;
    thumbOf(ref).then((u) => { if (alive) setSrc(u); });
    return () => { alive = false; };
  }, [ref, visible]);
  return src;
}

/** Photo en pleine qualité (plein écran, zoom) : l'original de l'appareil, sinon la version en ligne. */
export function usePhotoFull(ref: string | null | undefined, enabled = true): string | null {
  const preview = usePhoto(ref);
  const [full, setFull] = useState<string | null>(null);
  useEffect(() => {
    setFull(null);
    if (!ref || !enabled || ref.startsWith("http")) return;
    let alive = true, made: string | null = null;
    (async () => {
      const b = await idbGet(keyOf(ref));
      if (b) { made = URL.createObjectURL(b); if (alive) setFull(made); else URL.revokeObjectURL(made); return; }
      if (isCloud(ref)) { const u = await signedUrl(ref); if (alive) setFull(u); }
    })().catch(() => undefined);
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [ref, enabled]);
  return full ?? preview;
}

/* ───── Envoi automatique des anciennes photos « local: » présentes sur cet appareil ───── */
let syncing = false;
export async function syncLocalPhotos(): Promise<number> {
  if (syncing) return 0;
  syncing = true;
  let moved = 0;
  void syncThumbs().catch(() => undefined);
  try {
    const map = new Map<string, string>();
    const toCloud = async (ref: string): Promise<string | null> => {
      const done = map.get(ref);
      if (done) return done;
      const blob = await idbGet(keyOf(ref));
      if (!blob) return null; // pas sur cet appareil
      const big = await shrink(blob, 2048, 0.9).catch(() => blob);
      const cloud = await upload(big);
      if (!cloud) return null;
      await makeThumb(cloud, big).catch(() => undefined);
      await idbPut(cloud, blob);
      const prev = await idbGet(keyOf(ref) + ":p");
      if (prev) await idbPut(cloud + ":p", prev);
      map.set(ref, cloud);
      moved++;
      return cloud;
    };

    const { data: posts } = await supabase.from("posts").select("id,photos");
    for (const p of posts ?? []) {
      const photos: string[] = p.photos ?? [];
      if (!photos.some(isLocal)) continue;
      const next: string[] = [];
      for (const r of photos) next.push(isLocal(r) ? (await toCloud(r)) ?? r : r);
      if (next.some((r, i) => r !== photos[i])) await supabase.from("posts").update({ photos: next }).eq("id", p.id);
    }
    const { data: dests } = await supabase.from("destinations").select("id,cover_url");
    for (const d of dests ?? []) {
      if (!isLocal(d.cover_url)) continue;
      const c = await toCloud(d.cover_url);
      if (c) await supabase.from("destinations").update({ cover_url: c }).eq("id", d.id);
    }
    const { data: places } = await supabase.from("places").select("id,photo_url").like("photo_url", "local:%");
    for (const pl of places ?? []) {
      const c = await toCloud(pl.photo_url);
      if (c) await supabase.from("places").update({ photo_url: c }).eq("id", pl.id);
    }
    // Anciens mood boards gardés sur l'appareil → table mood_photos
    const keys = await tx<IDBValidKey[]>("readonly", (s) => s.getAllKeys()).catch(() => [] as IDBValidKey[]);
    for (const k of keys) {
      if (typeof k !== "string" || !k.startsWith("board:")) continue;
      const destId = k.slice(6);
      const refs = (await tx<string[] | undefined>("readonly", (s) => s.get(k)).catch(() => undefined)) ?? [];
      const rows: { destination_id: string; ref: string }[] = [];
      for (const r of [...refs].reverse()) {
        const c = isLocal(r) ? await toCloud(r) : r;
        if (c) rows.push({ destination_id: destId, ref: c });
      }
      if (rows.length) {
        const { error } = await supabase.from("mood_photos").insert(rows);
        if (!error) await idbDel(k);
      } else await idbDel(k);
    }
  } finally {
    syncing = false;
  }
  return moved;
}

async function shrink(file: Blob, max: number, quality: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("jpeg"))), "image/jpeg", quality));
}

/* ───── Documents privés (billets, PDF, QR codes) ─────
 * Rangés dans le même espace PRIVÉ que les photos, sous <uid>/docs/ : lisibles seulement avec la connexion
 * de Maëlig, par des liens signés de quelques minutes. Jamais transmis à ChatGPT (seul le nom l'est).
 * Une copie est gardée sur l'appareil pour l'ouvrir hors connexion. */
export type Doc = { ref: string; name: string; type: string; size?: number };

export async function saveDocument(file: File): Promise<Doc> {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) throw new Error("Pas connectée");
  const safe = file.name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.-]+/g, "-").slice(-80) || "document";
  const path = `${u.user.id}/docs/${newId()}-${safe}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || "application/octet-stream" });
  if (error) throw new Error(error.message);
  const ref = CLOUD + path;
  await idbPut("doc:" + ref, file.slice(0, file.size, file.type));
  return { ref, name: file.name, type: file.type || "application/octet-stream", size: file.size };
}

/** Contenu d'un document : copie de l'appareil d'abord (hors connexion), sinon espace privé. */
export async function documentBlob(ref: string): Promise<Blob | null> {
  const local = await idbGet("doc:" + ref);
  if (local) return local;
  if (ref.startsWith("http")) return await fetch(ref).then((r) => (r.ok ? r.blob() : null)).catch(() => null);
  if (!isCloud(ref)) return null;
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(ref.slice(CLOUD.length), 300);
  if (!data?.signedUrl) return null;
  const blob = await fetch(data.signedUrl).then((r) => (r.ok ? r.blob() : null)).catch(() => null);
  if (blob) await idbPut("doc:" + ref, blob);
  return blob;
}

export async function openDocument(d: Doc) {
  const w = window.open("", "_blank");
  const blob = await documentBlob(d.ref);
  if (!blob) { w?.close(); alert("Document indisponible pour le moment (pas de connexion ?)."); return; }
  const url = URL.createObjectURL(new Blob([blob], { type: d.type || blob.type }));
  if (w) w.location.href = url; else window.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function deleteDocument(ref: string) {
  await idbDel("doc:" + ref);
  if (isCloud(ref)) await supabase.storage.from(BUCKET).remove([ref.slice(CLOUD.length)]).catch(() => undefined);
}

/** Garde une copie locale d'un document (téléchargement hors connexion). */
export async function cacheDocument(ref: string): Promise<number> {
  const b = await documentBlob(ref);
  return b?.size ?? 0;
}
export async function uncacheDocument(ref: string) { await idbDel("doc:" + ref); }

/* ───── Copie des photos d'un voyage sur l'appareil (hors connexion) ───── */
/** Garde une copie (aperçu 2048 px) d'une photo sur l'appareil. Renvoie sa taille et si elle vient d'être ajoutée. */
export async function cachePhoto(ref: string): Promise<{ size: number; added: boolean }> {
  if (!ref) return { size: 0, added: false };
  if (ref.startsWith("http")) {
    // Lien internet (ex. photo d'étape ajoutée par ChatGPT) : copie faite par la fonction « copier-photo »
    const have = await idbGet(ref + ":p");
    if (have) return { size: have.size, added: false };
    const { data, error } = await supabase.functions.invoke<Blob>("copier-photo", { body: { url: ref } });
    if (error || !(data instanceof Blob) || !data.type.startsWith("image/")) return { size: 0, added: false };
    await idbPut(ref + ":p", data);
    return { size: data.size, added: true };
  }
  const k = keyOf(ref);
  const have = (await idbGet(k + ":p")) ?? (await idbGet(k));
  if (have) return { size: have.size, added: false };
  if (!isCloud(ref)) return { size: 0, added: false };
  const url = await signedUrl(ref);
  const blob = url ? await fetch(url).then((r) => (r.ok ? r.blob() : null)).catch(() => null) : null;
  if (!blob) return { size: 0, added: false };
  await idbPut(k + ":p", blob);
  return { size: blob.size, added: true };
}
/** Retire une copie ajoutée par « Télécharger ce voyage » (jamais un original). */
export async function uncachePhoto(ref: string) { await idbDel(keyOf(ref) + ":p"); cache.delete(ref); }
