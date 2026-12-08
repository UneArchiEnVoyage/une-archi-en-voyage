import { useState } from "react";
import { Photo } from "./Photo";
import { savePhoto } from "./localPhotos";
import { supabase } from "../supabase";
import { Icon } from "../components/Icon";
import { DEPARTMENTS, DEST_KINDS, FORMATS, RUBRIQUES, type Destination, type Idea, type Post } from "./model";

export function Ideas({ ideas, destinations, onMakePost }: {
  ideas: Idea[]; destinations: Destination[]; onMakePost: (p: Partial<Post>) => void;
}) {
  const [kind, setKind] = useState<"inspi" | "perso">("inspi");
  const isInspi = (i: Idea) => !!(i.source_url || i.photo);
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  const [notes, setNotes] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [fetchMsg, setFetchMsg] = useState<string | null>(null);
  const [editing, setEditing] = useState<Idea | null>(null);
  const [dest, setDest] = useState("");
  const [rubrique, setRubrique] = useState("");
  const [format, setFormat] = useState("");
  const [filter, setFilter] = useState("tous");
  const [cat, setCat] = useState("tous");
  const [dep, setDep] = useState("tous");
  const [rub, setRub] = useState("toutes");
  const [sort, setSort] = useState<"recent" | "ancien" | "destination">("recent");
  const destName = (id: string | null) => destinations.find((d) => d.id === id)?.name;

  /** Essaie de récupérer titre et image d'un lien TikTok ; sinon on complète à la main (le lien est gardé quoi qu'il arrive). */
  async function fetchInfos(url: string) {
    setFetchMsg(null);
    if (!/^https?:\/\//.test(url)) return;
    const info = await linkInfos(url);
    if (info) {
      if (!text.trim() && info.title) setText(info.title);
      if (!photo && info.thumbnail) setPhoto(info.thumbnail);
      setFetchMsg("Infos récupérées : vous pouvez les modifier.");
    } else {
      setFetchMsg("Infos non récupérées : ajoutez un titre et une photo à la main, le lien est bien gardé.");
    }
  }

  async function add() {
    const url = link.trim();
    if (kind === "inspi" ? !url && !photo : !text.trim()) return;
    await supabase.from("ideas").insert({
      text: text.trim() || (url ? `Inspiration ${platformOf(url)}` : "Inspiration"), destination_id: dest || null,
      rubrique: rubrique || null, format: format || null, source_url: url || null, detail: notes.trim() || null,
      ...(photo ? { photo } : {}),
    });
    setText(""); setLink(""); setNotes(""); setPhoto(null); setFetchMsg(null);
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
      if (filter === "general" && i.destination_id) return false;
      if (filter !== "tous" && filter !== "general" && i.destination_id !== filter) return false;
      if (rub !== "toutes" && i.rubrique !== rub) return false;
      if (isInspi(i) !== (kind === "inspi")) return false;
      return true;
    })
    .sort((a, b) =>
      sort === "ancien" ? a.created_at.localeCompare(b.created_at)
      : sort === "destination" ? (destOf(a.destination_id)?.name ?? "~").localeCompare(destOf(b.destination_id)?.name ?? "~", "fr") || b.created_at.localeCompare(a.created_at)
      : b.created_at.localeCompare(a.created_at));

  return (
    <div className="studio-page">
      <header className="studio-head"><div><p className="eyebrow">En vrac</p><h1>Idées</h1></div></header>

      <div className="idea-kinds">
        <button className={kind === "inspi" ? "on" : ""} onClick={() => setKind("inspi")}>
          <span className="eb">Instagram ·<br />TikTok</span>
          <b>Inspirations</b>
          <small>{ideas.filter(isInspi).length} enregistrée{ideas.filter(isInspi).length > 1 ? "s" : ""}</small>
        </button>
        <button className={kind === "perso" ? "on" : ""} onClick={() => setKind("perso")}>
          <span className="eb">Mon carnet<br />de réflexions</span>
          <b>Mes idées</b>
          <small>{ideas.filter((i) => !isInspi(i)).length} idée{ideas.filter((i) => !isInspi(i)).length > 1 ? "s" : ""}</small>
        </button>
      </div>

      <div className="idea-form">
        {kind === "inspi" ? <>
        <div className="idea-link">
          <input value={link} onChange={(e) => setLink(e.target.value)} onBlur={() => fetchInfos(link.trim())}
            onPaste={(e) => { const v = e.clipboardData.getData("text"); setTimeout(() => fetchInfos(v.trim()), 0); }}
            placeholder="Lien Instagram ou TikTok (facultatif)" inputMode="url" />
          <label className={`idea-photo ${photo ? "has" : ""}`} aria-label="Photo">
            {photo ? <Photo src={photo} /> : <Icon name="image" size={18} />}
            <input type="file" accept="image/*" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setPhoto(await savePhoto(f)); }} />
          </label>
        </div>
        {fetchMsg && <small className="hint">{fetchMsg}</small>}
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Titre (facultatif)" />
        <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes (ce qui vous plaît, l'idée à reprendre…)" />
        </> : (
          <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Une idée de post, un angle, une adresse à montrer…" />
        )}
        <div className="idea-selects">
          <select value={dest} onChange={(e) => setDest(e.target.value)} aria-label="Destination">
            <option value="">Inspiration générale</option>
            {[...destinations].sort((a, b) => a.name.localeCompare(b.name, "fr")).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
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
        <button className="btn primary" onClick={add} disabled={kind === "inspi" ? !link.trim() && !photo : !text.trim()}><Icon name="plus" size={18} /> {kind === "inspi" ? "Enregistrer l'inspiration" : "Noter l'idée"}</button>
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
          {cat === "tous" && <option value="general">Inspirations générales</option>}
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

      {shown.length === 0 ? <p className="empty">{kind === "inspi" ? "Aucune inspiration ici. Collez un lien Instagram ou TikTok ci-dessus." : "Aucune idée ici. Notez la première ci-dessus."}</p> : (
        <ul className="idea-cards">
          {shown.map((i) => (
            <li key={i.id} className={i.photo ? "with-photo" : ""}>
              {i.photo && <button className="idea-thumb" onClick={() => setEditing(i)}><Photo src={i.photo} /></button>}
              <div className="idea-body">
                <button className="idea-title" onClick={() => setEditing(i)}>{i.text}</button>
                {i.detail && <span className="idea-notes">{i.detail}</span>}
                <small>{[destName(i.destination_id) ?? "Inspiration générale", i.rubrique, FORMATS.find((f) => f.id === i.format)?.label].filter(Boolean).join(" · ")}</small>
                <div className="idea-actions">
                  {i.source_url && <a className="link-btn" href={i.source_url} target="_blank" rel="noreferrer">Voir {isVideo(i.source_url) ? "la vidéo" : "la publication"} ↗</a>}
                  <button className="link-btn" onClick={() => onMakePost({
                    title: i.text.slice(0, 60), destination_id: i.destination_id, rubrique: i.rubrique,
                    format: (FORMATS.find((f) => f.id === i.format)?.id) ?? "carrousel",
                  })}>En faire un post</button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && <IdeaEditor idea={editing} destinations={destinations} onClose={() => setEditing(null)} />}
    </div>
  );
}

const platformOf = (url: string) => (/tiktok/i.test(url) ? "TikTok" : /instagram/i.test(url) ? "Instagram" : "web");
const isVideo = (url: string) => /tiktok|\/reel/i.test(url);

/** Titre et image d'un lien (TikTok le permet sans compte ; Instagram non). null si rien n'a pu être lu. */
async function linkInfos(url: string): Promise<{ title?: string; thumbnail?: string } | null> {
  try {
    if (/tiktok\.com/i.test(url)) {
      const r = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`);
      if (!r.ok) return null;
      const j = await r.json();
      return { title: j.title?.slice(0, 120), thumbnail: j.thumbnail_url };
    }
  } catch { /* hors ligne ou refusé */ }
  return null;
}

/** Modifier une inspiration : titre, lien, photo, notes, destination. */
function IdeaEditor({ idea, destinations, onClose }: { idea: Idea; destinations: Destination[]; onClose: () => void }) {
  const [d, setD] = useState(idea);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<Idea>) => setD((x) => ({ ...x, ...p }));
  async function save() {
    setBusy(true);
    await supabase.from("ideas").update({
      text: d.text.trim() || "Inspiration", source_url: d.source_url?.trim() || null, detail: d.detail?.trim() || null,
      ...(d.photo !== idea.photo ? { photo: d.photo ?? null } : {}), destination_id: d.destination_id || null, rubrique: d.rubrique || null, format: d.format || null,
    }).eq("id", d.id);
    setBusy(false);
    onClose();
  }
  async function remove() {
    if (!confirm("Supprimer cette idée ?")) return;
    await supabase.from("ideas").delete().eq("id", d.id);
    onClose();
  }
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Inspiration</h2>
        <label className="field"><span>Titre</span><input value={d.text} onChange={(e) => set({ text: e.target.value })} /></label>
        <label className="field"><span>Lien Instagram ou TikTok</span><input value={d.source_url ?? ""} onChange={(e) => set({ source_url: e.target.value })} inputMode="url" placeholder="https://…" /></label>
        {d.source_url?.startsWith("http") && <a className="link-btn" href={d.source_url} target="_blank" rel="noreferrer">Ouvrir {isVideo(d.source_url) ? "la vidéo" : "la publication"} ↗</a>}
        <div className="field"><span>Photo</span>
          <label className={`idea-photo big ${d.photo ? "has" : ""}`}>
            {d.photo ? <Photo src={d.photo} /> : <><Icon name="image" size={20} /><small>Choisir une photo</small></>}
            <input type="file" accept="image/*" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) set({ photo: await savePhoto(f) }); }} />
          </label>
          {d.photo && <button className="link-btn" onClick={() => set({ photo: null })}>Retirer la photo</button>}
        </div>
        <label className="field"><span>Notes</span><textarea rows={3} value={d.detail ?? ""} onChange={(e) => set({ detail: e.target.value })} /></label>
        <label className="field"><span>Destination</span>
          <select value={d.destination_id ?? ""} onChange={(e) => set({ destination_id: e.target.value || null })}>
            <option value="">Inspiration générale</option>
            {[...destinations].sort((a, b) => a.name.localeCompare(b.name, "fr")).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        <div className="actions">
          <button className="btn primary" disabled={busy} onClick={save}>Enregistrer</button>
          <button className="btn ghost" onClick={onClose}>Annuler</button>
          <button className="btn danger-btn" onClick={remove}><Icon name="trash" size={16} /> Supprimer</button>
        </div>
      </div>
    </div>
  );
}
