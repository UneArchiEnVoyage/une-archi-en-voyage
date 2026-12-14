import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { Icon } from "../components/Icon";
import type { Destination } from "./model";

export type PlaceLite = { id: string; name: string; address: string | null; lat: number | null; lng: number | null; destination_id: string | null; city: string | null };
let cache: PlaceLite[] | null = null;
async function loadPlaces(): Promise<PlaceLite[]> {
  if (cache) return cache;
  const { data } = await supabase.from("places").select("id,name,address,lat,lng,destination_id,city").order("created_at", { ascending: false }).limit(2000);
  cache = (data as PlaceLite[]) ?? [];
  setTimeout(() => { cache = null; }, 60_000);
  return cache;
}
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/**
 * Lien vers un lieu partagé (rubrique lieux / carte). Un même lieu peut être relié à une étape, une inspiration
 * du mood board et une réservation : son adresse et sa position restent alors les mêmes partout.
 */
export function PlaceLink({ d, placeId, name, address, lat, lng, category, onChange }: {
  d: Destination; placeId: string | null | undefined; name: string | null | undefined; address?: string | null; lat?: number | null; lng?: number | null; category?: string;
  onChange: (p: PlaceLite | null) => void;
}) {
  const [places, setPlaces] = useState<PlaceLite[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { loadPlaces().then(setPlaces); }, []);
  const linked = places.find((p) => p.id === placeId);
  const sugg = useMemo(() => {
    const q = norm(name ?? "");
    if (q.length < 3 || linked) return [];
    return places.filter((p) => { const n = norm(p.name); return n.includes(q) || (q.includes(n) && n.length > 3); })
      .sort((a, b) => Number(b.destination_id === d.id) - Number(a.destination_id === d.id)).slice(0, 3);
  }, [places, name, linked, d.id]);

  async function create() {
    if (!name?.trim()) return;
    setBusy(true);
    const { data, error } = await supabase.from("places").insert({
      name: name.trim(), address: address ?? null, lat: lat ?? null, lng: lng ?? null, destination_id: d.id, city: d.name, country: d.country ?? null,
      destination: d.name, category: category ?? "autre", status: "a_visiter", source_platform: "manuel",
    }).select("id,name,address,lat,lng,destination_id,city").single();
    setBusy(false);
    if (error || !data) { alert("Le lieu n'a pas pu être créé."); return; }
    cache = null; setPlaces((x) => [data as PlaceLite, ...x]); onChange(data as PlaceLite);
  }

  if (placeId && linked) return (
    <div className="place-link on">
      <Icon name="pin" size={14} /><span>Lieu partagé : <b>{linked.name}</b></span>
      <button className="link-btn" onClick={() => onChange(null)}>Délier</button>
    </div>
  );
  return (
    <div className="place-link">
      {sugg.map((p) => (
        <button key={p.id} className="place-sugg" onClick={() => onChange(p)}><Icon name="pin" size={13} /> Relier à « {p.name} »{p.city ? <small> · {p.city}</small> : null}</button>
      ))}
      {name?.trim() && <button className="link-btn place-new" onClick={create} disabled={busy}>{busy ? "…" : "+ Enregistrer ce lieu sur la carte"}</button>}
    </div>
  );
}

/** « Ce lieu est aussi dans… » : les autres rubriques reliées au même lieu. */
export function PlaceUses({ placeId, self }: { placeId: string | null | undefined; self: string }) {
  const [txt, setTxt] = useState<string | null>(null);
  useEffect(() => {
    if (!placeId) return;
    (async () => {
      const [s, m, r] = await Promise.all([
        supabase.from("itinerary_stops").select("id,title,day,plan").eq("place_id", placeId),
        supabase.from("mood_photos").select("id").eq("place_id", placeId),
        supabase.from("reservations").select("id,name").eq("place_id", placeId),
      ]);
      const parts: string[] = [];
      const st = (s.data ?? []).filter((x) => x.id !== self);
      if (st.length) parts.push(`programme (jour ${[...new Set(st.map((x) => x.day))].join(", ")})`);
      const mo = (m.data ?? []).filter((x) => x.id !== self);
      if (mo.length) parts.push(`mood board (${mo.length})`);
      const re = (r.data ?? []).filter((x) => x.id !== self);
      if (re.length) parts.push(`réservations (${re.map((x) => x.name).join(", ")})`);
      setTxt(parts.length ? `Ce lieu est aussi dans : ${parts.join(" · ")}` : null);
    })();
  }, [placeId, self]);
  return txt ? <p className="place-uses"><Icon name="pin" size={12} /> {txt}</p> : null;
}
