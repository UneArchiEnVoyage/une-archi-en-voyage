import { useEffect, useState } from "react";

/*
 * Photos gardées UNIQUEMENT sur cet appareil (stockage du navigateur, IndexedDB).
 * Rien n'est envoyé en ligne. Dans la base, un post ne garde qu'une référence « local:<id> ».
 * Sur un autre appareil, la photo n'est pas disponible : on affiche un emplacement neutre.
 */

const DB = "archi-photos";
const STORE = "photos";
const PREFIX = "local:";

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

export const isLocal = (ref: string | null | undefined) => !!ref && ref.startsWith(PREFIX);

/**
 * Garde la photo sur cet appareil : l'original tel quel (pour publier en qualité d'origine)
 * et un aperçu réduit (pour l'affichage rapide). Renvoie sa référence.
 */
export async function savePhoto(file: File): Promise<string> {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  await tx("readwrite", (s) => s.put(file.slice(0, file.size, file.type || "image/jpeg"), id));
  const preview = await shrink(file).catch(() => null);
  if (preview) await tx("readwrite", (s) => s.put(preview, id + ":p"));
  try { await navigator.storage?.persist?.(); } catch { /* facultatif */ }
  return PREFIX + id;
}

export async function deletePhoto(ref: string) {
  if (!isLocal(ref)) return;
  const id = ref.slice(PREFIX.length);
  await tx("readwrite", (s) => s.delete(id)).catch(() => undefined);
  await tx("readwrite", (s) => s.delete(id + ":p")).catch(() => undefined);
}

/** Fichier d'origine d'une photo, pour la partager vers Instagram. null si elle n'est pas sur cet appareil. */
export async function photoFile(ref: string, name: string): Promise<File | null> {
  let blob: Blob | undefined;
  if (isLocal(ref)) {
    blob = await tx<Blob | undefined>("readonly", (s) => s.get(ref.slice(PREFIX.length))).catch(() => undefined);
  } else {
    blob = await fetch(ref).then((r) => (r.ok ? r.blob() : undefined)).catch(() => undefined);
  }
  if (!blob) return null;
  const type = blob.type || "image/jpeg";
  const ext = type.includes("png") ? "png" : type.includes("heic") ? "heic" : "jpg";
  return new File([blob], `${name}.${ext}`, { type });
}

const cache = new Map<string, string | null>();

/** Adresse affichable : photo locale si présente sur cet appareil, lien en ligne pour les anciennes, sinon null. */
export function usePhoto(ref: string | null | undefined): string | null {
  const [src, setSrc] = useState<string | null>(() => (ref && !isLocal(ref) ? ref : cache.get(ref ?? "") ?? null));
  useEffect(() => {
    if (!ref) return setSrc(null);
    if (!isLocal(ref)) return setSrc(ref);
    if (cache.has(ref)) return setSrc(cache.get(ref)!);
    let alive = true;
    const id = ref.slice(PREFIX.length);
    tx<Blob | undefined>("readonly", (s) => s.get(id + ":p"))
      .then((p) => p ?? tx<Blob | undefined>("readonly", (s) => s.get(id)))
      .then((b) => { const url = b ? URL.createObjectURL(b) : null; cache.set(ref, url); if (alive) setSrc(url); })
      .catch(() => alive && setSrc(null));
    return () => { alive = false; };
  }, [ref]);
  return src;
}

async function shrink(file: File, max = 1600): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("jpeg"))), "image/jpeg", 0.84));
}

/* ───── Mood board d'une destination : liste de photos gardée sur cet appareil ───── */
export async function getBoard(destId: string): Promise<string[]> {
  return (await tx<string[] | undefined>("readonly", (s) => s.get(`board:${destId}`)).catch(() => undefined)) ?? [];
}
export async function setBoard(destId: string, refs: string[]) {
  await tx("readwrite", (s) => s.put(refs, `board:${destId}`));
}
