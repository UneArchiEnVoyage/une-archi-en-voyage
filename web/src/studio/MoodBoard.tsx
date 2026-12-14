import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useTableChange } from "./useStudio";
import { Icon } from "../components/Icon";
import { deletePhoto, savePhoto } from "./localPhotos";
import { Photo } from "./Photo";
import { geocode } from "./Itinerary";
import { useLongPressDrag } from "./useLongPressDrag";
import { PlaceLink, PlaceUses } from "./PlaceLink";
import type { Destination } from "./model";

export type MoodCat = { id: string; name: string; position: number };
export type Mood = {
  id: string; ref: string; caption?: string | null; title?: string | null; category_id?: string | null; photos?: string[] | null;
  place_name?: string | null; address?: string | null; lat?: number | null; lng?: number | null; source_url?: string | null;
  credit?: string | null; shot?: string | null; angle?: string | null; best_time?: string | null; weather?: string | null;
  stop_id?: string | null; place_id?: string | null;
  category_ids?: string[] | null; tile_size?: "s" | "m" | "l" | "xl" | null; frame?: "carre" | "portrait" | "paysage" | null;
  focal_x?: number | null; focal_y?: number | null; framing?: string | null; video_idea?: string | null; movement?: string | null;
  reel_concept?: string | null; lieux?: string[] | null; notes?: string | null; position?: number | null; created_at?: string;
};
const catsOf = (m: Mood) => (m.category_ids?.length ? m.category_ids : m.category_id ? [m.category_id] : []);

/* Mosaïque : tailles et cadres variés (indépendants du format de la photo) */
type Size = "s" | "m" | "l" | "xl"; type Frame = "carre" | "portrait" | "paysage";
const AUTO: [Size, Frame][] = [["m", "portrait"], ["s", "carre"], ["s", "carre"], ["s", "portrait"], ["s", "portrait"], ["xl", "paysage"], ["m", "carre"], ["s", "paysage"], ["s", "paysage"]];
const COLS: Record<Size, number> = { s: 1, m: 2, l: 3, xl: 4 };
function tileSpan(m: Mood, i: number) {
  const [as, af] = AUTO[i % AUTO.length];
  const size = (m.tile_size ?? as) as Size, frame = (m.frame ?? af) as Frame;
  const c = COLS[size];
  const r = frame === "carre" ? c * 2 : frame === "portrait" ? Math.round(c * 2.5) : Math.max(1, c);
  return { gridColumn: `span ${c}`, gridRow: `span ${r}` };
}
type StopLite = { id: string; title: string; day: number; plan: string };

const FIELDS: { k: keyof Mood; label: string; ph: string; long?: boolean }[] = [
  { k: "place_name", label: "Lieu", ph: "Bibliothèque d'Asplund" },
  { k: "address", label: "Adresse", ph: "Sveavägen 73, Stockholm" },
  { k: "caption", label: "Description", ph: "Ce qui vous a plu dans cette image", long: true },
  { k: "shot", label: "Idée photo", ph: "Cadrer la voûte en symétrie, puis contre-plongée", long: true },
  { k: "framing", label: "Cadrage", ph: "Vertical, sujet au centre, beaucoup d'air en haut" },
  { k: "angle", label: "Angles de vue", ph: "Symétrie centrale, grand-angle, personnage en bas du cadre" },
  { k: "video_idea", label: "Idée de plan vidéo", ph: "Avancer sous la voûte", long: true },
  { k: "movement", label: "Mouvement", ph: "Du sol vers le plafond, lent" },
  { k: "reel_concept", label: "Concept de reel", ph: "Une station de métro insolite à Stockholm", long: true },
  { k: "best_time", label: "Moment idéal", ph: "Lumière du matin, avant 10h" },
  { k: "weather", label: "Météo idéale", ph: "Ciel couvert, lumière douce" },
  { k: "credit", label: "Crédit photo", ph: "@photographe" },
  { k: "source_url", label: "Source", ph: "https://…" },
  { k: "notes", label: "Notes", ph: "", long: true },
];

