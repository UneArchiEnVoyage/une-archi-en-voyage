import { Photo } from "../studio/Photo";
import { categoryOf, STATUSES, type Place } from "../model";
import { CategoryIcon } from "./Icon";

/** Liste groupée par continent puis pays, façon carnet. */
export function PlaceList({ places, onSelect }: { places: Place[]; onSelect: (p: Place) => void }) {
  const groups = new Map<string, Map<string, Place[]>>();
  for (const p of places) {
    const cont = p.continent ?? "Ailleurs";
    const country = p.country ?? "Pays inconnu";
    if (!groups.has(cont)) groups.set(cont, new Map());
    const g = groups.get(cont)!;
    if (!g.has(country)) g.set(country, []);
    g.get(country)!.push(p);
  }
  const sortFr = (a: string, b: string) => a.localeCompare(b, "fr");

  if (!places.length) return <p className="empty">Aucun lieu ne correspond. Modifiez les filtres ou partagez votre premier lien.</p>;

  return (
    <div className="list">
      {[...groups.keys()].sort(sortFr).map((cont) => (
        <section key={cont}>
          <h2 className="continent">{cont}</h2>
          {[...groups.get(cont)!.entries()].sort(([a], [b]) => sortFr(a, b)).map(([country, items]) => (
            <div key={country} className="country">
              <h3>{country} <span className="count">{items.length}</span></h3>
              <ul className="grid">
                {items.map((p) => (
                  <li key={p.id}>
                    <button className="tile" onClick={() => onSelect(p)}>
                      <span className={`tile-photo ${p.photo_url ? "" : "no-photo"}`}>
                        {p.photo_url ? <Photo src={p.photo_url} /> : <CategoryIcon id={p.category} size={30} />}
                        <span className="tile-text">
                          <span className="tile-meta">
                            {categoryOf(p.category).label.replace(/s$/, "")} · {STATUSES.find((s) => s.id === p.status)?.label}
                          </span>
                          <span className="tile-name">{p.name}</span>
                          <span className="tile-city">{p.destination ?? p.city}</span>
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

/** Bandeau horizontal de grandes cartes photo (panneau de la carte). */
export function PlaceStrip({ places, onSelect }: { places: Place[]; onSelect: (p: Place) => void }) {
  if (!places.length) return <p className="empty">Partagez une vidéo ou appuyez sur + pour ajouter votre premier lieu.</p>;
  return (
    <ul className="grid">
      {places.slice(0, 30).map((p) => (
        <li key={p.id}>
          <button className="tile" onClick={() => onSelect(p)}>
            <span className={`tile-photo ${p.photo_url ? "" : "no-photo"}`}>
              {p.photo_url ? <Photo src={p.photo_url} /> : <CategoryIcon id={p.category} size={30} />}
              <span className="tile-text">
                <span className="tile-meta">{categoryOf(p.category).label.replace(/s$/, "")}</span>
                <span className="tile-name">{p.name}</span>
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
