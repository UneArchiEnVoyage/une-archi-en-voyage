import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabase";
import { metaGet, metaSet, onOfflineChange, pendingCount, flushOutbox } from "../offline";
import { cacheDocument, cachePhoto, uncacheDocument, uncachePhoto } from "./localPhotos";
import { Icon } from "../components/Icon";
import type { Destination } from "./model";

export type TripCache = { at: number; bytes: number; photos: string[]; docs: string[]; added: string[] };
const KEY = (id: string) => `trip:${id}`;

/** Liste des voyages téléchargés sur cet appareil (pour les repérer dans la liste). */
export function useOfflineTrips(): Set<string> {
  const [ids, setIds] = useState<Set<string>>(new Set());
  const load = useCallback(async () => setIds(new Set((await metaGet<string[]>("trips")) ?? [])), []);
  useEffect(() => { load(); window.addEventListener("offline-trips", load); return () => window.removeEventListener("offline-trips", load); }, [load]);
  return ids;
}

const mo = (b: number) => (b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} Ko` : `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0).replace(".", ",")} Mo`);

/** « Télécharger ce voyage » : tout ce qu'il faut sur place, même sans réseau. */
export function OfflineTrip({ d }: { d: Destination }) {
  const [info, setInfo] = useState<TripCache | null>(null);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [pending, setPending] = useState(0);

  const refresh = useCallback(async () => { setInfo((await metaGet<TripCache>(KEY(d.id))) ?? null); setPending(await pendingCount()); setOnline(navigator.onLine); }, [d.id]);
  useEffect(() => { refresh(); return onOfflineChange(refresh); }, [refresh]);

  async function download() {
    if (!navigator.onLine) return;
    setBusy({ done: 0, total: 1 });
    // 1. Les données (copiées automatiquement sur l'appareil au passage)
    const eqd = (t: string) => supabase.from(t).select("*").eq("destination_id", d.id);
    const [posts, stops, moods, vrac, resas] = await Promise.all([
      eqd("posts"), eqd("itinerary_stops"), eqd("mood_photos"), eqd("vrac_photos"), eqd("reservations"),
    ]);
    await Promise.all([
      supabase.from("destinations").select("*"), eqd("blocs"), eqd("budget_lines"), eqd("ideas"), eqd("collabs"),
      supabase.from("mood_categories").select("*"), supabase.from("budget_categories").select("*"), supabase.from("places").select("*"),
    ]);
    // 2. Les photos et les documents
    const photos = new Set<string>();
    const add = (r: unknown) => { if (typeof r === "string" && r) photos.add(r); };
    add(d.cover_url);
    for (const p of posts.data ?? []) (p.photos ?? []).forEach(add);
    for (const s of stops.data ?? []) { add(s.photo); (s.photos ?? []).forEach(add); }
    for (const m of moods.data ?? []) { add(m.ref); (m.photos ?? []).forEach(add); }
    for (const v of vrac.data ?? []) add(v.ref);
    const docs = (resas.data ?? []).flatMap((r) => (r.documents ?? []).map((x: { ref: string }) => x.ref)).filter(Boolean) as string[];
    const total = photos.size + docs.length;
    let done = 0, bytes = 0;
    const prev = info?.added ?? [];
    const added: string[] = [...prev];
    setBusy({ done, total });
    const list = [...photos];
    // quatre à la fois, pour aller vite sans saturer le téléphone
    for (let i = 0; i < list.length; i += 4) {
      const res = await Promise.all(list.slice(i, i + 4).map((r) => cachePhoto(r).then((x) => ({ r, ...x })).catch(() => ({ r, size: 0, added: false }))));
      for (const x of res) { bytes += x.size; if (x.added) added.push(x.r); }
      done += res.length; setBusy({ done, total });
    }
    for (const r of docs) { bytes += await cacheDocument(r).catch(() => 0); done++; setBusy({ done, total }); }
    const meta: TripCache = { at: Date.now(), bytes, photos: list, docs, added: [...new Set(added)] };
    await metaSet(KEY(d.id), meta);
    const trips = new Set((await metaGet<string[]>("trips")) ?? []); trips.add(d.id);
    await metaSet("trips", [...trips]);
    try { await navigator.storage?.persist?.(); } catch { /* facultatif */ }
    window.dispatchEvent(new Event("offline-trips"));
    setBusy(null); refresh();
  }

  async function remove() {
    if (!info || !confirm("Retirer ce voyage de cet appareil ? Ses données restent dans l'appli, seules les copies hors connexion sont effacées.")) return;
    for (const r of info.added) await uncachePhoto(r);
    for (const r of info.docs) await uncacheDocument(r);
    await metaSet(KEY(d.id), undefined);
    const trips = new Set((await metaGet<string[]>("trips")) ?? []); trips.delete(d.id);
    await metaSet("trips", [...trips]);
    window.dispatchEvent(new Event("offline-trips"));
    refresh();
  }

  return (
    <div className="offline-mini">
      <button
        type="button"
        className={`offline-arrow ${info ? "on" : ""}`}
        onClick={download}
        disabled={!online || !!busy}
        aria-label={info ? "Mettre à jour le voyage hors connexion" : "Télécharger ce voyage"}
        title={busy ? `Téléchargement ${busy.done}/${busy.total}` : info ? "Disponible hors connexion : toucher pour mettre à jour" : "Télécharger ce voyage"}>
        {busy ? <span className="offline-busy">{busy.done}/{busy.total}</span> : (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v12M6 11l6 6 6-6" /></svg>
        )}
      </button>
      {!online && pending > 0 && <button className="link-btn" onClick={() => flushOutbox()}>Réessayer</button>}
    </div>
  );
}