/** Mood board d'une destination : galerie par catégories, chaque inspiration a sa fiche. */
export function MoodBoard({ destId, d }: { destId: string; d?: Destination }) {
  const [items, setItems] = useState<Mood[] | null>(null);
  const [cats, setCats] = useState<MoodCat[]>([]);
  const [stops, setStops] = useState<StopLite[]>([]);
  const [filter, setFilter] = useState<string>("all");
  const [busy, setBusy] = useState(0);
  const [open, setOpen] = useState<Mood | null>(null);
  const [managing, setManaging] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("mood_photos").select("*").eq("destination_id", destId).order("created_at", { ascending: false });
    if (error) { const r = await supabase.from("mood_photos").select("id,ref").eq("destination_id", destId); setItems((r.data as Mood[]) ?? []); return; }
    setItems((data as Mood[]) ?? []);
  }, [destId]);
  const loadCats = useCallback(async () => {
    const { data } = await supabase.from("mood_categories").select("id,name,position").order("position");
    setCats((data as MoodCat[]) ?? []);
  }, []);
  const loadStops = useCallback(async () => {
    const { data } = await supabase.from("itinerary_stops").select("id,title,day,plan").eq("destination_id", destId).neq("plan", "reel").order("day").order("position");
    setStops((data as StopLite[]) ?? []);
  }, [destId]);
  useTableChange(["mood_photos"], load);
  useTableChange(["mood_categories"], loadCats);
  useEffect(() => { load(); loadCats(); loadStops(); }, [load, loadCats, loadStops]);
  useEffect(() => { if (open) setOpen((items ?? []).find((m) => m.id === open.id) ?? null); }, [items]); // eslint-disable-line

  const valid = (m: Mood) => catsOf(m).filter((c) => cats.some((x) => x.id === c));
  const ordered = useMemo(() => [...(items ?? [])].sort((a, b) => (a.position ?? 1e15) - (b.position ?? 1e15) || String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))), [items]);
  const shown = useMemo(() => ordered.filter((m) => filter === "all" || (filter === "none" ? !valid(m).length : catsOf(m).includes(filter))), [ordered, filter, cats]); // eslint-disable-line
  const n = (id: string) => (items ?? []).filter((m) => (id === "none" ? !valid(m).length : catsOf(m).includes(id))).length;
  // Réorganiser : appui long sur une vignette, puis la lâcher sur une autre (elle se place avant)
  const { drag, handlers, wasDrag } = useLongPressDrag(async (id, target) => {
    if (!target.startsWith("mood:")) return;
    const to = target.slice(5); if (to === id) return;
    const list = ordered.filter((m) => m.id !== id);
    const at = list.findIndex((m) => m.id === to);
    const moving = ordered.find((m) => m.id === id); if (!moving || at < 0) return;
    list.splice(at, 0, moving);
    const next = list.map((m, i) => ({ ...m, position: i + 1 }));
    setItems(next);
    await Promise.all(next.filter((m) => ordered.find((o) => o.id === m.id)?.position !== m.position).map((m) => supabase.from("mood_photos").update({ position: m.position }).eq("id", m.id)));
  });

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setBusy(files.length);
    for (const f of Array.from(files)) {
      try {
        const ref = await savePhoto(f);
        const c = filter !== "all" && filter !== "none" ? filter : null;
        await supabase.from("mood_photos").insert({ destination_id: destId, ref, category_id: c, category_ids: c ? [c] : [] });
      } catch { /* ignorée */ }
      setBusy((x) => x - 1);
    }
    load();
  }

  return (
    <>
      <div className="section-row">
        <h3>Mood board</h3>
        <label className="link-btn mood-add">
          {busy > 0 ? `${busy} en cours…` : <><Icon name="plus" size={16} /> Photos</>}
          <input type="file" accept="image/*" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
        </label>
      </div>

      <div className="mb-cats">
        <button className={filter === "all" ? "on" : ""} onClick={() => setFilter("all")}>Tout <small>{items?.length ?? 0}</small></button>
        {cats.map((c) => <button key={c.id} className={filter === c.id ? "on" : ""} onClick={() => setFilter(c.id)}>{c.name} <small>{n(c.id)}</small></button>)}
        {n("none") > 0 && cats.length > 0 && <button className={filter === "none" ? "on" : ""} onClick={() => setFilter("none")}>Sans catégorie <small>{n("none")}</small></button>}
        <button className="mb-cats-edit" onClick={() => setManaging(true)} aria-label="Gérer les catégories"><Icon name="settings" size={15} /></button>
      </div>

      {items && shown.length === 0 && (
        <p className="hint">{items.length === 0 ? "Ajoutez vos inspirations : architecture, points de vue, ambiances, idées de reels…" : "Aucune inspiration dans cette catégorie. « + Photos » les y ajoute directement."}</p>
      )}
      {shown.length > 0 && (
        <div className="mb-mosaic">
          {shown.map((m, i) => (
            <button key={m.id} className={`mb-t ${drag?.id === m.id ? "lifted" : ""} ${drag?.over === `mood:${m.id}` && drag.id !== m.id ? "over" : ""}`}
              style={{ ...tileSpan(m, i), ["--fx" as string]: `${(m.focal_x ?? 0.5) * 100}%`, ["--fy" as string]: `${(m.focal_y ?? 0.5) * 100}%` }}
              data-drop={`mood:${m.id}`} {...handlers(m.id)} onClick={() => { if (!wasDrag()) setOpen(m); }}>
              <Photo src={m.ref} thumb />
              {(m.video_idea || m.reel_concept) && <span className="mb-t-v" aria-label="Idée vidéo">▶</span>}
              {(m.photos?.length ?? 0) > 0 && <span className="mb-tile-n">{(m.photos?.length ?? 0) + 1}</span>}
            </button>
          ))}
        </div>
      )}

      {open && <MoodSheet m={open} d={d} cats={cats} stops={stops} onClose={() => setOpen(null)} onChanged={load} />}
      {managing && <CategoryManager cats={cats} onClose={() => setManaging(false)} onChanged={loadCats} />}
    </>
  );
}

