import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { Icon } from "../components/Icon";
import { postName, DEPARTMENTS, DEST_KINDS, DEST_STATUSES, SEASONS, durationOf, seasonOf, shortDate, statusLabel, tripDates, type Bloc, type Collab, type Destination, type Idea, type Post } from "./model";
import { savePhoto } from "./localPhotos";
import { Photo } from "./Photo";
import { layoutBloc } from "./Feed";
import { MoodBoard } from "./MoodBoard";
import { Vrac } from "./Vrac";
import { Itinerary, TripNotes } from "./Itinerary";
import { Budget } from "./Budget";
import { Reservations } from "./Reservations";
import { OfflineTrip, useOfflineTrips } from "./OfflineTrip";
import { PdfExport } from "./PdfExport";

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
  // Un département s'ouvre comme une destination : on lui crée sa propre fiche la première fois (aucune donnée supprimée ni fusionnée).
  const creatingDep = useRef<string | null>(null);
  useEffect(() => {
    if (!openDep || creatingDep.current === openDep) return;
    if (destinations.some((d) => isDepDest(d) && d.department === openDep)) return;
    creatingDep.current = openDep;
    supabase.from("destinations").insert({ name: openDep, kind: "bretagne", department: openDep, country: "France", status: "en_cours" })
      .then(() => { creatingDep.current = null; });
  }, [openDep, destinations]);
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
      !isDepDest(d) && (openDep || cat === "tous" || d.kind === cat) &&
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

  if (openDep) {
    const depDest = destinations.find((d) => isDepDest(d) && d.department === openDep);
    if (!depDest) return <div className="page"><p className="hint">Ouverture de {openDep}…</p></div>;
    const ids = new Set(destinations.filter((d) => d.kind === "bretagne" && d.department === openDep).map((d) => d.id));
    return (
      <>
        <DestinationDetail d={depDest} cover={depCovers[openDep] ?? depDest.cover_url}
          posts={posts.filter((p) => p.destination_id && ids.has(p.destination_id))}
          ideas={ideas.filter((i) => i.destination_id && ids.has(i.destination_id))} collabs={collabs.filter((c) => c.destination_id && ids.has(c.destination_id))}
          blocs={blocs.filter((b) => b.destination_id && ids.has(b.destination_id))}
          onBack={() => setOpenDep(null)} onEdit={() => setEditing(depDest)} onOpenPost={onOpenPost} />
        {editing && <DestinationEditor value={editing} onClose={(deleted) => { setEditing(null); if (deleted) setOpenDep(null); }} />}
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
        <Icon name="map" /> <span><b>Ma carte de voyages</b><small>Les pays faits et à venir</small></span>
      </button>

      <div className="chips studio-chips">
        {[{ id: "tous", label: "Toutes mes destinations" }, ...DEST_KINDS].map((k) => (
          <button key={k.id} className={`chip ${cat === k.id ? "on" : ""}`} onClick={() => { setCat(k.id); setDep("tous"); }}>{k.label}</button>
        ))}
      </div>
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
        {shown.filter((d) => openDep || d.kind !== "bretagne").sort((x, y) => KIND_RANK[x.kind] - KIND_RANK[y.kind]).map((d) => (
          <li key={d.id}>
            <CoverButton cover={d.cover_url} onPick={async (ref) => { await supabase.from("destinations").update({ cover_url: ref }).eq("id", d.id); }} />
            <DestTile d={d} onOpen={() => setOpenId(d.id)} />
          </li>
        ))}
        {!openDep && (cat === "tous" || cat === "bretagne") && DEPARTMENTS.map((name) => {
          const inside = shown.filter((d) => d.kind === "bretagne" && d.department === name);
          if (!inside.length && (season !== "toutes" || status !== "tous")) return null;
          const all = destinations.filter((d) => d.kind === "bretagne" && d.department === name && !isDepDest(d));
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
      </ul>
      {editing && <DestinationEditor value={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function DestinationDetail({ d, posts, ideas, collabs, blocs, onBack, onEdit, onOpenPost, backLabel, embedded, cover: coverProp }: {
  cover?: string | null;
  d: Destination; posts: Post[]; ideas: Idea[]; collabs: Collab[]; blocs: Bloc[];
  onBack: () => void; onEdit: () => void; onOpenPost: (p: Partial<Post>) => void; backLabel?: string; embedded?: boolean;
}) {
  void backLabel;
  const [partner, setPartner] = useState("");
  const cover = coverProp ?? d.cover_url ?? posts.find((p) => p.photos[0])?.photos[0];
  const ordered = [...blocs].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const loose = posts.filter((p) => !p.bloc_id || !blocs.some((b) => b.id === p.bloc_id));
  const [sel, setSel] = useState<string | null>(null);
  const current = sel === "ranger" && loose.length ? "ranger" : ordered.find((b) => b.id === sel)?.id ?? ordered[0]?.id ?? (loose.length ? "ranger" : null);
  const currentBloc = ordered.find((b) => b.id === current) ?? null;
  const chipLabel = (b: Bloc) => blocTitle(b.name, d.name);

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

  const showChips = !embedded || ordered.length > 1 || loose.length > 0;
  const hasItin = d.kind !== "bretagne" || d.name !== d.department;
  // Ordre des rubriques : avant le voyage l'itinéraire et le mood board d'abord, après le feed d'abord ; modifiable avec les flèches
  const saved = (d.day_titles as Record<string, unknown> | null | undefined)?._sections;
  const [localOrder, setLocalOrder] = useState<SectionKey[] | null>(null);
  useEffect(() => { setLocalOrder(null); }, [d.id]);
  const base: SectionKey[] = d.status === "termine" ? ["feed", "trier", "infos", "itin", "budget", "resa", "mood", "idees", "collabs"] : ["infos", "itin", "resa", "budget", "mood", "feed", "trier", "idees", "collabs"];
  const savedOk = Array.isArray(saved) ? (saved as string[]).filter((k): k is SectionKey => SECTION_KEYS.includes(k as SectionKey)) : null;
  // ordre enregistré + les rubriques ajoutées depuis (à leur place par défaut, en fin de liste)
  const order: SectionKey[] = localOrder ?? (savedOk?.length ? [...savedOk, ...base.filter((k) => !savedOk.includes(k))] : base);
  const shownOrder = order.filter((k) => hasItin || !["itin", "infos", "budget", "resa"].includes(k));
  function moveSection(k: SectionKey, dir: -1 | 1) {
    const i = shownOrder.indexOf(k), j = i + dir;
    if (j < 0 || j >= shownOrder.length) return;
    const next = [...shownOrder]; [next[i], next[j]] = [next[j], next[i]];
    const full = hasItin ? next : [...next, ...order.filter((k) => !next.includes(k))];
    setLocalOrder(full); saveOrder(full);
  }
  async function saveOrder(next: SectionKey[]) {
    const { data } = await supabase.from("destinations").select("day_titles").eq("id", d.id).single();
    await supabase.from("destinations").update({ day_titles: { ...((data?.day_titles as object) ?? {}), _sections: next } }).eq("id", d.id);
  }
  return (
    <div className={embedded ? "dest-embedded" : "dest-detail"}>
      {embedded ? (
        <div className="embedded-head">
          <small>{[d.status === "termine" ? "Fait" : d.status === "en_cours" ? "En cours" : "À venir"].filter(Boolean).join(" · ")}</small>
          <button className="link-btn" onClick={onEdit}>Modifier {d.name}</button>
        </div>
      ) : (<>
      <div className="dest-hero">
        {cover ? <Photo src={cover} /> : <div className="dest-hero-empty" />}
        <button className="icon-btn hero-btn left" onClick={onBack} aria-label="Retour"><Icon name="back" /></button>
        <button className="btn small hero-btn right" onClick={onEdit}>Modifier</button>
      </div>
      <div className="dest-title-card">
        <p className="eb">{[d.kind === "bretagne" ? d.department : niceCountry(d.country), DEST_KINDS.find((k) => k.id === d.kind)?.label].filter(Boolean).join(" · ")}</p>
        <h1>{d.name}</h1>
      </div>
      </>)}

      <div className={embedded ? "dest-embedded-body" : "page dest-body"}>
        {d.maps_list_url ? (
          <a className="btn primary wide" href={d.maps_list_url} target="_blank" rel="noreferrer"><Icon name="map" size={18} /> Ma liste Google Maps</a>
        ) : (
          <button className="btn ghost wide" onClick={onEdit}><Icon name="map" size={18} /> Relier ma liste Google Maps</button>
        )}
        {hasItin && <OfflineTrip d={d} />}
        {!hasItin && cleanNotes(d.notes) && <p className="dest-notes">{cleanNotes(d.notes)}</p>}

        {shownOrder.map((k, i) => (
          <div key={k} className="dsec">
            {shownOrder.length > 1 && (
              <div className="bloc-arrows dsec-arrows">
                <button aria-label="Monter la rubrique" disabled={i === 0} onClick={() => moveSection(k, -1)}>↑</button>
                <button aria-label="Descendre la rubrique" disabled={i === shownOrder.length - 1} onClick={() => moveSection(k, 1)}>↓</button>
              </div>
            )}
            {k === "itin" && hasItin && <Itinerary d={d} />}
            {k === "feed" && <>
        {showChips && <>
        <div className="section-row"><h3>Blocs</h3><span className="muted">{ordered.length}</span></div>
        <div className="chips wrap bloc-tabs">
          {ordered.map((b, i) => (
            <button key={b.id} className={`chip bloc-chip ${current === b.id ? "on" : ""}`} onClick={() => (current === b.id ? renameBloc(b) : setSel(b.id))} title={b.name}>
              <span>Bloc {i + 1} <small>{posts.filter((p) => p.bloc_id === b.id).length}/9</small></span>
              {chipLabel(b) && <i className="bloc-chip-name">{chipLabel(b)}</i>}
            </button>
          ))}
          {loose.length > 0 && <button className={`chip ${current === "ranger" ? "on" : ""}`} onClick={() => setSel("ranger")}>À ranger <small>{loose.length}</small></button>}
          <button className="chip add-chip" onClick={newBloc} aria-label="Nouveau bloc"><Icon name="plus" size={14} /></button>
        </div>
        </>}

        {currentBloc && (
          <BlocFiche num={ordered.indexOf(currentBloc) + 1} title={chipLabel(currentBloc)} bloc={currentBloc} posts={posts.filter((p) => p.bloc_id === currentBloc.id)} destId={currentBloc.destination_id ?? d.id}
            onOpenPost={onOpenPost} onRename={() => renameBloc(currentBloc)} onDelete={() => deleteBloc(currentBloc)} />
        )}
        {current === "ranger" && (
          <>
            <ul className="post-rows">
              {blocRows.map(({ p }) => (
                <li key={p!.id}>
                  <button onClick={() => onOpenPost(p!)}>
                    <span className="post-thumb"><Photo src={p!.photos[0]} /></span>
                    <span className="post-text"><b>{postName(p!, p!.rubrique || "Post sans bloc")}</b><small>{[p!.rubrique, p!.scheduled_at && shortDate(p!.scheduled_at)].filter(Boolean).join(" · ")}</small></span>
                    <span className={`status-pill s-${p!.status}`}>{statusLabel(p!.status)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {!current && <button className="link-btn" onClick={newBloc}><Icon name="plus" size={16} /> Créer le premier bloc</button>}
        {!showChips && current && <button className="link-btn" onClick={newBloc}><Icon name="plus" size={16} /> Ajouter un bloc à {d.name}</button>}
            </>}
            {k === "trier" && <Vrac destId={d.id} posts={posts} blocs={ordered} onOpenPost={onOpenPost} />}
            {k === "mood" && <MoodBoard destId={d.id} d={d} />}
            {k === "infos" && hasItin && <TripNotes d={d} />}
            {k === "budget" && hasItin && <Budget d={d} />}
            {k === "resa" && hasItin && <Reservations d={d} />}
            {k === "idees" && <>
        <div className="section-row"><h3>Idées</h3><span className="muted">{ideas.length}</span></div>
        {ideas.length === 0 ? <p className="hint">Ajoutez des idées depuis l'onglet Idées.</p> : (
          <ul className="idea-rows">{ideas.map((i) => <li key={i.id}><b>{i.text}</b>{(i.rubrique || i.format) && <small>{[i.rubrique, i.format].filter(Boolean).join(" · ")}</small>}{i.source_url && <a className="link-btn" href={i.source_url} target="_blank" rel="noreferrer">Voir l'original ↗</a>}</li>)}</ul>
        )}
            </>}
            {k === "collabs" && <>
        <div className="section-row"><h3>Collaborations</h3><span className="muted">{collabs.length}</span></div>
        <ul className="collab-rows">{collabs.map((c) => <CollabRow key={c.id} c={c} />)}</ul>
        <div className="inline-add">
          <input value={partner} onChange={(e) => setPartner(e.target.value)} placeholder="Hôtel, restaurant, office de tourisme…" onKeyDown={(e) => e.key === "Enter" && addCollab()} />
          <button className="btn small" onClick={addCollab} disabled={!partner.trim()}>Ajouter</button>
        </div>
            </>}
          </div>
        ))}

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
type SectionKey = "infos" | "itin" | "resa" | "budget" | "feed" | "trier" | "mood" | "idees" | "collabs";
const SECTION_KEYS: SectionKey[] = ["infos", "itin", "resa", "budget", "feed", "trier", "mood", "idees", "collabs"];
export function cleanNotes(notes: string | null): string {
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
  const offline = useOfflineTrips().has(d.id);
  return (
    <button className="dest-tile" onClick={onOpen}>
      <span className="dest-tile-cover">{d.cover_url ? <Photo src={d.cover_url} /> : <span className="dest-tile-empty"><Icon name="pin" size={22} /></span>}
        {offline && <i className="dest-offline" title="Disponible hors connexion"><Icon name="download" size={12} /> hors ligne</i>}</span>
      <span className="dest-tile-text">
        <b>{d.name}</b>
        <small>{[sub && sub === sub.toUpperCase() ? sub.charAt(0) + sub.slice(1).toLowerCase() : sub, se, d.kind === "bretagne" ? status : null].filter(Boolean).join(" · ")}</small>
        {dates && <small>{dates}{du ? ` · ${du} j` : ""}</small>}
      </span>
    </button>
  );
}


/** Fiche d'un bloc : dates de publication, notes, grille 3×3 de ses posts (cases vides numérotées). */
function BlocFiche({ num, title, bloc, posts, destId, onOpenPost, onRename, onDelete }: {
  num: number; title: string; bloc: Bloc; posts: Post[]; destId: string; onOpenPost: (p: Partial<Post>) => void; onRename: () => void; onDelete: () => void;
}) {
  const [notes, setNotes] = useState(bloc.notes ?? "");
  useEffect(() => { setNotes(bloc.notes ?? ""); }, [bloc.id, bloc.notes]);
  const live = posts.filter((p) => p.status !== "publie");
  const cells = layoutBloc(live).cells;
  const dates = posts.map((p) => p.scheduled_at).filter((x): x is string => !!x).sort();
  const fmt = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
  const range = dates.length ? (dates.length === 1 || fmt(dates[0]) === fmt(dates[dates.length - 1]) ? fmt(dates[0]) : `${fmt(dates[0])} → ${fmt(dates[dates.length - 1])}`) : null;
  const undated = live.filter((p) => !p.scheduled_at).length;
  // Glisser une case (maintien 0,4 s) : sur une case vide = déplacer, sur une case prise = échanger, sur « À trier » = renvoyer les photos
  const [drag, setDrag] = useState<{ id: string; over: string | null; x: number; y: number } | null>(null);
  const press = useRef<{ id: string; x: number; y: number; timer: number } | null>(null);
  const justDropped = useRef(false);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  async function moveTo(id: string, over: string) {
    if (!live.some((p) => p.id === id)) return;
    if (over === "trier") {
      const { error: e1 } = await supabase.from("vrac_photos").update({ post_id: null }).eq("post_id", id);
      if (e1) { alert("Les photos n'ont pas pu revenir dans « À trier ». Réessayez."); return; }
      const { error: e2 } = await supabase.from("posts").update({ photos: [] }).eq("id", id);
      if (e2) alert("Le carrousel n'a pas pu être vidé. Réessayez.");
      return;
    }
    if (!over.startsWith("cell:")) return;
    const d = Number(over.slice(5));
    const here = cells.findIndex((c) => c?.id === id);
    const other = cells[d];
    if (d === here || other?.id === id) return;
    if (other && here < 0) return; // pas d'échange possible si le post n'est pas dans la grille
    await supabase.from("posts").update({ position: 9 - d }).eq("id", id);
    if (other) await supabase.from("posts").update({ position: 9 - here }).eq("id", other.id);
  }
  useEffect(() => {
    if (!drag) return;
    const keyAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-key]")?.dataset.key ?? null;
    const move = (e: PointerEvent) => { const k = keyAt(e.clientX, e.clientY); setDrag((x) => (x ? { ...x, x: e.clientX, y: e.clientY, over: k } : x)); };
    const up = () => {
      const x = dragRef.current;
      setDrag(null);
      justDropped.current = true;
      setTimeout(() => { justDropped.current = false; }, 400);
      if (x?.over && x.over !== x.id) moveTo(x.id, x.over);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    // Sur iPhone, la page ne doit pas défiler pendant le glissement
    const block = (e: TouchEvent) => e.preventDefault();
    document.addEventListener("touchmove", block, { passive: false });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.removeEventListener("touchmove", block);
    };
  }, [!!drag]);
  const pressProps = (id: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      const x = e.clientX, y = e.clientY;
      press.current = { id, x, y, timer: window.setTimeout(() => { press.current = null; try { navigator.vibrate?.(15); } catch { /* rien */ } setDrag({ id, over: null, x, y }); }, 380) };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const pr = press.current;
      if (pr && Math.hypot(e.clientX - pr.x, e.clientY - pr.y) > 10) { clearTimeout(pr.timer); press.current = null; }
    },
    onPointerUp: () => { if (press.current) { clearTimeout(press.current.timer); press.current = null; } },
    onPointerCancel: () => { if (press.current) { clearTimeout(press.current.timer); press.current = null; } },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });
  return (
    <section className="bloc-fiche">
      <header>
        <div>
          <span className="bloc-num">Bloc {num}</span>
          {title && <b>{title}</b>}
          <small>{live.length}/9 posts{range ? ` · ${range}` : " · pas encore daté"}{range && undated ? ` · ${undated} sans date` : ""}</small>
        </div>
      </header>
      <textarea className="bloc-notes" rows={2} value={notes} placeholder="Notes du bloc : l'idée, l'ambiance, le fil conducteur…"
        onChange={(e) => setNotes(e.target.value)}
        onBlur={() => { if (notes !== (bloc.notes ?? "")) supabase.from("blocs").update({ notes: notes.trim() || null }).eq("id", bloc.id).then(() => undefined); }} />
      {drag && (() => { const dp = live.find((p) => p.id === drag.id); return dp ? <div className="drag-ghost" style={{ left: drag.x, top: drag.y }}><Photo src={dp.photos[0]} label={dp.slot_label || dp.title || "Post"} /></div> : null; })()}
      {drag && <div data-key="trier" className={`feed-drop-trier ${drag.over === "trier" ? "over" : ""}`}>Déposer ici : renvoyer les photos dans « À trier »</div>}
      <div className="bloc-nine fiche-grid">
        {cells.slice(0, 9).map((p, d) => p ? (
          <button key={p.id} data-key={`cell:${d}`} className={`nine-cell ${drag?.over === `cell:${d}` ? "over" : ""} ${drag?.id === p.id ? "lifted" : ""}`} {...pressProps(p.id)} onClick={() => { if (!justDropped.current) onOpenPost(p); }}>
            <Photo thumb={!!p.photos[0]} src={p.photos[0]} label={p.slot_label || p.title || ""} />
            {p.scheduled_at && <b className="feed-date">{shortDate(p.scheduled_at)}</b>}
          </button>
        ) : (
          <button key={`e${d}`} data-key={`cell:${d}`} className={`nine-cell empty add ${drag?.over === `cell:${d}` ? "over" : ""}`} aria-label={`Ajouter Bloc ${num} – Post ${d + 1}`}
            onClick={() => onOpenPost({ bloc_id: bloc.id, destination_id: destId, position: 9 - d, slot_label: `Bloc ${num} – Post ${d + 1}` })}>
            <Icon name="plus" size={16} /><small>{d + 1}</small>
          </button>
        ))}
      </div>
      <div className="bloc-actions">
        <button className="link-btn" onClick={onRename}>Renommer le bloc</button>
        <button className="link-btn" onClick={onDelete}>Supprimer le bloc</button>
      </div>
    </section>
  );
}

/** Fiche « département » (Ille-et-Vilaine…) : une destination qui porte le nom de son département. */
function isDepDest(d: Destination) { return d.kind === "bretagne" && !!d.department && d.name === d.department; }

/** Nom lisible d'un bloc : sans le nom de la destination devant ni « bloc 01 » derrière (vide s'il ne reste rien). */
function blocTitle(name: string, destName: string) {
  let t = name.replace(/\s*bloc\s*\d+\s*$/i, "").trim();
  if (t.toLowerCase() === destName.toLowerCase()) t = "";
  else if (t.toLowerCase().startsWith(destName.toLowerCase() + " ")) t = t.slice(destName.length).trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
}

function niceCountry(s: string | null) { return s && s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s; }

/** Ordre d'affichage dans « Toutes » : voyages, puis escapades & découvertes, puis Bretagne. */
const KIND_RANK: Record<string, number> = { voyage: 0, escapade: 1, bretagne: 2 };
