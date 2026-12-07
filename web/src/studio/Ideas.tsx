import { useState } from "react";
import { supabase } from "../supabase";
import { Icon } from "../components/Icon";
import { FORMATS, RUBRIQUES, type Destination, type Idea, type Post } from "./model";

export function Ideas({ ideas, destinations, onMakePost }: {
  ideas: Idea[]; destinations: Destination[]; onMakePost: (p: Partial<Post>) => void;
}) {
  const [text, setText] = useState("");
  const [dest, setDest] = useState("");
  const [rubrique, setRubrique] = useState("");
  const [format, setFormat] = useState("");
  const [filter, setFilter] = useState("tous");
  const destName = (id: string | null) => destinations.find((d) => d.id === id)?.name;

  async function add() {
    if (!text.trim()) return;
    await supabase.from("ideas").insert({ text: text.trim(), destination_id: dest || null, rubrique: rubrique || null, format: format || null });
    setText("");
  }

  const shown = filter === "tous" ? ideas : ideas.filter((i) => i.destination_id === filter);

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

      {destinations.length > 0 && (
        <div className="chips studio-chips">
          <button className={`chip ${filter === "tous" ? "on" : ""}`} onClick={() => setFilter("tous")}>Toutes</button>
          {destinations.map((d) => <button key={d.id} className={`chip ${filter === d.id ? "on" : ""}`} onClick={() => setFilter(d.id)}>{d.name}</button>)}
        </div>
      )}

      {shown.length === 0 ? <p className="empty">Aucune idée pour l'instant.</p> : (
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