/** Fiche d'une inspiration : les informations s'affichent à l'ouverture, « Modifier » pour les compléter. */
function MoodSheet({ m, d, cats, stops, onClose, onChanged }: { m: Mood; d?: Destination; cats: MoodCat[]; stops: StopLite[]; onClose: () => void; onChanged: () => void }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState<Mood>(m);
  const [idx, setIdx] = useState(0);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (!edit) setV(m); }, [m, edit]);
  const pics = [m.ref, ...(m.photos ?? [])];
  const mcats = cats.filter((c) => catsOf(m).includes(c.id));
  const stop = stops.find((s) => s.id === m.stop_id);
  const filled = FIELDS.filter((f) => m[f.k]);

  async function save() {
    setSaving(true);
    const patch: Partial<Mood> = {};
    for (const f of FIELDS) patch[f.k] = ((v[f.k] as string | null | undefined)?.toString().trim() || null) as never;
    patch.title = v.title?.trim() || null;
    const ids = catsOf(v);
    patch.category_ids = ids; patch.category_id = ids[0] ?? null;
    patch.lieux = (v.lieux ?? []).map((x) => x.trim()).filter(Boolean);
    Object.assign(patch, { tile_size: v.tile_size ?? null, frame: v.frame ?? null, focal_x: v.focal_x ?? 0.5, focal_y: v.focal_y ?? 0.5 });
    patch.stop_id = v.stop_id || null;
    patch.place_id = v.place_id || null;
    if (patch.place_id && v.lat != null) Object.assign(patch, { lat: v.lat, lng: v.lng });
    else if ((patch.address || patch.place_name) && (patch.address !== m.address || patch.place_name !== m.place_name || m.lat == null)) {
      const pos = await geocode(String(patch.address || patch.place_name));
      Object.assign(patch, pos ?? { lat: null, lng: null });
    }
    await supabase.from("mood_photos").update(patch).eq("id", m.id);
    setSaving(false); setEdit(false); onChanged();
  }
  async function addPics(files: FileList | null) {
    if (!files?.length) return;
    const refs: string[] = [];
    for (const f of Array.from(files)) { try { refs.push(await savePhoto(f)); } catch { /* ignorée */ } }
    await supabase.from("mood_photos").update({ photos: [...(m.photos ?? []), ...refs] }).eq("id", m.id);
    onChanged();
  }
  async function removePic(i: number) {
    if (!confirm("Retirer cette photo de l'inspiration ?")) return;
    if (i === 0) {
      const rest = m.photos ?? [];
      if (!rest.length) return remove();
      await supabase.from("mood_photos").update({ ref: rest[0], photos: rest.slice(1) }).eq("id", m.id);
    } else {
      await supabase.from("mood_photos").update({ photos: (m.photos ?? []).filter((_, j) => j !== i - 1) }).eq("id", m.id);
    }
    await deletePhoto(pics[i]); setIdx(0); onChanged();
  }
  async function remove() {
    if (!confirm("Supprimer cette inspiration et ses photos ?")) return;
    await supabase.from("mood_photos").delete().eq("id", m.id);
    for (const r of pics) await deletePhoto(r);
    onClose(); onChanged();
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal mb-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="mb-pics">
          <div className="mb-pic"><Photo src={pics[Math.min(idx, pics.length - 1)]} /></div>
          {pics.length > 1 && <div className="mb-dots">{pics.map((_, i) => <button key={i} className={i === idx ? "on" : ""} onClick={() => setIdx(i)} aria-label={`Photo ${i + 1}`} />)}</div>}
        </div>

        {!edit ? (
          <>
            <div className="mb-head">
              {mcats.length > 0 && <p className="mb-eb">{mcats.map((c) => c.name).join(" · ")}</p>}
              <h2>{m.title || m.place_name || "Inspiration"}</h2>
            </div>
            {filled.length === 0 && !stop && !m.lieux?.length && <p className="hint">Touchez « Modifier » pour ajouter le lieu, l'idée de prise de vue, le moment idéal…</p>}
            <dl className="mb-info">
              {filled.map((f) => (
                <div key={f.k}><dt>{f.label}</dt><dd>{f.k === "source_url" ? <a href={String(m[f.k])} target="_blank" rel="noreferrer">{String(m[f.k]).replace(/^https?:\/\/(www\.)?/, "").slice(0, 40)} ↗</a> : String(m[f.k])}</dd></div>
              ))}
              {!!m.lieux?.length && <div><dt>Lieux associés</dt><dd className="mb-lieux">{m.lieux.map((l) => <span key={l}>{l}</span>)}</dd></div>}
              <PlaceUses placeId={m.place_id} self={m.id} />
              {stop && <div><dt>Étape du programme</dt><dd>Jour {stop.day} · {stop.title}{stop.plan === "pluie" ? " (pluie)" : ""}</dd></div>}
            </dl>
            {(m.lat != null || m.address) && <a className="btn ghost small" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(m.lat != null ? `${m.lat},${m.lng}` : String(m.address))}`} target="_blank" rel="noreferrer"><Icon name="pin" size={14} /> Ouvrir dans Maps</a>}
            <div className="actions">
              <button className="link-btn danger-link" onClick={remove}><Icon name="trash" size={15} /> Supprimer</button>
              <span className="grow" />
              <button className="btn ghost" onClick={onClose}>Fermer</button>
              <button className="btn primary" onClick={() => setEdit(true)}>Modifier</button>
            </div>
          </>
        ) : (
          <>
            <div className="mb-pic-tools">
              <label className="btn ghost small">Ajouter des photos<input type="file" accept="image/*" multiple hidden onChange={(e) => { addPics(e.target.files); e.target.value = ""; }} /></label>
              <button className="link-btn danger-link" onClick={() => removePic(idx)}>Retirer cette photo</button>
            </div>
            <label className="field"><span>Titre</span><input value={v.title ?? ""} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="La rotonde d'Asplund" /></label>
            <div className="field"><span>Catégories (plusieurs possibles)</span>
              <div className="mb-chips">
                {cats.map((c) => { const on = catsOf(v).includes(c.id); return (
                  <button key={c.id} type="button" className={on ? "on" : ""} onClick={() => setV({ ...v, category_ids: on ? catsOf(v).filter((x) => x !== c.id) : [...catsOf(v), c.id], category_id: null })}>{c.name}</button>
                ); })}
              </div>
            </div>
            <div className="field"><span>Dans la mosaïque</span>
              <div className="mb-chips">
                {([[null, "Taille auto"], ["s", "Petite"], ["m", "Moyenne"], ["l", "Grande"], ["xl", "Pleine largeur"]] as const).map(([k, l]) => (
                  <button key={l} type="button" className={(v.tile_size ?? null) === k ? "on" : ""} onClick={() => setV({ ...v, tile_size: k })}>{l}</button>
                ))}
              </div>
              <div className="mb-chips">
                {([[null, "Cadre auto"], ["carre", "Carré"], ["portrait", "Portrait"], ["paysage", "Paysage"]] as const).map(([k, l]) => (
                  <button key={l} type="button" className={(v.frame ?? null) === k ? "on" : ""} onClick={() => setV({ ...v, frame: k })}>{l}</button>
                ))}
              </div>
              <small className="hint">Point focal : touchez la photo ci-dessous à l'endroit qui doit rester visible dans la vignette.</small>
              <div className="mb-focal" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setV({ ...v, focal_x: +((e.clientX - r.left) / r.width).toFixed(3), focal_y: +((e.clientY - r.top) / r.height).toFixed(3) }); }}>
                <Photo src={m.ref} />
                <i style={{ left: `${(v.focal_x ?? 0.5) * 100}%`, top: `${(v.focal_y ?? 0.5) * 100}%` }} />
              </div>
            </div>
            <label className="field"><span>Lieux associés (un par ligne)</span>
              <textarea rows={2} value={(v.lieux ?? []).join("\n")} onChange={(e) => setV({ ...v, lieux: e.target.value.split("\n") })} placeholder={"Stadion\nKungsträdgården\nT-Centralen"} />
            </label>
            {FIELDS.map((f) => (
              <label key={f.k} className="field"><span>{f.label}</span>
                {f.long ? <textarea rows={2} value={(v[f.k] as string) ?? ""} onChange={(e) => setV({ ...v, [f.k]: e.target.value })} placeholder={f.ph} />
                  : <input value={(v[f.k] as string) ?? ""} onChange={(e) => setV({ ...v, [f.k]: e.target.value })} placeholder={f.ph} />}
              </label>
            ))}
            {d && <PlaceLink d={d} placeId={v.place_id} name={v.place_name || v.title} address={v.address} lat={v.lat} lng={v.lng}
              onChange={(p) => setV(p ? { ...v, place_id: p.id, place_name: v.place_name || p.name, address: p.address ?? v.address ?? null, lat: p.lat, lng: p.lng } : { ...v, place_id: null })} />}
            <label className="field"><span>Relier à une étape du programme</span>
              <select value={v.stop_id ?? ""} onChange={(e) => setV({ ...v, stop_id: e.target.value || null })}>
                <option value="">Aucune</option>
                {stops.map((s) => <option key={s.id} value={s.id}>Jour {s.day} · {s.title}{s.plan === "pluie" ? " (pluie)" : ""}</option>)}
              </select>
            </label>
            <div className="actions">
              <span className="grow" />
              <button className="btn ghost" onClick={() => { setV(m); setEdit(false); }}>Annuler</button>
              <button className="btn primary" onClick={save} disabled={saving}>{saving ? "…" : "Enregistrer"}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Catégories : ajouter, renommer, réordonner, supprimer (les inspirations restent, sans catégorie). */
function CategoryManager({ cats, onClose, onChanged }: { cats: MoodCat[]; onClose: () => void; onChanged: () => void }) {
  const [name, setName] = useState("");
  async function addCat() {
    if (!name.trim()) return;
    await supabase.from("mood_categories").insert({ name: name.trim(), position: (cats.at(-1)?.position ?? 0) + 1 });
    setName(""); onChanged();
  }
  async function rename(c: MoodCat, v: string) { if (v.trim() && v.trim() !== c.name) { await supabase.from("mood_categories").update({ name: v.trim() }).eq("id", c.id); onChanged(); } }
  async function move(i: number, dir: -1 | 1) {
    const j = i + dir; if (j < 0 || j >= cats.length) return;
    await supabase.from("mood_categories").update({ position: cats[j].position }).eq("id", cats[i].id);
    await supabase.from("mood_categories").update({ position: cats[i].position }).eq("id", cats[j].id);
    onChanged();
  }
  async function del(c: MoodCat) {
    if (!confirm(`Supprimer la catégorie « ${c.name} » ? Ses inspirations sont gardées, sans catégorie.`)) return;
    await supabase.from("mood_categories").delete().eq("id", c.id); onChanged();
  }
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Catégories</h2>
        <p className="hint">Communes à toutes vos destinations.</p>
        <ul className="cat-list">
          {cats.map((c, i) => (
            <li key={c.id}>
              <input defaultValue={c.name} onBlur={(e) => rename(c, e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
              <div className="bloc-arrows">
                <button disabled={i === 0} onClick={() => move(i, -1)} aria-label="Monter">↑</button>
                <button disabled={i === cats.length - 1} onClick={() => move(i, 1)} aria-label="Descendre">↓</button>
              </div>
              <button className="icon-btn" onClick={() => del(c)} aria-label="Supprimer"><Icon name="trash" size={16} /></button>
            </li>
          ))}
        </ul>
        <div className="inline-add">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nouvelle catégorie" onKeyDown={(e) => e.key === "Enter" && addCat()} />
          <button className="btn small" onClick={addCat} disabled={!name.trim()}>Ajouter</button>
        </div>
        <div className="actions"><span className="grow" /><button className="btn primary" onClick={onClose}>Terminé</button></div>
      </div>
    </div>
  );
}
