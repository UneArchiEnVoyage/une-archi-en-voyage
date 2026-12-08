import { useState } from "react";
import { supabase } from "../supabase";
import { Icon } from "../components/Icon";
import { DEPARTMENTS, DEST_KINDS, FORMATS, RUBRIQUES, type Destination, type Idea, type Post } from "./model";

export function Ideas({ ideas, destinations, onMakePost }: {
  ideas: Idea[]; destinations: Destination[]; onMakePost: (p: Partial<Post>) => void;
}) {
  const [text, setText] = useState("");
  const [dest, setDest] = useState("");
  const [rubrique, setRubrique] = useState("");
  const [format, setFormat] = useState("");
  const [filter, setFilter] = useState("tous");
  const [cat, setCat] = useState("tous");
  const [dep, setDep] = useState("tous");
  const [rub, setRub] = useState("toutes");
  const [sort, setSort] = useState<"recent" | "ancien" | "destination">("recent");
  const destName = (id: string | null) => destinations.find((d) => d.id === id)?.name;

  async function add() {
    if (!text.trim()) return;
    await supabase.from("ideas").insert({ text: text.trim(), destination_id: dest || null, rubrique: rubrique || null, format: format || null });
    setText("");
  }

  const destOf = (id: string | null) => destinations.find((d) => d.id === id);
  const catDests = destinations
    .filter((d) => (cat === "tous" || d.kind === cat) && (dep === "tous" || d.department === dep))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  const shown = ideas
    .filter((i) => {
      const d = destOf(i.destination_id);
      if (cat !== "tous" && d?.kind !== cat) return false;
      if (dep !== "tous" && d?.department !== dep) return false;
      if (filter !== "tous" && i.destination_id !== filter) return false;
      if (rub !== "toutes" && i.rubrique !== rub) return false;
      return true;
    })
    .sort((a, b) =>
      sort === "ancien" ? a.created_at.localeCompare(b.created_at)
      : sort === "destination" ? (destOf(a.destination_id)?.name ?? "~").localeCompare(destOf(b.destination_id)?.name ?? "~", "fr") || b.created_at.localeCompare(a.created_at)
      : b.created_at.localeCompare(a.created_at));

  return (
    <div className="studio-page">
      <header className="studio-head"><div><p className="eyebrow">En vrac</p><h1>Idées</h1></div></header>

      <div className="idea-form">
        <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Une idée de post, un angle, une adresse à montrer…" />
        <div className="idea-selects">
          <select value={dest} onChange={(e) => setDest(e.target.value)} aria-label="Destination">
            <option value="">Destination</option>
            {destinations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <select value={rubrique} onChange={(e) => setRubrique(e.target.value)} aria-label="Rubrique">
            <option value="">Rubrique</option>
            {RUBRIQUES.map((r) => <option key={r}>{r}</option>)}
          </select>
          <select value={format} onChange={(e) => setFormat(e.target.value)} aria-label="Format">
            <option value="">Format</option>
            {FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
        </div>
        <button className="btn primary" onClick={add} disabled={!text.trim()}><Icon name="plus" size={18} /> Noter l'idée</button>
      </div>

      <div className="chips studio-chips">
        {[{ id: "tous", label: "Toutes mes destinations" }, ...DEST_KINDS].map((k) => (
          <button key={k.id} className={`chip ${cat === k.id ? "on" : ""}`} onClick={() => { setCat(k.id); setDep("tous"); setFilter("tous"); }}>{k.label}</button>
        ))}
      </div>
      {cat === "bretagne" && (
        <div className="chips studio-chips sub-chips">
          {["tous", ...DEPARTMENTS].map((x) => (
            <button key={x} className={`chip ${dep === x ? "on" : ""}`} onClick={() => { setDep(x); setFilter("tous"); }}>{x === "tous" ? "Tous les départements" : x}</button>
          ))}
        </div>
      )}
      <div className="dest-filters">
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Destination">
          <option value="tous">Destination</option>
          {catDests.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select value={rub} onChange={(e) => setRub(e.target.value)} aria-label="Rubrique">
          <option value="toutes">Rubrique</option>
          {RUBRIQUES.map((r) => <option key={r}>{r}</option>)}
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Trier">
          <option value="recent">Tri : plus récentes</option>
          <option value="ancien">Tri : plus anciennes</option>
          <option value="destination">Tri : par destination</option>
        </select>
      </div>

      {shown.length === 0 ? <p className="empty">{ideas.length ? "Aucune idée ne correspond à ces filtres." : "Aucune idée pour l'instant."}</p> : (
        <ul className="idea-cards">
          {shown.map((i) => (
            <li key={i.id}>
              <p>{i.text}</p>
              <small>{[destName(i.destination_id), i.rubrique, FORMATS.find((f) => f.id === i.format)?.label].filter(Boolean).join(" · ")}</small>
              <div className="idea-actions">
                <button className="link-btn" onClick={() => onMakePost({
                  title: i.text.slice(0, 60), destination_id: i.destination_id, rubrique: i.rubrique,
                  format: (FORMATS.find((f) => f.id === i.format)?.id) ?? "carrousel",
                })}>En faire un post</button>
                <button className="link-btn" onClick={() => { supabase.from("ideas").delete().eq("id", i.id).then(() => {}); }} aria-label="Supprimer"><Icon name="trash" size={15} /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
