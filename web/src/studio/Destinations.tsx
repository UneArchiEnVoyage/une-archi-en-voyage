import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { Icon } from "../components/Icon";
import { DEPARTMENTS, DEST_KINDS, DEST_STATUSES, SEASONS, durationOf, seasonOf, shortDate, statusLabel, tripDates, type Bloc, type Collab, type Destination, type Idea, type Post } from "./model";
import { savePhoto } from "./localPhotos";
import { Photo } from "./Photo";
import { layoutBloc } from "./Feed";
import { MoodBoard } from "./MoodBoard";

interface Props {
  destinations: Destination[];
  posts: Post[];
  ideas: Idea[];
  collabs: Collab[];
  blocs: Bloc[];
  onOpenPost: (p: Partial<Post>) => void;
  onOpenMap: () => void;
  openRequest?: string | null;
  onOpenHandled?: () => void;
}

export function Destinations({ destinations, posts, ideas, collabs, blocs, onOpenPost, onOpenMap, openRequest, onOpenHandled }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => { if (openRequest) { setOpenId(openRequest); onOpenHandled?.(); } }, [openRequest]);
  const [editing, setEditing] = useState<Partial<Destination> | null>(null);
  const open = destinations.find((d) => d.id === openId);
  const [cat, setCat] = useState<string>("tous");
  const [dep, setDep] = useState<string>("tous");
  const [openDep, setOpenDep] = useState<string | null>(null);
  const [depCovers, setDepCovers] = useState<Record<string, string | null>>({});
  const loadDepCovers = () => supabase.from("departements").select("name,cover_url").then(({ data }) => {
    if (data) setDepCovers(Object.fromEntries(data.map((x) => [x.name, x.cover_url])));
  });
  useEffect(() => { loadDepCovers(); }, []);
  const [season, setSeason] = useState<string>("toutes");
  const [status, setStatus] = useState<string>("tous");
  const [sort, setSort] = useState<"date" | "alpha" | "saison">("date");

  const shown = useMemo(() => {
    const list = destinations.filter((d) =>
      (openDep || cat === "tous" || d.kind === cat) &&
      (openDep ? d.kind === "bretagne" && d.department === openDep : dep === "tous" || d.department === dep) &&
      (season === "toutes" || seasonOf(d) === season) &&
      (status === "tous" || d.status === status));
    const byDate = (a: Destination, b: Destination) => (b.start_date ?? "").localeCompare(a.start_date ?? "") || a.name.localeCompare(b.name, "fr");
    if (sort === "alpha") return list.sort((a, b) => a.name.localeCompare(b.name, "fr"));
    if (sort === "saison") return list.sort((a, b) => {
      const ia = SEASONS.indexOf(seasonOf(a) ?? ("" as never)), ib = SEASONS.indexOf(seasonOf(b) ?? ("" as never));
      return (ia < 0 ? 9 : ia) - (ib < 0 ? 9 : ib) || byDate(a, b);
    });
    return list.sort(byDate);
  }, [destinations, cat, dep, season, status, sort, openDep]);

  if (open) {
    return (
      <>
        <DestinationDetail d={open} posts={posts.filter((p) => p.destination_id === open.id)}
          ideas={ideas.filter((i) => i.destination_id === open.id)} collabs={collabs.filter((c) => c.destination_id === open.id)}
          blocs={blocs.filter((b) => b.destination_id === open.id)}
          onBack={() => setOpenId(null)} onEdit={() => setEditing(open)} onOpenPost={onOpenPost}
          backLabel={openDep ?? undefined} />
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

      {openDep ? (
        <div className="dep-head">
          <button className="link-btn back-link" onClick={() => setOpenDep(null)}><Icon name="back" size={16} /> Bretagne secrète</button>
          <h2>{openDep}</h2>
          <button className="btn small primary" onClick={() => setEditing({ kind: "bretagne", status: "a_venir", department: openDep as Destination["department"], country: "France" })}>
            <Icon name="plus" size={16} /> Ajouter une destination ici
          </button>
        </div>
      ) : (<>
      <button className="map-link" onClick={onOpenMap}>
        <Icon name="map" /> <span><b>Ma carte de voyages</b><small>Les pays faits et à venir</small></span>
      </button>

      <div className="chips studio-chips">
        {[{ id: "tous", label: "Toutes mes destinations" }, ...DEST_KINDS].map((k) => (
          <button key={k.id} className={`chip ${cat === k.id ? "on" : ""}`} onClick={() => { setCat(k.id); setDep("tous"); }}>{k.label}</button>
        ))}
      </div>
      </>)}
      <div className="dest-filters">
        <select value={season} onChange={(e) => setSeason(e.target.value)} aria-label="Saison">
          <option value="toutes">Saison</option>
          {SEASONS.map((x) => <option key={x}>{x}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Statut du voyage">
          <option value="tous">Statut</option>
          {DEST_STATUSES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Trier">
          <option value="date">Tri : date du voyage</option>
          <option value="alpha">Tri : A → Z</option>
          <option value="saison">Tri : saison</option>
        </select>
      </div>

      {destinations.length === 0 && <p className="empty">Créez votre première destination (un voyage, une escapade, un coin de Bretagne) pour y ranger vos posts.</p>}
      {destinations.length > 0 && shown.length === 0 && <p className="empty">Aucune destination ne correspond à ces filtres.</p>}
      <ul className="dest-gallery">
        {!openDep && (cat === "tous" || cat === "bretagne") && DEPARTMENTS.map((name) => {
          const inside = shown.filter((d) => d.kind === "bretagne" && d.department === name);
          if (!inside.length && (season !== "toutes" || status !== "tous")) return null;
          const all = destinations.filter((d) => d.kind === "bretagne" && d.department === name);
          const done = all.filter((d) => d.status === "termine").length;
          return (
            <li key={`dep-${name}`}>
              <CoverButton cover={depCovers[name] ?? null} onPick={async (ref) => {
                await supabase.from("departements").upsert({ name, cover_url: ref });
                loadDepCovers();
              }} />
              <button className="dest-tile" onClick={() => setOpenDep(name)}>
                <span className="dest-tile-cover dep-cover">{depCovers[name] ? <Photo src={depCovers[name]} /> : <span className="dest-tile-empty"><Icon name="map" size={22} /></span>}
                  <i className="dep-count">{all.length}</i></span>
                <span className="dest-tile-text">
                  <b>{name}</b>
                  <small>Bretagne secrète · {all.length} destination{all.length > 1 ? "s" : ""}{done ? ` · ${done} faite${done > 1 ? "s" : ""}` : ""}</small>
                </span>
              </button>
            </li>
          );
        })}
        {shown.filter((d) => openDep || d.kind !== "bretagne").map((d) => (
          <li key={d.id}>
            <CoverButton cover={d.cover_url} onPick={async (ref) => { await supabase.from("destinations").update({ cover_url: ref }).eq("id", d.id); }} />
            <DestTile d={d} onOpen={() => setOpenId(d.id)} />
          </li>
        ))}
      </ul>
      {editing && <DestinationEditor value={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function DestinationDetail({ d, posts, ideas, collabs, blocs, onBack, onEdit, onOpenPost, backLabel }: {
  d: Destination; posts: Post[]; ideas: Idea[]; collabs: Collab[]; blocs: Bloc[];
  onBack: () => void; onEdit: () => void; onOpenPost: (p: Partial<Post>) => void; backLabel?: string;
}) {
  void backLabel;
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
          <small>{[DEST_KINDS.find((k) => k.id === d.kind)?.label, d.kind === "bretagne" ? d.department : d.country].filter(Boolean).join(" · ")}</small>
          <h1>{d.name}</h1>
          {d.start_date && <small className="hero-dates">{[tripDates(d), durationOf(d) && `${durationOf(d)} jours`, seasonOf(d)].filter(Boolean).join(" · ")}</small>}
        </div>
      </div>

      <div className="page dest-body">
        {d.maps_list_url ? (
          <a className="btn primary wide" href={d.maps_list_url} target="_blank" rel="noreferrer"><Icon name="map" size={18} /> Ma liste Google Maps</a>
        ) : (
          <button className="btn ghost wide" onClick={onEdit}><Icon name="map" size={18} /> Relier ma liste Google Maps</button>
        )}
        <TripDates d={d} />
        {cleanNotes(d.notes) && <p className="dest-notes">{cleanNotes(d.notes)}</p>}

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

        <MoodBoard destId={d.id} />

        <div className="section-row"><h3>Idées</h3><span className="muted">{ideas.length}</span></div>
        {ideas.length === 0 ? <p className="hint">Ajoutez des idées depuis l'onglet Idées.</p> : (
          <ul className="idea-rows">{ideas.map((i) => <li key={i.id}><b>{i.text}</b>{(i.rubrique || i.format) && <small>{[i.rubrique, i.format].filter(Boolean).join(" · ")}</small>}{i.source_url && <a className="link-btn" href={i.source_url} target="_blank" rel="noreferrer">Voir l'original ↗</a>}</li>)}</ul>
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
    if (d.start_date && d.end_date && d.end_date < d.start_date) { setBusy(false); return setError("La date de fin est avant la date de début."); }
    const row = {
      name: d.name.trim(), country: d.country || null, kind: d.kind, status: d.status, cover_url: d.cover_url || null,
      maps_list_url: d.maps_list_url?.trim() || null, notes: d.notes || null,
      department: d.kind === "bretagne" ? d.department ?? null : null,
      start_date: d.start_date || null, end_date: d.end_date || null, hemisphere: d.hemisphere ?? null,
    };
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
    if (!d.id) return;
    const [{ data: bl }, { data: ps }] = await Promise.all([
      supabase.from("blocs").select("id").eq("destination_id", d.id),
      supabase.from("posts").select("id").eq("destination_id", d.id),
    ]);
    const nb = bl?.length ?? 0, np = ps?.length ?? 0;
    if (!confirm(`Supprimer « ${d.name} »${nb ? ` et ses ${nb} bloc${nb > 1 ? "s" : ""}` : ""} ?`)) return;
    const withPosts = np > 0 && confirm(`Supprimer aussi ses ${np} post${np > 1 ? "s" : ""} ?\n\nOK : ils sont supprimés.\nAnnuler : ils sont gardés dans le feed, « à ranger dans un bloc ».`);
    if (withPosts) await supabase.from("posts").delete().eq("destination_id", d.id);
    if (nb) await supabase.from("blocs").delete().eq("destination_id", d.id);
    await supabase.from("destinations").delete().eq("id", d.id);
    onClose(true);
  }

  return (
    <div className="modal-backdrop" onClick={() => onClose()}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{d.id ? "Modifier" : "Nouvelle destination"}</h2>
        <label className="field"><span>Nom</span><input value={d.name ?? ""} onChange={(e) => set({ name: e.target.value })} placeholder="Stockholm" /></label>
        <label className="field"><span>Pays</span><input value={d.country ?? ""} onChange={(e) => set({ country: e.target.value })} placeholder="Suède" /></label>
        <div className="field"><span>Catégorie</span>
          <div className="segmented three">{DEST_KINDS.map((k) => <button key={k.id} className={d.kind === k.id ? "on" : ""} onClick={() => set({ kind: k.id })}>{k.label}</button>)}</div>
        </div>
        {d.kind === "bretagne" && (
          <label className="field"><span>Département</span>
            <select value={d.department ?? ""} onChange={(e) => set({ department: (e.target.value || null) as Destination["department"] })}>
              <option value="">—</option>
              {DEPARTMENTS.map((x) => <option key={x}>{x}</option>)}
            </select>
          </label>
        )}
        <div className="date-pair">
          <label className="field"><span>Début</span><input type="date" value={d.start_date ?? ""} onChange={(e) => set({ start_date: e.target.value || null })} /></label>
          <label className="field"><span>Fin</span><input type="date" value={d.end_date ?? ""} onChange={(e) => set({ end_date: e.target.value || null })} /></label>
        </div>
        {d.start_date && (
          <p className="hint">
            {[durationOf(d as Destination) && `${durationOf(d as Destination)} jours`, seasonOf({ hemisphere: d.hemisphere ?? null, country: d.country ?? null, name: d.name ?? "", start_date: d.start_date, end_date: d.end_date ?? null })].filter(Boolean).join(" · ")}
            {" "}<select className="inline-select" value={d.hemisphere ?? ""} onChange={(e) => set({ hemisphere: (e.target.value || null) as Destination["hemisphere"] })} aria-label="Hémisphère">
              <option value="">hémisphère auto</option><option value="nord">hémisphère nord</option><option value="sud">hémisphère sud</option>
            </select>
          </p>
        )}
        <div className="field"><span>Statut du voyage</span>
          <div className="segmented three">{DEST_STATUSES.map((x) => <button key={x.id} className={d.status === x.id ? "on" : ""} onClick={() => set({ status: x.id })}>{x.label}</button>)}</div>
        </div>
        <label className="field"><span>Lien de votre liste Google Maps</span>
          <input value={d.maps_list_url ?? ""} onChange={(e) => set({ maps_list_url: e.target.value })} placeholder="https://maps.app.goo.gl/…" inputMode="url" />
          <small className="hint">Dans Google Maps : Enregistrés → votre liste → Partager → Copier le lien.</small>
        </label>
        <label className="field"><span>Photo de couverture</span>
          <input type="file" accept="image/*" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setBusy(true); set({ cover_url: await savePhoto(f) }); setBusy(false); } }} />
          <small className="hint">Enregistrée dans votre espace privé, visible sur tous vos appareils.</small>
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


/** Notes sans les lignes déjà reprises dans leurs propres champs (dates, département). Les notes ne sont pas modifiées. */
function cleanNotes(notes: string | null): string {
  return (notes ?? "").split("\n").filter((l) => !/^\s*(dates? du voyage|d[ée]partement)\s*:/i.test(l)).join("\n").trim();
}

/** Rubrique « Dates » d'une destination, modifiable directement. */
function TripDates({ d }: { d: Destination }) {
  const [start, setStart] = useState(d.start_date ?? "");
  const [end, setEnd] = useState(d.end_date ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setStart(d.start_date ?? ""); setEnd(d.end_date ?? ""); }, [d.start_date, d.end_date]);

  async function save(s: string, e: string) {
    if (s && e && e < s) return setMsg("La date de fin est avant la date de début.");
    setMsg(null);
    const { error } = await supabase.from("destinations").update({ start_date: s || null, end_date: e || null }).eq("id", d.id);
    if (error) setMsg(error.message);
  }
  const live = { ...d, start_date: start || null, end_date: end || null };
  const du = durationOf(live), se = seasonOf(live);

  return (
    <section className="trip-dates">
      <div className="section-row"><h3>Dates</h3>{(du || se) && <span className="muted">{[du && `${du} jours`, se].filter(Boolean).join(" · ")}</span>}</div>
      <div className="date-pair">
        <label className="field"><span>Début</span>
          <input type="date" value={start} onChange={(e) => { setStart(e.target.value); if (!end || end < e.target.value) setEnd(e.target.value); }} onBlur={() => save(start, end)} />
        </label>
        <label className="field"><span>Fin</span>
          <input type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} onBlur={() => save(start, end)} />
        </label>
      </div>
      {msg && <p className="error">{msg}</p>}
    </section>
  );
}


/** Petit bouton « photo » posé sur une vignette de la galerie. */
function CoverButton({ cover, onPick }: { cover: string | null; onPick: (ref: string) => Promise<void> }) {
  return (
    <label className={`dest-photo-btn ${cover ? "" : "empty"}`} onClick={(e) => e.stopPropagation()} aria-label="Choisir la photo">
      <Icon name="image" size={15} />{!cover && <span>Photo</span>}
      <input type="file" accept="image/*" hidden onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) await onPick(await savePhoto(f));
      }} />
    </label>
  );
}

/** Vignette d'une destination dans la galerie. */
function DestTile({ d, onOpen }: { d: Destination; onOpen: () => void }) {
  const se = seasonOf(d), du = durationOf(d), dates = tripDates(d);
  const sub = d.kind === "bretagne" ? null : d.country;
  const status = d.status === "termine" ? "Fait" : d.status === "en_cours" ? "En cours" : null;
  return (
    <button className="dest-tile" onClick={onOpen}>
      <span className="dest-tile-cover">{d.cover_url ? <Photo src={d.cover_url} /> : <span className="dest-tile-empty"><Icon name="pin" size={22} /></span>}</span>
      <span className="dest-tile-text">
        <b>{d.name}</b>
        <small>{[sub && sub === sub.toUpperCase() ? sub.charAt(0) + sub.slice(1).toLowerCase() : sub, se, d.kind === "bretagne" ? status : null].filter(Boolean).join(" · ")}</small>
        {dates && <small>{dates}{du ? ` · ${du} j` : ""}</small>}
      </span>
    </button>
  );
}
