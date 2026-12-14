import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useTableChange } from "./useStudio";
import { Icon } from "../components/Icon";
import { deletePhoto, photoFile, savePhoto } from "./localPhotos";
import { Photo } from "./Photo";
import { layoutBloc } from "./Feed";
import { useLongPressDrag } from "./useLongPressDrag";
import type { Bloc, Post } from "./model";

type V = { id: string; ref: string };
type Target = { p: Post; label: string };

/**
 * Vrac d'une destination : toutes les photos à poster, ajoutées d'un coup sans trier.
 * On les glisse ensuite derrière la couverture des posts du feed (une photo = un seul post) :
 * appui long + glisser sur un post, ou toucher les photos puis toucher le post.
 */
export function Vrac({ destId, posts, blocs, onOpenPost }: {
  destId: string; posts: Post[]; blocs: Bloc[]; onOpenPost: (p: Partial<Post>) => void;
}) {
  const [items, setItems] = useState<V[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(0);
  const [sel, setSel] = useState<string[]>([]);
  const [undo, setUndo] = useState<{ postId: string; prev: string[]; refs: string[]; label: string } | null>(null);
  const [zoom, setZoom] = useState<V | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("vrac_photos").select("id,ref").eq("destination_id", destId).order("created_at", { ascending: true });
    setMissing(Boolean(error));
    setItems((data as V[]) ?? []);
  }, [destId]);
  useTableChange(["vrac_photos"], load);
  useEffect(() => { load(); setSel([]); setUndo(null); }, [load]);

  // Posts du feed de la destination, dans l'ordre des blocs (n°1 → n°9), puis ceux « à ranger »
  const targets = useMemo<Target[]>(() => {
    const out: Target[] = [];
    const live = posts.filter((p) => p.status !== "publie");
    const ordered = [...blocs].sort((a, b) => a.created_at.localeCompare(b.created_at));
    ordered.forEach((b, i) => {
      const { cells, num } = layoutBloc(live.filter((p) => p.bloc_id === b.id));
      [...cells].reverse().forEach((p) => { if (p) out.push({ p, label: `Bloc ${i + 1} · n°${num.get(p.id) || "–"}` }); });
    });
    live.filter((p) => !p.bloc_id || !blocs.some((b) => b.id === p.bloc_id)).forEach((p) => out.push({ p, label: "À ranger" }));
    return out;
  }, [posts, blocs]);

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setBusy(files.length);
    for (const f of Array.from(files)) {
      try {
        const ref = await savePhoto(f);
        await supabase.from("vrac_photos").insert({ destination_id: destId, ref });
      } catch { /* photo ignorée */ }
      setBusy((n) => n - 1);
    }
    load();
  }

  async function send(ids: string[], t: Target) {
    const rows = ids.map((id) => (items ?? []).find((i) => i.id === id)).filter((x): x is V => !!x);
    if (!rows.length) return;
    const prev = t.p.photos ?? [];
    const next = [...prev, ...rows.map((r) => r.ref)];
    const patch: Partial<Post> = { photos: next };
    if (t.p.format === "photo" && next.length > 1) patch.format = "carrousel";
    const { error } = await supabase.from("posts").update(patch).eq("id", t.p.id);
    if (error) { alert("Les photos n'ont pas pu être ajoutées au post. Réessayez."); return; }
    await supabase.from("vrac_photos").delete().in("id", rows.map((r) => r.id));
    setItems((x) => (x ?? []).filter((i) => !ids.includes(i.id)));
    setSel([]);
    setUndo({ postId: t.p.id, prev, refs: rows.map((r) => r.ref), label: t.p.slot_label || t.p.title || t.label });
  }

  async function cancelLast() {
    if (!undo) return;
    const u = undo; setUndo(null);
    const cur = posts.find((p) => p.id === u.postId)?.photos ?? [];
    await supabase.from("posts").update({ photos: cur.filter((r) => !u.refs.includes(r)) }).eq("id", u.postId);
    await supabase.from("vrac_photos").insert(u.refs.map((ref) => ({ destination_id: destId, ref })));
    load();
  }

  async function removeSelected() {
    const rows = (items ?? []).filter((i) => sel.includes(i.id));
    if (!rows.length || !confirm(`Supprimer ${rows.length > 1 ? `ces ${rows.length} photos` : "cette photo"} de « À trier » ? Les originaux restent dans votre téléphone.`)) return;
    await supabase.from("vrac_photos").delete().in("id", rows.map((r) => r.id));
    for (const r of rows) await deletePhoto(r.ref);
    setItems((x) => (x ?? []).filter((i) => !sel.includes(i.id)));
    setSel([]);
  }

  const { drag, handlers, wasDrag } = useLongPressDrag((id, target) => {
    const t = targets.find((x) => x.p.id === target);
    if (t) send(sel.includes(id) ? sel : [id], t);
  });
  const [newCar, setNewCar] = useState(false);
  // Pour chaque bloc : la première case libre (le prochain post à publier)
  const freeSlots = useMemo(() => [...blocs].sort((a, b) => a.created_at.localeCompare(b.created_at)).map((b, i) => {
    const { cells } = layoutBloc(posts.filter((p) => p.bloc_id === b.id));
    let position: number | null = null;
    for (let pos = 1; pos <= 9; pos++) if (!cells[9 - pos]) { position = pos; break; }
    return { bloc: b, index: i + 1, label: b.name, position };
  }), [blocs, posts]);
  async function createCarousel(blocId: string | null, position: number | null) {
    const rows = sel.map((id) => (items ?? []).find((i) => i.id === id)).filter((x): x is V => !!x);
    if (!rows.length) return;
    const { data, error } = await supabase.from("posts").insert({
      destination_id: destId, bloc_id: blocId, position: position ?? Date.now() / 1000,
      photos: rows.map((r) => r.ref), format: rows.length > 1 ? "carrousel" : "photo", status: "a_preparer",
    }).select("*").single();
    if (error) { alert("Le carrousel n'a pas pu être créé. Réessayez."); return; }
    await supabase.from("vrac_photos").delete().in("id", rows.map((r) => r.id));
    setItems((x) => (x ?? []).filter((i) => !sel.includes(i.id)));
    setSel([]); setNewCar(false);
    if (data) onOpenPost(data as Post);
  }
  // Retouche : la photo part vers Lightroom ou Photos (menu Partager), puis la version retouchée prend sa place, sans doublon
  const [working, setWorking] = useState(false);
  const [tip, setTip] = useState<string | null>(null);
  async function retouch(v: V) {
    setWorking(true);
    const f = await photoFile(v.ref, `a-trier-${v.id.slice(0, 6)}`);
    setWorking(false);
    if (!f) { setTip("Photo indisponible pour le moment (pas de connexion ?)."); return; }
    try {
      if (navigator.canShare?.({ files: [f] })) {
        await navigator.share({ files: [f] });
        setTip("Retouchez-la dans Lightroom ou Photos, puis touchez « Remplacer par la retouche » et choisissez la version retouchée.");
        return;
      }
    } catch { return; /* partage annulé */ }
    const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
    setTip("Photo téléchargée : ouvrez-la dans Lightroom ou Photos, puis « Remplacer par la retouche ».");
  }
  async function replace(v: V, file: File) {
    setWorking(true);
    try {
      const ref = await savePhoto(file);
      const { error } = await supabase.from("vrac_photos").update({ ref }).eq("id", v.id);
      if (error) throw error;
      await deletePhoto(v.ref);
      setItems((x) => (x ?? []).map((i) => (i.id === v.id ? { ...i, ref } : i)));
      setZoom({ ...v, ref }); setTip("Retouche enregistrée : elle remplace l'ancienne version.");
    } catch { setTip("La retouche n'a pas pu être enregistrée. Réessayez."); }
    setWorking(false);
  }
  useEffect(() => { if (!zoom) setTip(null); }, [zoom]);
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const dragItem = drag ? (items ?? []).find((i) => i.id === drag.id) : null;
  const n = items?.length ?? 0;

  return (
    <>
      <div className="section-row">
        <h3>À trier</h3>
        <label className="link-btn mood-add">
          {busy > 0 ? `${busy} en cours…` : <><Icon name="plus" size={16} /> Photos</>}
          <input type="file" accept="image/*" multiple hidden disabled={missing} onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
        </label>
      </div>
      {missing && <p className="hint">« À trier » n'est pas encore activé : lancez le fichier A_LANCER.sql dans Supabase (SQL Editor).</p>}
      {!missing && items && n === 0 && !undo && (
        <p className="hint">Mettez ici d'un coup toutes les photos que vous voulez poster, sans trier. Vous les glisserez ensuite derrière la couverture de chaque post.</p>
      )}

      {!missing && (n > 0 || undo) && (
        <div className="vrac">
          <div className={`vrac-posts ${sel.length || drag ? "armed" : ""}`}>
            <p className="vrac-help">
              {targets.length === 0 ? "Créez d'abord les posts de votre feed dans le bloc, puis glissez les photos derrière."
                : sel.length ? `${sel.length} photo${sel.length > 1 ? "s" : ""} : touchez le post où ${sel.length > 1 ? "les" : "la"} mettre`
                : drag ? "Lâchez sur un post" : `${n} à trier · touchez des photos, ou appui long et glissez sur un post`}
            </p>
            {!sel.length && !drag && n > 1 && <button className="link-btn vrac-all" onClick={() => setSel((items ?? []).map((i) => i.id))}>Tout sélectionner</button>}
            <div className="vrac-strip">
              {targets.map((t) => (
                <button key={t.p.id} data-drop={t.p.id} className={`vrac-post ${drag?.over === t.p.id ? "over" : ""}`}
                  onClick={() => (sel.length ? send(sel, t) : onOpenPost(t.p))}>
                  <span className="vrac-cover">{t.p.photos[0] ? <Photo src={t.p.photos[0]} /> : <small>Couverture</small>}</span>
                  <b>{t.p.slot_label || t.p.title || t.label}</b>
                  <small>{t.label} · {t.p.photos.length} photo{t.p.photos.length > 1 ? "s" : ""}</small>
                </button>
              ))}
            </div>
          </div>

          {undo && (
            <div className="vrac-undo">
              <span>{undo.refs.length > 1 ? `${undo.refs.length} photos ajoutées` : "Photo ajoutée"} à « {undo.label} »</span>
              <button className="link-btn" onClick={cancelLast}>Annuler</button>
            </div>
          )}

          {n > 0 && (
            <div className="vrac-grid">
              {(items ?? []).map((v) => {
                const k = sel.indexOf(v.id);
                return (
                  <button key={v.id} className={`vrac-item ${k >= 0 ? "on" : ""} ${drag?.id === v.id ? "lifted" : ""}`}
                    {...handlers(v.id)} onClick={() => { if (!wasDrag()) toggle(v.id); }}>
                    <Photo src={v.ref} />
                    {k >= 0 && <span className="vrac-n">{k + 1}</span>}
                    <span className="vrac-open" role="button" aria-label="Ouvrir la photo" onClick={(e) => { e.stopPropagation(); setZoom(v); }} onPointerDown={(e) => e.stopPropagation()}>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" /></svg>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {sel.length > 0 && (
            <div className="vrac-bar">
              <button className="link-btn" onClick={() => setSel(sel.length === n ? [] : (items ?? []).map((i) => i.id))}>{sel.length === n ? "Tout désélectionner" : "Tout sélectionner"}</button>
              {sel.length === 1 && <button className="link-btn" onClick={() => setZoom((items ?? []).find((i) => i.id === sel[0]) ?? null)}>Voir en grand</button>}
              <button className="link-btn" onClick={() => setNewCar(true)}>Nouveau carrousel</button>
              <button className="link-btn vrac-del" onClick={removeSelected}><Icon name="trash" size={15} /> Supprimer</button>
            </div>
          )}
        </div>
      )}

      {dragItem && drag && (
        <div className="vrac-ghost" style={{ left: drag.x, top: drag.y }}>
          <Photo src={dragItem.ref} />
          {sel.includes(dragItem.id) && sel.length > 1 && <span className="vrac-n">{sel.length}</span>}
        </div>
      )}
      {newCar && (
        <div className="modal-backdrop" onClick={() => setNewCar(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Nouveau carrousel</h2>
            <p className="hint">{sel.length} photo{sel.length > 1 ? "s" : ""}, dans l'ordre où vous les avez touchées. Où le placer ?</p>
            <div className="vrac-dest">
              {freeSlots.map((f) => (
                <button key={f.bloc.id} className="btn ghost" disabled={f.position == null} onClick={() => createCarousel(f.bloc.id, f.position)}>
                  Bloc {f.index}{f.label ? ` · ${f.label}` : ""}<small>{f.position == null ? "complet" : `case libre : Post ${10 - f.position}`}</small>
                </button>
              ))}
              <button className="btn ghost" onClick={() => createCarousel(null, null)}>À ranger plus tard<small>sans case pour l'instant</small></button>
            </div>
            <div className="actions"><span className="grow" /><button className="btn ghost" onClick={() => setNewCar(false)}>Annuler</button></div>
          </div>
        </div>
      )}
      {zoom && (
        <div className="mood-zoom" onClick={() => setZoom(null)}>
          <Photo src={zoom.ref} />
          <div className="mood-zoom-bar vrac-edit-bar" onClick={(e) => e.stopPropagation()}>
            <button className="btn ghost" onClick={() => retouch(zoom)} disabled={working}>Retoucher dans…</button>
            <label className="btn ghost">{working ? "…" : "Remplacer par la retouche"}<input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) replace(zoom, f); e.target.value = ""; }} /></label>
          </div>
          {tip && <p className="vrac-edit-tip" onClick={(e) => e.stopPropagation()}>{tip}</p>}
        </div>
      )}
    </>
  );
}
