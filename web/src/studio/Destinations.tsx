import { useState } from "react";
import { supabase } from "../supabase";
import { Icon } from "../components/Icon";
import { DEST_KINDS, shortDate, statusLabel, type Bloc, type Collab, type Destination, type Idea, type Post } from "./model";
import { savePhoto } from "./localPhotos";
import { Photo } from "./Photo";
import { layoutBloc } from "./Feed";

interface Props {
  destinations: Destination[];
  posts: Post[];
  ideas: Idea[];
  collabs: Collab[];
  blocs: Bloc[];
  onOpenPost: (p: Partial<Post>) => void;
  onOpenMap: () => void;
}

export function Destinations({ destinations, posts, ideas, collabs, blocs, onOpenPost, onOpenMap }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Partial<Destination> | null>(null);
  const open = destinations.find((d) => d.id === openId);

  if (open) {
    return (
      <>
        <DestinationDetail d={open} posts={posts.filter((p) => p.destination_id === open.id)}
          ideas={ideas.filter((i) => i.destination_id === open.id)} collabs={collabs.filter((c) => c.destination_id === open.id)}
          blocs={blocs.filter((b) => b.destination_id === open.id)}
          onBack={() => setOpenId(null)} onEdit={() => setEditing(open)} onOpenPost={onOpenPost} />
        {editing && <DestinationEditor value={editing} onClose={(deleted) => { setEditing(null); if (deleted) setOpenId(null); }} />}
      </>
    );
  }

  return (
    <div className="studio-page">
      <header className="studio-head">
        <div><p className="eyebrow">Mes blocs</p><h1>Destinations</h1></div>
        <button className="round-btn" onClick={() => setEditing({ kind: "voyage", status: "a_venir" })} aria-label="Nouvelle destination"><Icon name="plus" /></button>
      </header>

      <button className="map-link" onClick={onOpenMap}>
        <Icon name="map" /> <span><b>Ma carte des lieux</b><small>Vos adresses enregistrées dans l'appli</small></span>
      </button>

      {destinations.length === 0 && <p className="empty">Créez votre première destination (un voyage, une escapade, un coin de Bretagne) pour y ranger vos posts.</p>}
      <ul className="dest-list">
        {destinations.map((d) => {
          const dp = posts.filter((p) => p.destination_id === d.id);
          const cover = d.cover_url ?? dp.find((p) => p.photos[0])?.photos[0];
          return (
            <li key={d.id}>
              <button className="dest-card" onClick={() => setOpenId(d.id)}>
                <span className="dest-cover">{cover ? <Photo src={cover} /> : <Icon name="pin" size={28} />}</span>
                <span className="dest-text">
                  <small>{DEST_KINDS.find((k) => k.id === d.kind)?.label}{d.country ? ` · ${d.country}` : ""}</small>
                  <b>{d.name}</b>
                  <small>{dp.length} post{dp.length > 1 ? "s" : ""} · {dp.filter((p) => p.status === "publie").length} publié{dp.filter((p) => p.status === "publie").length > 1 ? "s" : ""}</small>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {editing && <DestinationEditor value={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function DestinationDetail({ d, posts, ideas, collabs, blocs, onBack, onEdit, onOpenPost }: {
  d: Destination; posts: Post[]; ideas: Idea[]; collabs: Collab[]; blocs: Bloc[];
  onBack: () => void; onEdit: () => void; onOpenPost: (p: Partial<Post>) => void;
}) {
  const [partner, setPartner] = useState("");
  const cover = d.cover_url ?? posts.find((p) => p.photos[0])?.photos[0];
  const ordered = [...blocs].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const loose = posts.filter((p) => !p.bloc_id || !blocs.some((b) => b.id === p.bloc_id));
  const [sel, setSel] = useState<string | null>(null);
  const current = sel === "ranger" && loose.length ? "ranger" : ordered.find((b) => b.id === sel)?.id ?? ordered[0]?.id ?? (loose.length ? "ranger" : null);
  const currentBloc = ordered.find((b) => b.id === current) ?? null;
  const chipLabel = (b: Bloc) => {
    const short = b.name.replace(new RegExp(`^${d.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*`, "i"), "").trim();
    return short ? short.charAt(0).toUpperCase() + short.slice(1) : b.name;
  };
  const blocRows = currentBloc
    ? layoutBloc(posts.filter((p) => p.bloc_id === currentBloc.id)).cells.map((p, i) => ({ p, n: i + 1 })).filter((x) => x.p)
    : loose.map((p, i) => ({ p, n: i + 1 }));

  async function newBloc() {
    const name = prompt("Nom du nouveau bloc", `${d.name} bloc ${String(ordered.length + 1).padStart(2, "0")}`);
    if (!name?.trim()) return;
    const { data } = await supabase.from("blocs").insert({ name: name.trim(), destination_id: d.id }).select("id").single();
    if (data) setSel(data.id);
  }
  async function renameBloc(b: Bloc) {
    const name = prompt("Renommer le bloc", b.name);
    if (name?.trim()) await supabase.from("blocs").update({ name: name.trim() }).eq("id", b.id);
  }
  async function deleteBloc(b: Bloc) {
    const n = posts.filter((p) => p.bloc_id === b.id).length;
    if (!confirm(`Supprimer « ${b.name} » ? ${n ? `Ses ${n} posts ne sont pas supprimés : ils passent dans « À ranger ».` : ""}`)) return;
    await supabase.from("blocs").delete().eq("id", b.id);
    setSel(null);
  }

  async function addCollab() {
    if (!partner.trim()) return;
    await supabase.from("collabs").insert({ partner: partner.trim(), destination_id: d.id });
    setPartner("");
  }

  return (
    <div className="dest-detail">
      <div className="dest-hero">
        {cover ? <Photo src={cover} /> : <div className="dest-hero-empty" />}
        <button className="icon-btn hero-btn left" onClick={onBack} aria-label="Retour"><Icon name="back" /></button>
        <button className="btn small hero-btn right" onClick={onEdit}>Modifier</button>
        <div className="dest-hero-text">
          <small>{DEST_KINDS.find((k) => k.id === d.kind)?.label}{d.country ? ` · ${d.country}` : ""}</small>
          <h1>{d.name}</h1>
        </div>
      </div>

      <div className="page dest-body">
        {d.maps_list_url ? (
          <a className="btn primary wide" href={d.maps_list_url} target="_blank" rel="noreferrer"><Icon name="map" size={18} /> Ma liste Google Maps</a>
        ) : (
          <button className="btn ghost wide" onClick={onEdit}><Icon name="map" size={18} /> Relier ma liste Google Maps</button>
        )}
        {d.notes && <p className="dest-notes">{d.notes}</p>}

        <div className="section-row"><h3>Blocs</h3><span className="muted">{ordered.length}</span></div>
        <div className="chips wrap bloc-tabs">
          {ordered.map((b) => (
            <button key={b.id} className={`chip ${current === b.id ? "on" : ""}`} onClick={() => setSel(b.id)}>
              {chipLabel(b)} <small>{posts.filter((p) => p.bloc_id === b.id).length}/9</small>
            </button>
          ))}
          {loose.length > 0 && <button className={`chip ${current === "ranger" ? "on" : ""}`} onClick={() => setSel("ranger")}>À ranger <small>{loose.length}</small></button>}
          <button className="chip add-chip" onClick={newBloc} aria-label="Nouveau bloc"><Icon name="plus" size={14} /></button>
        </div>

        {current && (
          <>
            <ul className="post-rows">
              {blocRows.map(({ p, n }) => (
                <li key={p!.id}>
                  <button onClick={() => onOpenPost(p!)}>
                    {currentBloc && <span className="post-num">{n}</span>}
                    <span className="post-thumb"><Photo src={p!.photos[0]} /></span>
                    <span className="post-text"><b>{p!.title || p!.rubrique || "Post sans titre"}</b><small>{[p!.rubrique, p!.scheduled_at && shortDate(p!.scheduled_at)].filter(Boolean).join(" · ")}</small></span>
                    <span className={`status-pill s-${p!.status}`}>{statusLabel(p!.status)}</span>
                  </button>
                </li>
              ))}
            </ul>
            {blocRows.length === 0 && <p className="hint">Aucun post dans ce bloc pour l'instant.</p>}
            <div className="bloc-actions">
              <button className="link-btn" onClick={() => onOpenPost(currentBloc ? { bloc_id: currentBloc.id, destination_id: d.id } : { destination_id: d.id })}><Icon name="plus" size={16} /> Ajouter un post</button>
              {currentBloc && <button className="link-btn" onClick={() => renameBloc(currentBloc)}>Renommer</button>}
              {currentBloc && <button className="link-btn" onClick={() => deleteBloc(currentBloc)}>Supprimer le bloc</button>}
            </div>
          </>
        )}
        {!current && <button className="link-btn" onClick={newBloc}><Icon name="plus" size={16} /> Créer le premier bloc</button>}

        <div className="section-row"><h3>Idées</h3><span className="muted">{ideas.length}</span></div>
        {ideas.length === 0 ? <p className="hint">Ajoutez des idées depuis l'onglet Idées.</p> : (
          <ul className="idea-rows">{ideas.map((i) => <li key={i.id}><b>{i.text}</b>{(i.rubrique || i.format) && <small>{[i.rubrique, i.format].filter(Boolean).join(" · ")}</small>}</li>)}</ul>
        )}

        <div className="section-row"><h3>Collaborations</h3><span className="muted">{collabs.length}</span></div>
        <ul className="collab-rows">{collabs.map((c) => <CollabRow key={c.id} c={c} />)}</ul>
        <div className="inline-add">
          <input value={partner} onChange={(e) => setPartner(e.target.value)} placeholder="Hôtel, restaurant, office de tourisme…" onKeyDown={(e) => e.key === "Enter" && addCollab()} />
          <button className="btn small" onClick={addCollab} disabled={!partner.trim()}>Ajouter</button>
        </div>
      </div>
    </div>
  );
}

const COLLAB_STATUS = [
  { id: "en_discussion", label: "En discussion" },
  { id: "confirme", label: "Confirmé" },
  { id: "livre", label: "Livré" },
] as const;

function CollabRow({ c }: { c: Collab }) {
  const [open, setOpen] = useState(false);
  const update = (patch: Partial<Collab>) => { supabase.from("collabs").update(patch).eq("id", c.id).then(() => {}); };
  return (
    <li>
      <button className="collab-head" onClick={() => setOpen((v) => !v)}>
        <b>{c.partner}</b>
        <small>{[c.date && shortDate(c.date), COLLAB_STATUS.find((s) => s.id === c.status)?.label].filter(Boolean).join(" · ")}</small>
      </button>
      {open && (
        <div className="collab-edit">
          <label className="field"><span>Date</span><input type="date" defaultValue={c.date ?? ""} onBlur={(e) => update({ date: e.target.value || null })} /></label>
          <label className="field"><span>À livrer</span><input defaultValue={c.deliverable ?? ""} placeholder="1 reel + 3 stories" onBlur={(e) => update({ deliverable: e.target.value || null })} /></label>
          <div className="segmented">
            {COLLAB_STATUS.map((s) => <button key={s.id} className={c.status === s.id ? "on" : ""} onClick={() => update({ status: s.id })}>{s.label}</button>)}
          </div>
          <button className="link-btn" onClick={() => confirm("Supprimer cette collaboration ?") && supabase.from("collabs").delete().eq("id", c.id).then(() => {})}><Icon name="trash" size={15} /> Supprimer</button>
        </div>
      )}
    </li>
  );
}

function DestinationEditor({ value, onClose }: { value: Partial<Destination>; onClose: (deleted?: boolean) => void }) {
  const [d, setD] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Destination>) => setD((x) => ({ ...x, ...patch }));

  async function save() {
    if (!d.name?.trim()) return setError("Donnez un nom à la destination.");
    setBusy(true);
    const row = { name: d.name.trim(), country: d.country || null, kind: d.kind, status: d.status, cover_url: d.cover_url || null, maps_list_url: d.maps_list_url?.trim() || null, notes: d.notes || null };
    let error;
    if (d.id) ({ error } = await supabase.from("destinations").update(row).eq("id", d.id));
    else {
      const res = await supabase.from("destinations").insert(row).select("id").single();
      error = res.error;
      // Une destination = un premier bloc, créé d'office.
      if (res.data) await supabase.from("blocs").insert({ name: `${row.name} bloc 01`, destination_id: res.data.id });
    }
    setBusy(false);
    if (error) return setError(error.message);
    onClose();
  }

  async function remove() {
    if (!d.id || !confirm("Supprimer cette destination ? Ses posts sont conservés.")) return;
    await supabase.from("destinations").delete().eq("id", d.id);
    onClose(true);
  }

  return (
    <div className="modal-backdrop" onClick={() => onClose()}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{d.id ? "Modifier" : "Nouvelle destination"}</h2>
        <label className="field"><span>Nom</span><input value={d.name ?? ""} onChange={(e) => set({ name: e.target.value })} placeholder="Stockholm" /></label>
        <label className="field"><span>Pays</span><input value={d.country ?? ""} onChange={(e) => set({ country: e.target.value })} placeholder="Suède" /></label>
        <div className="segmented">{DEST_KINDS.map((k) => <button key={k.id} className={d.kind === k.id ? "on" : ""} onClick={() => set({ kind: k.id })}>{k.label}</button>)}</div>
        <label className="field"><span>Lien de votre liste Google Maps</span>
          <input value={d.maps_list_url ?? ""} onChange={(e) => set({ maps_list_url: e.target.value })} placeholder="https://maps.app.goo.gl/…" inputMode="url" />
          <small className="hint">Dans Google Maps : Enregistrés → votre liste → Partager → Copier le lien.</small>
        </label>
        <label className="field"><span>Photo de couverture</span>
          <input type="file" accept="image/*" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setBusy(true); set({ cover_url: await savePhoto(f) }); setBusy(false); } }} />
          <small className="hint">Gardée sur cet appareil uniquement.</small>
        </label>
        <label className="field"><span>Notes</span><textarea rows={3} value={d.notes ?? ""} onChange={(e) => set({ notes: e.target.value })} /></label>
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button className="btn primary" onClick={save} disabled={busy}>Enregistrer</button>
          <button className="btn ghost" onClick={() => onClose()}>Annuler</button>
          {d.id && <button className="btn danger-btn" onClick={remove}>Supprimer</button>}
        </div>
      </div>
    </div>
  );
}
