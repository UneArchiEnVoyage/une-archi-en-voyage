import { useEffect, useState } from "react";
import { Icon } from "./Icon";

/**
 * La vraie carte Google, pour explorer une zone : on zoome, on voit restaurants, musées, points de vue…
 * Un toucher sur un lieu affiche sa fiche Google et le lien pour l'ouvrir dans Maps.
 * (Carte intégrée sans clé, comme « Partager › Intégrer une carte » de Google Maps.)
 */
export function GoogleExplore({ onBack }: { onBack: () => void }) {
  const [center, setCenter] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (!navigator.geolocation) { setCenter("48.2,-2.9"); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => setCenter(`${p.coords.latitude},${p.coords.longitude}`),
      () => setCenter("48.2,-2.9"),
      { timeout: 6000 },
    );
  }, []);

  const src = search
    ? `https://www.google.com/maps?q=${encodeURIComponent(search)}&hl=fr&output=embed`
    : center ? `https://www.google.com/maps?ll=${center}&z=15&hl=fr&output=embed` : "";

  return (
    <div className="explore">
      <div className="floating-top">
        <div className="search-row">
          <button className="round-btn" onClick={onBack} aria-label="Revenir à ma carte"><Icon name="map" /></button>
          <form className="search" onSubmit={(e) => { e.preventDefault(); setSearch(query.trim()); }}>
            <Icon name="search" size={18} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Une ville, « restaurants à Lisbonne »…" aria-label="Rechercher sur Google Maps" />
          </form>
        </div>
      </div>
      {src ? <iframe title="Carte Google" src={src} loading="lazy" referrerPolicy="no-referrer-when-downgrade" /> : <p className="empty">Localisation…</p>}
    </div>
  );
}
