import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useTableChange } from "./useStudio";
import { Icon } from "../components/Icon";
import { deletePhoto, savePhoto } from "./localPhotos";
import { commitEdit, getClipboard, listPresets, loadBitmap, loadSource, lookOf, PhotoEditor, type Adjust } from "./PhotoEditor";
import { autoLook } from "./autoRetouche";
import { Photo } from "./Photo";
import { layoutBloc } from "./Feed";
import { useLongPressDrag } from "./useLongPressDrag";
import type { Bloc, Post } from "./model";

type V = { id: string; ref: string; bloc_id?: string | null; position?: number | null; created_at?: string };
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
  const [album, setAlbum] = useState<string>("all");

  const load = useCallback(async () => {
    let r = await supabase.from("vrac_photos").select("id,ref,bloc_id,position,created_at").eq("destination_id", destId).order("created_at", { ascending: true });
    if (r.error) r = await supabase.from("vrac_photos").select("id,ref").eq("destination_id", destId).order("created_at", { ascending: true }) as typeof r;
    const { data, error } = r;
    setMissing(Boolean(error));
    setItems((data as V[]) ?? []);
  }, [destId]);
  useTableChange(["vrac_photos"], load);
  useEffect(() => { load(); setSel([]); setUndo(null); }, [load]);

  // Albums de pré-tri : un par bloc (Bloc 1 Jour, Bloc 2 Nuit…) + « Non classées »
  const orderedBlocs = useMemo(() => [...blocs].sort((a, b) => a.created_at.localeCompare(b.created_at)), [blocs]);
  const sorted = useMemo(() => [...(items ?? [])].sort((a, b) => (a.position ?? 1e15) - (b.position ?? 1e15) || String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))), [items]);
  const inAlbum = (v: V, al: string) => al === "all" || (al === "none" ? !v.bloc_id || !blocs.some((b) => b.id === v.bloc_id) : v.bloc_id === al);
  const shown = sorted.filter((v) => inAlbum(v, album));
  const count = (al: string) => sorted.filter((v) => inAlbum(v, al)).length;

  async function moveToAlbum(ids: string[], blocId: string | null) {
    setItems((x) => (x ?? []).map((i) => (ids.includes(i.id) ? { ...i, bloc_id: blocId } : i)));
    await supabase.from("vrac_photos").update({ bloc_id: blocId }).in("id", ids);
    setSel([]);
  }
  // Ordre à la main : les photos glissées se placent juste avant la photo visée
  async function reorder(ids: string[], beforeId: string) {
    if (ids.includes(beforeId)) return;
    const rest = sorted.filter((v) => !ids.includes(v.id));
    const moving = ids.map((id) => sorted.find((v) => v.id === id)).filter((x): x is V => !!x);
    const at = rest.findIndex((v) => v.id === beforeId);
    if (at < 0) return;
    const target = rest[at];
    rest.splice(at, 0, ...moving.map((m) => (album !== "all" && album !== "none" ? { ...m, bloc_id: album } : album === "none" ? m : { ...m, bloc_id: target.bloc_id ?? m.bloc_id })));
    const next = rest.map((v, i) => ({ ...v, position: i + 1 }));
    setItems(next);
    const changed = next.filter((v) => { const o = sorted.find((x) => x.id === v.id); return !o || o.position !== v.position || o.bloc_id !== v.bloc_id; });
    for (const v of changed) await supabase.from("vrac_photos").update({ position: v.position, bloc_id: v.bloc_id ?? null }).eq("id", v.id);
  }

  // Posts du feed de la destination, dans l'ordre des blocs (n°1 → n°9), puis ceux « à ranger »
  const targets = useMemo<Target[]>(() => {
    const out: Target[] = [];
    const live = posts.filter((p) => p.status !== "publie");
    const ordered = [...blocs].sort((a, b) => a.created_at.localeCompare(b.created_at));
    ordered.forEach((b, i) => {
      if (album !== "all" && album !== "none" && b.id !== album) return;
      const { cells, num } = layoutBloc(live.filter((p) => p.bloc_id === b.id));
      [...cells].reverse().forEach((p) => { if (p) out.push({ p, label: `Bloc ${i + 1} · n°${num.get(p.id) || "–"}` }); });
    });
    if (album === "all" || album === "none") live.filter((p) => !p.bloc_id || !blocs.some((b) => b.id === p.bloc_id)).forEach((p) => out.push({ p, label: "À ranger" }));
    return out;
  }, [posts, blocs, album]);

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setBusy(files.length);
    for (const f of Array.from(files)) {
      try {
        const ref = await savePhoto(f);
        await supabase.from("vrac_photos").insert({ destination_id: destId, ref, bloc_id: album !== "all" && album !== "none" ? album : null, position: Date.now() / 1000 });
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
    const ids = sel.includes(id) ? sorted.filter((v) => sel.includes(v.id)).map((v) => v.id) : [id];
    if (target.startsWith("album:")) { const a = target.slice(6); moveToAlbum(ids, a === "none" ? null : a); return; }
    if (target.startsWith("photo:")) { reorder(ids, target.slice(6)); return; }
    const t = targets.find((x) => x.p.id === target);
    if (t) send(ids, t);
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
  // Retouche intégrée, non destructive : la nouvelle version remplace l'ancienne partout, l'original est conservé
  const [retouch, setRetouch] = useState<V | null>(null);
  const [tip, setTip] = useState<string | null>(null);
  const afterRetouch = (v: V, ref: string) => {
    setItems((x) => (x ?? []).map((i) => (i.id === v.id ? { ...i, ref } : i)));
    setZoom((z) => (z && z.id === v.id ? { ...z, ref } : z));
  };
  // Retouche groupée : un preset ou les réglages copiés, appliqués à toutes les photos sélectionnées
  const [batch, setBatch] = useState<{ presets: { id: string; name: string; settings: Partial<Adjust> }[]; running: number | null } | null>(null);
  async function openBatch() { setBatch({ presets: await listPresets(), running: null }); }
  async function runBatch(look: Partial<Adjust> | "auto") {
    const list = sorted.filter((v) => sel.includes(v.id));
    for (let i = 0; i < list.length; i++) {
      setBatch((b) => (b ? { ...b, running: i } : b));
      const v = list[i];
      try {
        const src = await loadSource(v.ref);
        if (!src) continue;
        const l = look === "auto" ? autoLook(await loadBitmap(src.blob, 600)) : look;
        const ref = await commitEdit(v.ref, src.blob, src.edit, { ...src.settings, ...lookOf(l) });
        afterRetouch(v, ref);
      } catch { /* photo suivante */ }
    }
    setBatch(null); setSel([]);
  }
  useEffect(() => { if (!zoom) setTip(null); }, [zoom]);
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const dragItem = drag ? (items ?? []).find((i) => i.id === drag.id) : null;
  const n = items?.length ?? 0;
  const albumName = (b: Bloc, i: number) => { const nm = b.name.replace(/\bbloc\s*0*\d+\b/i, "").replace(/\s{2,}/g, " ").trim(); return nm ? `Bloc ${i + 1} · ${nm}` : `Bloc ${i + 1}`; };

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
            <div className={`vrac-albums ${sel.length || drag ? "armed" : ""}`}>
            {[{ id: "all", label: "Toutes" }, ...orderedBlocs.map((b, i) => ({ id: b.id, label: albumName(b, i) })), { id: "none", label: "Non classées" }].map((a) => (
              <button key={a.id} data-drop={a.id === "all" ? undefined : `album:${a.id}`} className={`${album === a.id ? "on" : ""} ${drag?.over === `album:${a.id}` ? "over" : ""}`}
                onClick={() => (sel.length && a.id !== "all" ? moveToAlbum(sel, a.id === "none" ? null : a.id) : setAlbum(a.id))}>
                {a.label} <small>{count(a.id)}</small>
              </button>
            ))}
          </div>
            <p className="vrac-help">
              {targets.length === 0 ? "Créez d'abord les posts de votre feed dans le bloc, puis glissez les photos derrière."
                : sel.length ? `${sel.length} photo${sel.length > 1 ? "s" : ""} : touchez un album ou un post pour ${sel.length > 1 ? "les" : "la"} y mettre`
                : drag ? "Lâchez sur un album, un post, ou entre deux photos" : `${shown.length} photo${shown.length > 1 ? "s" : ""} · appui long pour glisser vers un album, un post, ou pour changer l'ordre`}
            </p>
            <button className="link-btn vrac-all" style={{ visibility: !sel.length && !drag && shown.length > 1 ? "visible" : "hidden" }} onClick={() => setSel(shown.map((i) => i.id))}>Tout sélectionner</button>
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

          {n > 0 && shown.length === 0 && (
            <div className="vrac-grid">
              <label className="vrac-item vrac-plus" aria-label="Ajouter des photos">
                {busy > 0 ? <small>{busy}…</small> : <><Icon name="plus" size={22} /><small>Ajouter</small></>}
                <input type="file" accept="image/*" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
              </label>
            </div>
          )}
          {shown.length > 0 && (
            <div className="vrac-grid">
              {shown.map((v) => {
                const k = sel.indexOf(v.id);
                return (
                  <button key={v.id} data-drop={`photo:${v.id}`} className={`vrac-item ${k >= 0 ? "on" : ""} ${drag?.id === v.id ? "lifted" : ""} ${drag && drag.over === `photo:${v.id}` && drag.id !== v.id ? "over" : ""}`}
                    {...handlers(v.id)} onClick={() => { if (!wasDrag()) toggle(v.id); }}>
                    <Photo src={v.ref} />
                    {k >= 0 && <span className="vrac-n">{k + 1}</span>}
                    <span className="vrac-open" role="button" aria-label="Ouvrir la photo" onClick={(e) => { e.stopPropagation(); setZoom(v); }} onPointerDown={(e) => e.stopPropagation()}>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" /></svg>
                    </span>
                  </button>
                );
              })}
              <label className="vrac-item vrac-plus" aria-label="Ajouter des photos">
                {busy > 0 ? <small>{busy}…</small> : <><Icon name="plus" size={22} /><small>Ajouter</small></>}
                <input type="file" accept="image/*" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
              </label>
            </div>
          )}

          {sel.length > 0 && (
            <div className="vrac-bar">
              <button className="link-btn" onClick={() => setSel(sel.length >= shown.length ? [] : shown.map((i) => i.id))}>{sel.length >= shown.length ? "Tout désélectionner" : "Tout sélectionner"}</button>
              {sel.length === 1 && <button className="link-btn" onClick={() => setZoom((items ?? []).find((i) => i.id === sel[0]) ?? null)}>Voir en grand</button>}
              <button className="link-btn" onClick={() => setNewCar(true)}>Nouveau carrousel</button>
              <button className="link-btn" onClick={openBatch}>Retoucher</button>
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
      {retouch && <PhotoEditor src={retouch.ref} onDone={(ref) => { afterRetouch(retouch, ref); setTip("Retouche enregistrée (l'original est conservé)."); }} onClose={() => setRetouch(null)} />}
      {batch && (
        <div className="modal-backdrop" onClick={() => batch.running === null && setBatch(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Retoucher {sel.length} photo{sel.length > 1 ? "s" : ""}</h2>
            {batch.running !== null ? <p className="hint">Retouche en cours… {batch.running + 1} / {sel.length}</p> : <>
              <p className="hint">Les mêmes réglages de lumière et de couleur sont appliqués à chaque photo. Les originaux sont conservés.</p>
              <div className="vrac-dest">
                <button className="btn ghost" onClick={() => runBatch("auto")}>✦ Retouche automatique<small>chaque photo est analysée séparément</small></button>
                {getClipboard() && <button className="btn ghost" onClick={() => runBatch(getClipboard()!)}>Coller les réglages copiés<small>depuis la dernière photo copiée</small></button>}
                {batch.presets.map((p) => <button key={p.id} className="btn ghost" onClick={() => runBatch(p.settings)}>{p.name}<small>preset</small></button>)}
                {!getClipboard() && batch.presets.length === 0 && <p className="hint">Pour un preset : ouvrez d'abord une photo, réglez-la, puis « Copier les réglages » ou « Enregistrer en preset » (onglet Presets).</p>}
              </div>
              <div className="actions"><span className="grow" /><button className="btn ghost" onClick={() => setBatch(null)}>Annuler</button></div>
            </>}
          </div>
        </div>
      )}
      {zoom && (
        <div className="mood-zoom" onClick={() => setZoom(null)}>
          <Photo src={zoom.ref} />
          <div className="mood-zoom-bar vrac-edit-bar" onClick={(e) => e.stopPropagation()}>
            <button className="btn primary" onClick={() => setRetouch(zoom)}>✎ Retoucher</button>
          </div>
          {tip && <p className="vrac-edit-tip" onClick={(e) => e.stopPropagation()}>{tip}</p>}
        </div>
      )}
    </>
  );
}
