import { CATEGORIES, STATUSES, type Place, type Status } from "../model";
import { CategoryIcon, Icon } from "./Icon";

export interface FilterState {
  q: string;
  categories: string[];
  statuses: Status[];
  country: string;
}

export const emptyFilters: FilterState = { q: "", categories: [], statuses: [], country: "" };

export function applyFilters(places: Place[], f: FilterState): Place[] {
  const q = f.q.trim().toLowerCase();
  return places.filter((p) =>
    (!f.categories.length || f.categories.includes(p.category)) &&
    (!f.statuses.length || f.statuses.includes(p.status)) &&
    (!f.country || p.country === f.country) &&
    (!q || [p.name, p.city, p.region, p.country, p.destination, p.notes].some((v) => v?.toLowerCase().includes(q))),
  );
}

const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export function Filters({ places, value, onChange }: { places: Place[]; value: FilterState; onChange: (f: FilterState) => void }) {
  const countries = [...new Set(places.map((p) => p.country).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, "fr"));
  const used = new Set(places.map((p) => p.category));
  return (
    <div className="filters">
      <label className="search">
        <Icon name="search" size={18} />
        <input value={value.q} onChange={(e) => onChange({ ...value, q: e.target.value })} placeholder="Rechercher un lieu, une ville…" />
      </label>
      <div className="chips" role="group" aria-label="Catégories">
        {CATEGORIES.filter((c) => used.has(c.id)).map((c) => (
          <button key={c.id} className={`chip ${value.categories.includes(c.id) ? "on" : ""}`}
            onClick={() => onChange({ ...value, categories: toggle(value.categories, c.id) })}>
            <CategoryIcon id={c.id} size={15} color={value.categories.includes(c.id) ? "#fff" : undefined} /> {c.label}
          </button>
        ))}
      </div>
      <div className="chips" role="group" aria-label="Statut et pays">
        {STATUSES.map((s) => (
          <button key={s.id} className={`chip ${value.statuses.includes(s.id) ? "on" : ""}`}
            onClick={() => onChange({ ...value, statuses: toggle(value.statuses, s.id) })}>{s.label}</button>
        ))}
        {countries.length > 1 && (
          <select className="chip-select" value={value.country} onChange={(e) => onChange({ ...value, country: e.target.value })} aria-label="Pays">
            <option value="">Tous les pays</option>
            {countries.map((c) => <option key={c}>{c}</option>)}
          </select>
        )}
      </div>
    </div>
  );
}

/** Pastilles de catégories seules (pour la carte). */
export function CategoryChips({ places, value, onChange }: { places: Place[]; value: FilterState; onChange: (f: FilterState) => void }) {
  const used = new Set(places.map((p) => p.category));
  const cats = CATEGORIES.filter((c) => used.has(c.id));
  if (!cats.length) return null;
  return (
    <div className="chips" role="group" aria-label="Catégories">
      <button className={`chip ${value.categories.length === 0 ? "on" : ""}`} onClick={() => onChange({ ...value, categories: [] })}>Tout</button>
      {cats.map((c) => (
        <button key={c.id} className={`chip ${value.categories.includes(c.id) ? "on" : ""}`}
          onClick={() => onChange({ ...value, categories: toggle(value.categories, c.id) })}>{c.label}</button>
      ))}
    </div>
  );
}
