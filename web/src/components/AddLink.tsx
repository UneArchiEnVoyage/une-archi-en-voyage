import { useEffect, useState } from "react";
import { anonKey, shareEndpoint, supabase } from "../supabase";
import { Icon } from "./Icon";

/** Envoie un lien à analyser (collé à la main, ou reçu par le menu Partager d'Android). */
export async function sendLink(text: string): Promise<{ ok: boolean; message: string }> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, message: "Connectez-vous d'abord." };
  try {
    const r = await fetch(shareEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        apikey: anonKey,
      },
      body: JSON.stringify({ url: text }),
    });
    const body = await r.json().catch(() => ({}));
    return { ok: r.ok, message: body.message ?? body.error ?? (r.ok ? "Envoyé" : "Échec de l'envoi") };
  } catch {
    return { ok: false, message: "Pas de connexion Internet." };
  }
}

interface Found { name: string; address: string; lat: number; lng: number; city?: string; region?: string; country?: string; country_code?: string; osm_id?: string; kind?: string }

/** Recherche d'un lieu par son nom (OpenStreetMap), directement depuis l'appareil. */
async function searchPlaces(q: string): Promise<Found[]> {
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&accept-language=fr&q=${encodeURIComponent(q)}`);
  if (!r.ok) return [];
  const rows = await r.json();
  return rows.map((x: any) => {
    const a = x.address ?? {};
    const city = a.city ?? a.town ?? a.village ?? a.municipality;
    return {
      name: x.name || q, lat: Number(x.lat), lng: Number(x.lon), city, region: a.state, country: a.country,
      country_code: (a.country_code ?? "").toUpperCase(), osm_id: x.osm_type ? `${x.osm_type[0].toUpperCase()}${x.osm_id}` : undefined,
      address: [a.road ? [a.house_number, a.road].filter(Boolean).join(" ") : null, a.postcode, city, a.country].filter(Boolean).join(", "),
      kind: x.type,
    };
  });
}

const KIND_TO_CATEGORY: Record<string, string> = {
  hotel: "hotel", guest_house: "hotel", hostel: "hotel", cafe: "cafe", restaurant: "restaurant", bar: "bar", pub: "bar",
  museum: "musee", gallery: "musee", viewpoint: "point_de_vue", beach: "plage", park: "nature", garden: "nature",
  attraction: "activite", castle: "architecture", church: "architecture", cathedral: "architecture", monument: "architecture",
};

export function AddLink({ onClose, initial }: { onClose: () => void; initial?: string }) {
  const [text, setText] = useState(initial ?? "");
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[] | null>(null);
  const [added, setAdded] = useState<string | null>(null);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setFound(null);
    setFound(await searchPlaces(query.trim()).catch(() => []));
  }

  async function add(f: Found) {
    const { error } = await supabase.from("places").insert({
      name: f.name, category: KIND_TO_CATEGORY[f.kind ?? ""] ?? "autre", status: "a_decouvrir",
      lat: f.lat, lng: f.lng, address: f.address, city: f.city, region: f.region, country: f.country,
      country_code: f.country_code, destination: f.city, osm_id: f.osm_id, source_platform: "manuel",
    });
    setAdded(error ? "L'ajout a échoué, réessayez." : `« ${f.name} » est ajouté à votre carte.`);
    if (!error) { setFound(null); setQuery(""); }
  }
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [sending, setSending] = useState(false);

  async function submit(value = text) {
    if (!value.trim()) return;
    setSending(true);
    setResult(await sendLink(value));
    setSending(false);
  }

  useEffect(() => {
    if (initial) submit(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn sheet-close" onClick={onClose} aria-label="Fermer"><Icon name="close" /></button>
        <h2>Ajouter un lieu</h2>
        <form onSubmit={search} style={{ display: "grid", gap: 8 }}>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nom du lieu, ex. Villa Noailles Hyères"
            aria-label="Nom du lieu" style={{ padding: "12px 14px", border: "1px solid var(--line)", borderRadius: 12, background: "var(--card)" }} />
          <button className="btn" type="submit">Chercher</button>
        </form>
        {found && (found.length ? (
          <ul className="result-list">
            {found.map((f, i) => (
              <li key={i}><button onClick={() => add(f)}>{f.name}<small>{f.address}</small></button></li>
            ))}
          </ul>
        ) : <p className="muted">Aucun résultat. Essayez avec la ville, ou collez le lien Google Maps ci-dessous.</p>)}
        {added && <p className="success">{added}</p>}
        <p className="or">ou</p>
        <p className="muted">Collez un lien Google Maps (ou TikTok, Instagram).</p>
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Collez le lien ici" autoFocus />
        <button className="btn primary" disabled={sending || !text.trim()} onClick={() => submit()}>
          {sending ? "Envoi…" : "Analyser"}
        </button>
        {result && <p className={result.ok ? "success" : "error"}>{result.message}</p>}
      </div>
    </div>
  );
}
