import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { useTableChange } from "./useStudio";
import { Icon } from "../components/Icon";
import { deletePhoto, savePhoto } from "./localPhotos";
import { commitEdit, getClipboard, listPresets, loadBitmap, loadSource, lookOf, PhotoEditor, type Adjust } from "./PhotoEditor";
import { autoLook } from "./autoRetouche";
import { exifDate } from "./exifDate";
import { Photo } from "./Photo";
import { PhotoViewer } from "./PhotoViewer";
import { layoutBloc } from "./Feed";
import { useLongPressDrag } from "./useLongPressDrag";
import { returnToTrier } from "./vracOrigin";
import type { Bloc, Post } from "./model";

type V = { id: string; ref: string; bloc_id?: string | null; position?: number | null; created_at?: string; post_id?: string | null; taken_at?: string | null; couleur_tri?: "vert" | "orange" | "rouge" | null; commentaire_tri?: string | null; post_suggere_id?: string | null };
type Couleur = "vert" | "orange" | "rouge";
type Target = { p: Post; label: string };
type Undo = { label: string; run: () => Promise<void>; finalize?: () => Promise<void> };
type Section = { id: string; blocId: string | null; label: string };

const NONE = "none";

/**
 * « À trier » d'une destination : toutes les photos à poster, rangées en sections de pré-tri (une par bloc du
 * feed, plus « Non classées »), repliables, dans un ordre entièrement libre.
 * - Toucher une photo : plein écran (glisser pour passer à la suivante, pincer pour zoomer).
 * - Appui long : glisser la photo (ou la sélection) vers une section, entre deux photos, ou sur un post.
 * - « Sélectionner » : choisir plusieurs photos, puis les déplacer, les regrouper, en faire un carrousel…
 * Une photo placée dans un post n'est jamais effacée : elle est mise de côté et revient à sa place si on l'en retire.
 */
export function Vrac({ destId, posts, blocs, onOpenPost }: {
  destId: string; posts: Post[]; blocs: Bloc[]; onOpenPost: (p: Partial<Post>) => void;
}) {
  const [items, setItems] = useState<V[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(0);
  const [selMode, setSelMode] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [closed, setClosed] = useState<string[]>([]);
  const [viewer, setViewer] = useState<number | null>(null);

  const load = useCallback(async () => {
    let r = await supabase.from("vrac_photos").select("id,ref,bloc_id,position,created_at,post_id,taken_at,couleur_tri,commentaire_tri,post_suggere_id").eq("destination_id", destId).order("created_at", { ascending: true });
    if (r.error) r = await supabase.from("vrac_photos").select("id,ref,bloc_id,position,created_at").eq("destination_id", destId).order("created_at", { ascending: true }) as typeof r;
    const { data, error } = r;
    setMissing(Boolean(error));
    setItems((data as V[]) ?? []);
  }, [destId]);
  const loadClosed = useCallback(async () => {
    const { data } = await supabase.from("destinations").select("trier_fermees").eq("id", destId).maybeSingle();
    const v = (data as { trier_fermees?: unknown } | null)?.trier_fermees;
    if (Array.isArray(v)) setClosed(v as string[]);
  }, [destId]);
  useTableChange(["vrac_photos"], load);
  useTableChange(["destinations"], loadClosed);
  useEffect(() => { load(); loadClosed(); setSel([]); setUndo(null); setSelMode(false); }, [load, loadClosed]);

  // ───── Sections de pré-tri : « Non classées » puis une par bloc (nom synchronisé avec le bloc) ─────
  const orderedBlocs = useMemo(() => [...blocs].sort((a, b) => a.created_at.localeCompare(b.created_at)), [blocs]);
  const sections = useMemo<Section[]>(() => [
    { id: NONE, blocId: null, label: "Non classées" },
    ...orderedBlocs.map((b, i) => {
      const nm = b.name.replace(/\bbloc\s*0*\d+\b/i, "").replace(/^[\s·–-]+|[\s·–-]+$/g, "").replace(/\s{2,}/g, " ").trim();
      return { id: b.id, blocId: b.id, label: nm ? `Bloc ${i + 1} · ${nm}` : `Bloc ${i + 1}` };
    }),
  ], [orderedBlocs]);
  const secOf = useCallback((v: V) => (v.bloc_id && blocs.some((b) => b.id === v.bloc_id) ? v.bloc_id : NONE), [blocs]);
  // Toutes les photos (y compris celles mises de côté dans un post), dans l'ordre libre
  const sorted = useMemo(() => [...(items ?? [])].sort((a, b) => (a.position ?? 1e15) - (b.position ?? 1e15) || String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))), [items]);
  const visible = useMemo(() => sorted.filter((v) => !v.post_id), [sorted]);
  const bySection = useMemo(() => {
    const m = new Map<string, V[]>(sections.map((s) => [s.id, []]));
    for (const v of visible) m.get(secOf(v))?.push(v);
    return m;
  }, [visible, sections, secOf]);
  // Ordre de la galerie (sections les unes après les autres) : c'est l'ordre du plein écran
  // Galerie unique : toutes les photos non placées, dans l'ordre libre (c'est aussi l'ordre du plein écran)
  const gallery = useMemo(() => visible, [visible]);
  // Galerie unique « Non classées » (sans séparation par bloc), avec filtre par point de tri
  const [filtre, setFiltre] = useState<"" | Couleur | "aucune">("");
  const [triModal, setTriModal] = useState<null | "commentaire" | "suggestion">(null);
  const [comTexte, setComTexte] = useState("");
  const counts = useMemo(() => ({
    tout: visible.length,
    vert: visible.filter((v) => v.couleur_tri === "vert").length,
    orange: visible.filter((v) => v.couleur_tri === "orange").length,
    rouge: visible.filter((v) => v.couleur_tri === "rouge").length,
    aucune: visible.filter((v) => !v.couleur_tri).length,
  }), [visible]);
  const shownList = useMemo(() => visible.filter((v) => filtre === "" || (filtre === "aucune" ? !v.couleur_tri : v.couleur_tri === filtre)), [visible, filtre]);

  async function setSectionClosed(id: string, isClosed: boolean) {
    const next = isClosed ? [...new Set([...closed, id])] : closed.filter((x) => x !== id);
    setClosed(next);
    await supabase.from("destinations").update({ trier_fermees: next }).eq("id", destId);
  }

  // ───── Annulation : une petite notification « Annuler » après chaque action ─────
  const undoTimer = useRef<number | undefined>(undefined);
  const undoRef = useRef<Undo | null>(null);
  function offerUndo(u: Undo) {
    const prev = undoRef.current;
    if (prev?.finalize) prev.finalize().catch(() => undefined);
    undoRef.current = u; setUndo(u);
    window.clearTimeout(undoTimer.current);
    undoTimer.current = window.setTimeout(() => { const cur = undoRef.current; if (cur === u) { u.finalize?.().catch(() => undefined); undoRef.current = null; setUndo(null); } }, 9000);
  }
  async function runUndo() {
    const u = undoRef.current; if (!u) return;
    undoRef.current = null; setUndo(null); window.clearTimeout(undoTimer.current);
    await u.run(); load();
  }
  useEffect(() => () => { undoRef.current?.finalize?.().catch(() => undefined); }, []);

  // ───── Placer des photos : dans une section, avant une photo, à la fin d'une section ─────
  type Snap = { id: string; bloc_id: string | null; position: number | null };
  async function persist(next: V[], before: V[]) {
    const changed = next.filter((v) => { const o = before.find((x) => x.id === v.id); return !o || o.position !== v.position || (o.bloc_id ?? null) !== (v.bloc_id ?? null); });
    await Promise.all(changed.map((v) => supabase.from("vrac_photos").update({ position: v.position, bloc_id: v.bloc_id ?? null }).eq("id", v.id)));
    return changed;
  }
  async function place(ids: string[], sectionId: string, beforeId: string | null, label: string) {
    const before = sorted;
    const moving = ids.map((id) => before.find((v) => v.id === id)).filter((x): x is V => !!x);
    if (!moving.length || (beforeId && ids.includes(beforeId))) return;
    const blocId = sectionId === NONE ? null : sectionId;
    const rest = before.filter((v) => !ids.includes(v.id));
    let at: number;
    if (beforeId) at = rest.findIndex((v) => v.id === beforeId);
    else {
      // À la fin de la section : juste après sa dernière photo visible, sinon après la section précédente
      const order = sections.map((s) => s.id);
      const si = order.indexOf(sectionId);
      let last = -1;
      rest.forEach((v, k) => { if (!v.post_id && order.indexOf(secOf(v)) <= si && order.indexOf(secOf(v)) >= 0 && secOf(v) === sectionId) last = k; });
      if (last < 0) rest.forEach((v, k) => { if (!v.post_id && order.indexOf(secOf(v)) < si) last = k; });
      at = last + 1;
    }
    if (at < 0) at = rest.length;
    // Positions « entre deux » : seules les photos déplacées sont réécrites (fluide même avec des centaines de photos)
    const pos = (v?: V) => (v?.position ?? null);
    const needsRenumber = rest.some((v, k) => pos(v) === null || (k > 0 && (pos(v) as number) <= (pos(rest[k - 1]) as number)));
    let base = rest;
    if (needsRenumber) base = rest.map((v, k) => ({ ...v, position: k + 1 }));
    const lo = at > 0 ? (base[at - 1].position as number) : null;
    const hi = at < base.length ? (base[at].position as number) : null;
    const m = moving.length;
    const newPos = (j: number) => (lo !== null && hi !== null ? lo + ((hi - lo) * (j + 1)) / (m + 1) : lo !== null ? lo + j + 1 : hi !== null ? hi - (m - j) : j + 1);
    let placed: V[] = moving.map((mv, j) => ({ ...mv, bloc_id: blocId, position: newPos(j) }));
    let next: V[] = [...base.slice(0, at), ...placed, ...base.slice(at)];
    if (lo !== null && hi !== null && (hi - lo) / (m + 1) < 1e-7) { next = next.map((v, k) => ({ ...v, position: k + 1 })); placed = next.filter((v) => ids.includes(v.id)); }
    const snap: Snap[] = before.map((v) => ({ id: v.id, bloc_id: v.bloc_id ?? null, position: v.position ?? null }));
    setItems(next); setSel([]);
    if (closed.includes(sectionId) && ids.length) setSectionClosed(sectionId, false);
    const changed = await persist(next, before);
    offerUndo({
      label,
      run: async () => {
        const ids2 = new Set(changed.map((c) => c.id));
        await Promise.all(snap.filter((s) => ids2.has(s.id)).map((s) => supabase.from("vrac_photos").update({ position: s.position, bloc_id: s.bloc_id }).eq("id", s.id)));
      },
    });
  }
  const sectionLabel = (id: string) => sections.find((s) => s.id === id)?.label ?? "";
  const moveToSection = (ids: string[], sectionId: string) =>
    place(ids, sectionId, null, `${ids.length > 1 ? `${ids.length} photos déplacées` : "Photo déplacée"} dans « ${sectionLabel(sectionId)} »`);
  // Regrouper la sélection à l'endroit de la première photo choisie (pour comparer un même lieu)
  function regroup() {
    const chosen = gallery.filter((v) => sel.includes(v.id));
    if (chosen.length < 2) return;
    const first = chosen[0], sec = secOf(first);
    const list = bySection.get(sec) ?? [];
    const after = list.slice(list.indexOf(first) + 1).find((v) => !sel.includes(v.id));
    place(chosen.map((v) => v.id), sec, after?.id ?? null, `${chosen.length} photos regroupées`);
  }

  // ───── Aperçu du feed : chaque bloc avec ses 9 cases (vides ou non), cibles des photos ─────
  const live = useMemo(() => posts.filter((p) => p.status !== "publie"), [posts]);
  const feedBlocs = useMemo(() => orderedBlocs.map((b, i) => {
    const { cells, num } = layoutBloc(live.filter((p) => p.bloc_id === b.id));
    return { bloc: b, index: i + 1, label: sections.find((x) => x.id === b.id)?.label ?? `Bloc ${i + 1}`, cells, num };
  }), [orderedBlocs, live, sections]);
  const looseTargets = useMemo(() => live.filter((p) => !p.bloc_id || !blocs.some((b) => b.id === p.bloc_id)), [live, blocs]);

  /** « Bloc 1 – Post 3 » : l'emplacement d'un carrousel dans le fil. */
  const slotLabelOf = (postId: string) => {
    const p = live.find((x) => x.id === postId) ?? posts.find((x) => x.id === postId);
    if (!p) return "Carrousel";
    const fb = feedBlocs.find((f) => f.bloc.id === p.bloc_id);
    if (!fb) return p.slot_label || p.title || "Carrousel";
    return `Post ${fb.num.get(p.id) ?? "?"}.${fb.index}`;
  };
  /** Enregistre le tri (point, commentaire, suggestion) pour les photos choisies. Ne supprime ni ne déplace rien. */
  async function trier(ids: string[], dbPatch: Record<string, unknown>) {
    if (!ids.length) return;
    const { error } = await supabase.from("vrac_photos").update(dbPatch).in("id", ids);
    if (error) { alert("Le tri n'a pas pu être enregistré. Réessayez."); return; }
    setItems((x) => (x ?? []).map((i) => (ids.includes(i.id) ? { ...i, ...dbPatch } : i)));
  }
  /** Place chaque photo choisie dans son carrousel suggéré, puis efface la suggestion. */
  async function validerSuggestions(ids: string[]) {
    const groupes = new Map<string, string[]>();
    for (const id of ids) {
      const v = (items ?? []).find((i) => i.id === id);
      if (v?.post_suggere_id && !v.post_id) groupes.set(v.post_suggere_id, [...(groupes.get(v.post_suggere_id) ?? []), id]);
    }
    for (const [postId, liste] of groupes) {
      const p = posts.find((x) => x.id === postId);
      if (!p) continue;
      await send(liste, { p, label: nameOf(p) });
      await trier(liste, { post_suggere_id: null });
    }
    setSel([]);
  }
  const findPost = (id: string) => posts.find((p) => p.id === id);
  const cellOf = (p: Post): { bloc: string | null; pos: number | null } => {
    const fb = feedBlocs.find((f) => f.bloc.id === p.bloc_id);
    return { bloc: p.bloc_id ?? null, pos: fb?.num.get(p.id) || (p.position ?? null) };
  };
  const nameOf = (p: Post) => p.slot_label || p.title || "le post";

  // Photo(s) déposée(s) sur une case vide : la publication est créée, la photo en est la couverture
  async function createAt(ids: string[], blocId: string, pos: number) {
    const rows = gallery.filter((v) => ids.includes(v.id));
    if (!rows.length) return;
    const { data, error } = await supabase.from("posts").insert({
      destination_id: destId, bloc_id: blocId, position: pos, photos: rows.map((r) => r.ref),
      format: rows.length > 1 ? "carrousel" : "photo", status: "a_preparer",
    }).select("*").single();
    if (error || !data) { alert("La publication n'a pas pu être créée. Réessayez."); return; }
    const post = data as Post;
    await supabase.from("vrac_photos").update({ post_id: post.id }).in("id", rows.map((r) => r.id));
    setItems((x) => (x ?? []).map((i) => (ids.includes(i.id) ? { ...i, post_id: post.id } : i)));
    setSel([]);
    offerUndo({
      label: `Couverture placée (${post.slot_label || `case ${10 - pos}`})`,
      run: async () => { await supabase.from("vrac_photos").update({ post_id: null }).in("id", rows.map((r) => r.id)); await supabase.from("posts").delete().eq("id", post.id); },
    });
  }
  // Photo(s) déposée(s) sur une couverture existante : nouvelle couverture (l'ancienne reste dans le carrousel ou retourne dans « À trier »)
  const [coverDrop, setCoverDrop] = useState<{ ids: string[]; post: Post } | null>(null);
  async function setCover(ids: string[], post: Post, keepOld: boolean) {
    setCoverDrop(null);
    const rows = gallery.filter((v) => ids.includes(v.id));
    if (!rows.length) return;
    const prev = post.photos ?? [];
    const refs = rows.map((r) => r.ref);
    const old = prev[0];
    const next = keepOld ? [...refs, ...prev] : [...refs, ...prev.slice(1)];
    const { error } = await supabase.from("posts").update({ photos: next, format: next.length > 1 ? "carrousel" : post.format }).eq("id", post.id);
    if (error) { alert("La couverture n'a pas pu être changée. Réessayez."); return; }
    await supabase.from("vrac_photos").update({ post_id: post.id }).in("id", rows.map((r) => r.id));
    if (!keepOld && old) await returnToTrier(post.id, [old], destId, post.bloc_id);
    setItems((x) => (x ?? []).map((i) => (ids.includes(i.id) ? { ...i, post_id: post.id } : i)));
    setSel([]); load();
    offerUndo({
      label: `Nouvelle couverture pour « ${nameOf(post)} »`,
      run: async () => {
        await supabase.from("posts").update({ photos: prev, format: post.format }).eq("id", post.id);
        await supabase.from("vrac_photos").update({ post_id: null }).in("id", rows.map((r) => r.id));
        if (!keepOld && old) await supabase.from("vrac_photos").update({ post_id: post.id }).eq("ref", old).eq("destination_id", destId).is("post_id", null);
      },
    });
  }
  // Déplacer une publication entière (toutes ses informations) vers une case, ou l'intervertir avec une autre
  async function movePost(id: string, target: string) {
    const a = findPost(id); if (!a) return;
    const from = cellOf(a);
    if (target.startsWith("cell:")) {
      const [, bloc, pos] = target.split(":");
      await supabase.from("posts").update({ bloc_id: bloc, position: Number(pos) }).eq("id", id);
      offerUndo({ label: "Publication déplacée", run: async () => { await supabase.from("posts").update({ bloc_id: from.bloc, position: from.pos ?? a.position }).eq("id", id); } });
      return;
    }
    if (target.startsWith("post:")) {
      const b = findPost(target.slice(5)); if (!b || b.id === a.id) return;
      const to = cellOf(b);
      await supabase.from("posts").update({ bloc_id: to.bloc, position: to.pos ?? b.position }).eq("id", a.id);
      await supabase.from("posts").update({ bloc_id: from.bloc, position: from.pos ?? a.position }).eq("id", b.id);
      offerUndo({
        label: "Publications interverties",
        run: async () => {
          await supabase.from("posts").update({ bloc_id: from.bloc, position: from.pos ?? a.position }).eq("id", a.id);
          await supabase.from("posts").update({ bloc_id: to.bloc, position: to.pos ?? b.position }).eq("id", b.id);
        },
      });
    }
  }

  // ───── Importer (dans une section précise), sans perdre sa place dans la page ─────
  async function add(files: FileList | null, sectionId: string) {
    if (!files?.length) return;
    const y = window.scrollY;
    requestAnimationFrame(() => window.scrollTo(0, y));
    setBusy(files.length);
    if (closed.includes(sectionId)) setSectionClosed(sectionId, false);
    const base = Date.now() / 1000;
    let k = 0;
    for (const f of Array.from(files)) {
      try {
        const shot = await exifDate(f);
        const taken = shot ? new Date(shot).toISOString() : null; // heure locale de l'appareil
        const ref = await savePhoto(f);
        const row = { id: crypto.randomUUID(), destination_id: destId, ref, bloc_id: sectionId === NONE ? null : sectionId, position: base + k++, taken_at: taken };
        const { error } = await supabase.from("vrac_photos").insert(row);
        if (error) await supabase.from("vrac_photos").insert({ ...row, taken_at: undefined });
        setItems((x) => [...(x ?? []), { ...row, created_at: new Date().toISOString(), post_id: null }]);
      } catch { /* photo ignorée */ }
      setBusy((n) => n - 1);
    }
  }
  // Où j'en étais dans ma photothèque : dates de prise de vue de la dernière importation
  const lastImport = useMemo(() => {
    const all = (items ?? []).filter((v) => v.created_at);
    if (!all.length) return null;
    const lastAt = Math.max(...all.map((v) => Date.parse(v.created_at!)));
    const batch = all.filter((v) => lastAt - Date.parse(v.created_at!) < 20 * 60 * 1000 && v.taken_at);
    if (!batch.length) return null;
    const ts = batch.map((v) => Date.parse(v.taken_at!)).sort((a, b) => a - b);
    const f = (t: number) => new Date(t).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    return ts.length > 1 && ts[0] !== ts[ts.length - 1] ? `photos prises du ${f(ts[0])} au ${f(ts[ts.length - 1])}` : `photo prise le ${f(ts[0])}`;
  }, [items]);

  // ───── Envoyer dans un post (couverture ou carrousel) : la photo est mise de côté, pas effacée ─────
  async function send(ids: string[], t: Target) {
    const rows = gallery.filter((v) => ids.includes(v.id));
    if (!rows.length) return;
    const prev = t.p.photos ?? [];
    const next = [...prev, ...rows.map((r) => r.ref).filter((r) => !prev.includes(r))];
    const patch: Partial<Post> = { photos: next };
    if (t.p.format === "photo" && next.length > 1) patch.format = "carrousel";
    const { error } = await supabase.from("posts").update(patch).eq("id", t.p.id);
    if (error) { alert("Les photos n'ont pas pu être ajoutées au post. Réessayez."); return; }
    await supabase.from("vrac_photos").update({ post_id: t.p.id }).in("id", rows.map((r) => r.id));
    setItems((x) => (x ?? []).map((i) => (ids.includes(i.id) ? { ...i, post_id: t.p.id } : i)));
    setSel([]);
    const name = t.p.slot_label || t.p.title || t.label;
    offerUndo({
      label: `${rows.length > 1 ? `${rows.length} photos ajoutées` : "Photo ajoutée"} à « ${name} »`,
      run: async () => {
        const { data } = await supabase.from("posts").select("photos,format").eq("id", t.p.id).maybeSingle();
        const cur = ((data as { photos?: string[] } | null)?.photos ?? next).filter((r) => !rows.some((x) => x.ref === r));
        await supabase.from("posts").update({ photos: cur, ...(patch.format ? { format: t.p.format } : {}) }).eq("id", t.p.id);
        await supabase.from("vrac_photos").update({ post_id: null }).in("id", rows.map((r) => r.id));
      },
    });
  }

  // ───── Nouveau carrousel à partir de la sélection ─────
  const [newCar, setNewCar] = useState(false);
  const freeSlots = useMemo(() => orderedBlocs.map((b, i) => {
    const { cells } = layoutBloc(posts.filter((p) => p.bloc_id === b.id));
    let position: number | null = null;
    for (let pos = 1; pos <= 9; pos++) if (!cells[9 - pos]) { position = pos; break; }
    return { bloc: b, index: i + 1, label: b.name, position };
  }), [orderedBlocs, posts]);
  async function createCarousel(blocId: string | null, position: number | null) {
    const rows = sel.map((id) => (items ?? []).find((i) => i.id === id)).filter((x): x is V => !!x);
    if (!rows.length) return;
    const { data, error } = await supabase.from("posts").insert({
      destination_id: destId, bloc_id: blocId, position: position ?? Date.now() / 1000,
      photos: rows.map((r) => r.ref), format: rows.length > 1 ? "carrousel" : "photo", status: "a_preparer",
    }).select("*").single();
    if (error || !data) { alert("Le carrousel n'a pas pu être créé. Réessayez."); return; }
    const post = data as Post;
    await supabase.from("vrac_photos").update({ post_id: post.id }).in("id", rows.map((r) => r.id));
    setItems((x) => (x ?? []).map((i) => (sel.includes(i.id) ? { ...i, post_id: post.id } : i)));
    setSel([]); setNewCar(false); setSelMode(false);
    offerUndo({
      label: `Carrousel créé (${rows.length} photo${rows.length > 1 ? "s" : ""})`,
      run: async () => {
        await supabase.from("vrac_photos").update({ post_id: null }).in("id", rows.map((r) => r.id));
        await supabase.from("posts").delete().eq("id", post.id);
      },
    });
    onOpenPost(post);
  }

  // ───── Suppression (avec confirmation, annulable quelques secondes) ─────
  async function removeSelected() {
    const rows = (items ?? []).filter((i) => sel.includes(i.id));
    if (!rows.length || !confirm(`Retirer ${rows.length > 1 ? `ces ${rows.length} photos` : "cette photo"} de « À trier » ? Les originaux restent dans votre téléphone.`)) return;
    await supabase.from("vrac_photos").delete().in("id", rows.map((r) => r.id));
    setItems((x) => (x ?? []).filter((i) => !sel.includes(i.id)));
    setSel([]);
    offerUndo({
      label: `${rows.length > 1 ? `${rows.length} photos retirées` : "Photo retirée"}`,
      run: async () => { await supabase.from("vrac_photos").insert(rows.map(({ id, ref, bloc_id, position, taken_at }) => ({ id, ref, bloc_id, position, taken_at, destination_id: destId }))); },
      // Le fichier n'est effacé qu'une fois l'annulation passée, et seulement s'il ne sert nulle part ailleurs
      finalize: async () => {
        for (const r of rows) {
          const { data: used } = await supabase.from("vrac_photos").select("id").eq("ref", r.ref).limit(1);
          const { data: inPost } = await supabase.from("posts").select("id").filter("photos", "cs", JSON.stringify([r.ref])).limit(1);
          if (!used?.length && !inPost?.length) await deletePhoto(r.ref);
        }
      },
    });
  }

  // ───── Glisser-déposer ─────
  const { drag, handlers, wasDrag } = useLongPressDrag((id, target) => {
    if (id.startsWith("P:")) { movePost(id.slice(2), target); return; }
    const ids = sel.includes(id) ? gallery.filter((v) => sel.includes(v.id)).map((v) => v.id) : [id];
    if (target.startsWith("album:")) { moveToSection(ids, target.slice(6)); return; }
    if (target.startsWith("end:")) { moveToSection(ids, target.slice(4)); return; }
    if (target.startsWith("photo:")) {
      const tgt = visible.find((v) => v.id === target.slice(6));
      if (tgt) place(ids, secOf(tgt), tgt.id, ids.length > 1 ? `${ids.length} photos déplacées` : "Photo déplacée");
      return;
    }
    if (target.startsWith("cell:")) { const [, bloc, pos] = target.split(":"); createAt(ids, bloc, Number(pos)); return; }
    if (target.startsWith("post:")) { const post = findPost(target.slice(5)); if (post) send(ids, { p: post, label: nameOf(post) }); }
  }, true, (id) => {
    // Appui long sans glisser : ouvre la sélection avec cette photo (la barre d'actions apparaît en haut)
    if (id.startsWith("P:")) return;
    setSelMode(true);
    setSel([id]);
  });
  // Section repliée survolée pendant un glisser : elle s'ouvre après un court instant
  useEffect(() => {
    const over = drag?.over;
    if (!over?.startsWith("album:") && !over?.startsWith("fbloc:")) return;
    const id = over.startsWith("fbloc:") ? `feed:${over.slice(6)}` : over.slice(6);
    if (!closed.includes(id)) return;
    const t = window.setTimeout(() => setSectionClosed(id, false), 700);
    return () => clearTimeout(t);
  }, [drag?.over]);

  // ───── Retouche ─────
  const [retouch, setRetouch] = useState<V | null>(null);
  const afterRetouch = (v: V, ref: string) => setItems((x) => (x ?? []).map((i) => (i.id === v.id ? { ...i, ref } : i)));
  const [batch, setBatch] = useState<{ presets: { id: string; name: string; settings: Partial<Adjust> }[]; running: number | null } | null>(null);
  async function openBatch() { setBatch({ presets: await listPresets(), running: null }); }
  async function runBatch(look: Partial<Adjust> | "auto") {
    const list = gallery.filter((v) => sel.includes(v.id));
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

  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const [moveTo, setMoveTo] = useState(false);
  const dragItem = drag ? (items ?? []).find((i) => i.id === drag.id) ?? (drag.id.startsWith("P:") ? (() => { const p = findPost(drag.id.slice(2)); return p ? { id: drag.id, ref: p.photos[0] ?? "" } : null; })() : null) : null;
  const n = visible.length;
  const allIds = shownList.map((v) => v.id);
  const openViewer = (v: V) => setViewer(gallery.findIndex((x) => x.id === v.id));
  function closeViewer(index: number) {
    const v = gallery[index];
    setViewer(null);
    if (!v) return;
    const s = secOf(v);
    if (closed.includes(s)) setSectionClosed(s, false);
    requestAnimationFrame(() => document.querySelector(`[data-vid="${v.id}"]`)?.scrollIntoView({ block: "nearest" }));
  }
  function jumpTo(id: string) {
    if (closed.includes(id)) setSectionClosed(id, false);
    requestAnimationFrame(() => {
      const el = document.getElementById(`vsec-${id}`);
      const top = document.querySelector(".vrac-posts")?.getBoundingClientRect().height ?? 0;
      if (el) window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - top - 8, behavior: "smooth" });
    });
  }
  const plusTile = (sectionId: string) => (
    <label className="vrac-item vrac-plus" data-drop={`end:${sectionId}`} aria-label="Ajouter des photos dans cette section">
      {busy > 0 ? <small>{busy}…</small> : <><Icon name="plus" size={22} /><small>Ajouter</small></>}
      <input type="file" accept="image/*" multiple hidden onChange={(e) => { add(e.target.files, sectionId); e.target.value = ""; }} />
    </label>
  );

  const help = drag?.id.startsWith("P:") ? "Lâchez sur une autre case pour déplacer ou intervertir la publication"
    : drag ? "Case en pointillé : nouvelle couverture · post existant : la photo passe derrière"
    : selMode ? (sel.length ? `${sel.length} photo${sel.length > 1 ? "s" : ""} choisie${sel.length > 1 ? "s" : ""} : touchez une section ou un post pour ${sel.length > 1 ? "les y" : "l'y"} mettre` : "Touchez les photos à choisir")
    : `${n} photo${n > 1 ? "s" : ""} · toucher pour voir en grand · appui long pour déplacer`;

  return (
    <>
      <div className="section-row">
        <h3>À trier</h3>
        <label className="link-btn mood-add">
          {busy > 0 ? `${busy} en cours…` : <><Icon name="plus" size={16} /> Photos</>}
          <input type="file" accept="image/*" multiple hidden disabled={missing} onChange={(e) => { add(e.target.files, NONE); e.target.value = ""; }} />
        </label>
      </div>
      {missing && <p className="hint">« À trier » n'est pas encore activé.</p>}
      {!missing && items && n === 0 && !undo && (
        <p className="hint">Mettez ici d'un coup toutes les photos que vous voulez poster. Vous les rangerez ensuite par bloc, puis derrière la couverture de chaque post.</p>
      )}
      {lastImport && <p className="vtri-last">Dernière importation : {lastImport}</p>}

      {!missing && items && (n > 0 || undo) && (
        <div className="vrac">
          <div className={`vrac-posts ${sel.length || drag ? "armed" : ""}`} data-sticky>
            <div className={`vrac-albums ${sel.length || drag ? "armed" : ""}`}>
              {sections.map((s) => (
                <button key={s.id} data-drop={`album:${s.id}`} className={drag?.over === `album:${s.id}` ? "over" : ""}
                  onClick={() => (sel.length ? moveToSection(sel, s.id) : jumpTo(s.id))}>
                  {s.label} <small>{bySection.get(s.id)?.length ?? 0}</small>
                </button>
              ))}
            </div>
            <div className="vtri-tools">
              <p className="vrac-help">{help}</p>
              <button className={`vtri-mode ${selMode ? "on" : ""}`} style={{ visibility: drag ? "hidden" : "visible" }}
                onClick={() => { setSelMode((m) => !m); setSel([]); }}>{selMode ? "OK" : "Sélectionner"}</button>
            </div>
            {(feedBlocs.length > 0 || looseTargets.length > 0) && (
              <div className="vpost-strip" data-hscroll>
                {feedBlocs.map((fb) => (
                  <div key={fb.bloc.id} className="vpost-group">
                    <span className="vpost-bloc">Bloc {fb.index}</span>
                    {fb.cells.slice(0, 9).map((p, d) => !p ? (
                      <button key={`e${d}`} data-drop={`cell:${fb.bloc.id}:${9 - d}`} className={`vpost empty ${drag?.over === `cell:${fb.bloc.id}:${9 - d}` ? "over" : ""}`}
                        onClick={() => (sel.length ? createAt(sel, fb.bloc.id, 9 - d) : onOpenPost({ bloc_id: fb.bloc.id, destination_id: destId, position: 9 - d, slot_label: `Bloc ${fb.index} – Post ${d + 1}` }))}
                        aria-label={`Bloc ${fb.index} – Post ${d + 1} (vide)`}><b>{d + 1}</b></button>
                    ) : (
                      <button key={p.id} data-drop={`post:${p.id}`} className={`vpost ${drag?.over === `post:${p.id}` ? "over" : ""}`}
                        onClick={() => { if (wasDrag()) return; if (sel.length) send(sel, { p, label: nameOf(p) }); else onOpenPost(p); }}
                        aria-label={p.slot_label || `Post ${d + 1}`}>
                        <Photo src={p.photos[0]} thumb />
                        <b>{d + 1}</b>
                        {p.photos.length > 1 && <small>{p.photos.length}</small>}
                      </button>
                    ))}
                  </div>
                ))}
                {looseTargets.length > 0 && (
                  <div className="vpost-group">
                    <span className="vpost-bloc">À ranger</span>
                    {looseTargets.map((p) => (
                      <button key={p.id} data-drop={`post:${p.id}`} className={`vpost ${drag?.over === `post:${p.id}` ? "over" : ""}`}
                        onClick={() => { if (sel.length) send(sel, { p, label: nameOf(p) }); else onOpenPost(p); }}>
                        <Photo src={p.photos[0]} thumb />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {selMode && sel.length > 0 && (
            <div className="vrac-bar vrac-bar-top">
              <button className="link-btn" onClick={() => setSel(sel.length >= allIds.length ? [] : allIds)}>{sel.length >= allIds.length && allIds.length ? "Aucune" : "Toutes"}</button>
              {sel.length > 0 && <>
                <button className="tri-ico vrac-del" aria-label="Mettre à la corbeille" onClick={removeSelected}><Icon name="trash" size={17} /></button>
                <button className="tri-ico" aria-label="Point vert" onClick={() => trier(sel, { couleur_tri: "vert" })}><i className="tri-dot vert" /></button>
                <button className="tri-ico" aria-label="Point orange" onClick={() => trier(sel, { couleur_tri: "orange" })}><i className="tri-dot orange" /></button>
                <button className="tri-ico" aria-label="Point rouge" onClick={() => trier(sel, { couleur_tri: "rouge" })}><i className="tri-dot rouge" /></button>
                <button className="tri-ico" aria-label="Retirer le point" onClick={() => trier(sel, { couleur_tri: null })}>○</button>
                <button className="tri-ico" aria-label="Commentaire" onClick={() => { setComTexte((items ?? []).find((i) => i.id === sel[0])?.commentaire_tri ?? ""); setTriModal("commentaire"); }}>✎</button>
                <button className="tri-ico" aria-label="Suggérer un carrousel" onClick={() => setTriModal("suggestion")}>→</button>
                <button className="tri-ico" aria-label="Valider la suggestion" onClick={() => validerSuggestions(sel)}>✓</button>
                <button className="link-btn" onClick={() => setMoveTo(true)}>Déplacer</button>
                {sel.length > 1 && <button className="link-btn" onClick={regroup}>Regrouper</button>}
                <button className="link-btn" onClick={() => setNewCar(true)}>Carrousel</button>
                <button className="link-btn" onClick={openBatch}>Retoucher</button>
              </>}
            </div>
          )}

          <div className="tri-filtres" role="group" aria-label="Filtrer par point de tri">
            <button className={filtre === "" ? "on" : ""} onClick={() => setFiltre("")}>Tout <small>{counts.tout}</small></button>
            <button className={`tri-p vert ${filtre === "vert" ? "on" : ""}`} onClick={() => setFiltre("vert")}><i /> {counts.vert}</button>
            <button className={`tri-p orange ${filtre === "orange" ? "on" : ""}`} onClick={() => setFiltre("orange")}><i /> {counts.orange}</button>
            <button className={`tri-p rouge ${filtre === "rouge" ? "on" : ""}`} onClick={() => setFiltre("rouge")}><i /> {counts.rouge}</button>
            <button className={filtre === "aucune" ? "on" : ""} onClick={() => setFiltre("aucune")}>Non analysées <small>{counts.aucune}</small></button>
          </div>

          {sections.filter((s) => s.id === NONE).map((s) => {
            const list = shownList;
            const isClosed = closed.includes(s.id);
            if (s.id === NONE && !list.length && sections.length > 1 && !drag && !selMode) return null;
            return (
              <section key={s.id} id={`vsec-${s.id}`} className={`vtri-sec ${isClosed ? "closed" : ""}`}>
                <div className={`vtri-sec-h ${drag?.over === `album:${s.id}` ? "over" : ""}`} data-drop={`album:${s.id}`}
                  onClick={() => (sel.length ? moveToSection(sel, s.id) : setSectionClosed(s.id, !isClosed))}>
                  <span className="vtri-arrow" aria-hidden>›</span>
                  <b>{s.label}</b>
                  <small>{list.length}</small>
                  {selMode && list.length > 0 && (
                    <button className="link-btn vtri-secall" onClick={(e) => {
                      e.stopPropagation();
                      const ids = list.map((v) => v.id), all = ids.every((id) => sel.includes(id));
                      setSel((cur) => (all ? cur.filter((x) => !ids.includes(x)) : [...cur, ...ids.filter((x) => !cur.includes(x))]));
                    }}>{list.every((v) => sel.includes(v.id)) ? "Aucune" : "Toutes"}</button>
                  )}
                </div>
                {!isClosed && (
                  <div className="vrac-grid">
                    {list.map((v) => {
                      const k = sel.indexOf(v.id);
                      return (
                        <button key={v.id} data-vid={v.id} data-drop={`photo:${v.id}`}
                          className={`vrac-item ${k >= 0 ? "on" : ""} ${drag && (drag.id === v.id || (sel.includes(drag.id) && k >= 0)) ? "lifted" : ""} ${drag && drag.over === `photo:${v.id}` && drag.id !== v.id ? "over" : ""}`}
                          {...handlers(v.id)} onClick={() => { if (wasDrag()) return; if (selMode) toggle(v.id); else openViewer(v); }}>
                          <Photo src={v.ref} thumb />
                          {v.couleur_tri && <span className={`tri-dot ${v.couleur_tri}`} aria-label={`Point ${v.couleur_tri}`} />}
                          {v.post_suggere_id && <span className="tri-sug">→ {slotLabelOf(v.post_suggere_id)}</span>}
                          {v.commentaire_tri && <span className="tri-com" aria-label="Commentaire">✎</span>}
                          {selMode && <span className={`vtri-check ${k >= 0 ? "on" : ""}`}>{k >= 0 ? k + 1 : ""}</span>}
                        </button>
                      );
                    })}
                    {plusTile(s.id)}
                  </div>
                )}
              </section>
            );
          })}

        </div>
      )}

      {triModal && (
        <div className="modal-backdrop" onClick={() => setTriModal(null)}>
          <div className={`modal ${triModal === "suggestion" ? "tri-sheet" : ""}`} onClick={(e) => e.stopPropagation()}>
            {triModal === "commentaire" ? (
              <>
                <h2>Commentaire</h2>
                <p className="hint">{sel.length} photo{sel.length > 1 ? "s" : ""} : facultatif, pour vous rappeler ce que vous voulez en faire.</p>
                <textarea className="tri-texte" value={comTexte} onChange={(e) => setComTexte(e.target.value)} rows={3} />
                <button className="btn" onClick={() => { trier(sel, { commentaire_tri: comTexte.trim() || null }); setTriModal(null); }}>Enregistrer</button>
              </>
            ) : (
              <>
                <h2>Carrousel suggéré</h2>
                <p className="hint">Choisissez où ranger {sel.length > 1 ? "ces photos" : "cette photo"}. Rien n'est déplacé tant que vous ne validez pas.</p>
                <div className="tri-choix">
                  {posts.map((p) => (
                    <button key={p.id} className="btn ghost" onClick={() => { trier(sel, { post_suggere_id: p.id }); setTriModal(null); }}>{slotLabelOf(p.id)}</button>
                  ))}
                  <button className="btn ghost" onClick={() => { trier(sel, { post_suggere_id: null }); setTriModal(null); }}>Aucune suggestion</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {undo && (
        <div className="vtri-toast" role="status">
          <span>{undo.label}</span>
          <button onClick={runUndo}>Annuler</button>
        </div>
      )}

      {dragItem && drag && (
        <div className="vrac-ghost" style={{ left: drag.x, top: drag.y }}>
          <Photo src={dragItem.ref} />
          {sel.includes(dragItem.id) && sel.length > 1 && <span className="vrac-n">{sel.length}</span>}
        </div>
      )}
      {coverDrop && (
        <div className="modal-backdrop" onClick={() => setCoverDrop(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{nameOf(coverDrop.post)}</h2>
            <p className="hint">{coverDrop.ids.length > 1 ? `${coverDrop.ids.length} photos` : "La photo"} : que voulez-vous faire ?</p>
            <div className="vrac-dest">
              <button className="btn ghost" onClick={() => setCover(coverDrop.ids, coverDrop.post, true)}>Nouvelle couverture<small>l'ancienne couverture reste dans le carrousel</small></button>
              <button className="btn ghost" onClick={() => setCover(coverDrop.ids, coverDrop.post, false)}>Nouvelle couverture<small>l'ancienne couverture retourne dans « À trier »</small></button>
              <button className="btn ghost" onClick={() => { const c = coverDrop; setCoverDrop(null); send(c.ids, { p: c.post, label: nameOf(c.post) }); }}>Ajouter au carrousel<small>derrière la couverture actuelle</small></button>
            </div>
            <div className="actions"><span className="grow" /><button className="btn ghost" onClick={() => setCoverDrop(null)}>Annuler</button></div>
          </div>
        </div>
      )}
      {moveTo && (
        <div className="modal-backdrop" onClick={() => setMoveTo(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Déplacer {sel.length} photo{sel.length > 1 ? "s" : ""}</h2>
            <p className="hint">Elles se placent à la fin de la section choisie. C'est un simple classement : aucun post n'est modifié.</p>
            <div className="vrac-dest">
              {sections.map((s) => <button key={s.id} className="btn ghost" onClick={() => { setMoveTo(false); moveToSection(sel, s.id); }}>{s.label}<small>{bySection.get(s.id)?.length ?? 0} photo{(bySection.get(s.id)?.length ?? 0) > 1 ? "s" : ""}</small></button>)}
            </div>
            <div className="actions"><span className="grow" /><button className="btn ghost" onClick={() => setMoveTo(false)}>Annuler</button></div>
          </div>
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
      {viewer !== null && gallery.length > 0 && (
        <PhotoViewer items={gallery.map((v) => ({ id: v.id, ref: v.ref, caption: sectionLabel(secOf(v)) }))} start={viewer} onClose={closeViewer}
          actions={(it) => (
            <>
              <button className="btn primary" onClick={() => setRetouch(gallery.find((v) => v.id === it.id) ?? null)}>✎ Retoucher</button>
              <button className="btn ghost" onClick={() => { setSelMode(true); setSel((s) => (s.includes(it.id) ? s : [...s, it.id])); }}>{sel.includes(it.id) ? "✓ Choisie" : "Choisir"}</button>
            </>
          )} />
      )}
      {retouch && <PhotoEditor src={retouch.ref} onDone={(ref) => afterRetouch(retouch, ref)} onClose={() => setRetouch(null)} />}
      {batch && (
        <div className="modal-backdrop" onClick={() => batch.running === null && setBatch(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Retoucher {sel.length} photo{sel.length > 1 ? "s" : ""}</h2>
            {batch.running !== null ? <p className="hint">Retouche en cours… {batch.running + 1} / {sel.length}</p> : <>
              <p className="hint">Les originaux sont conservés.</p>
              <div className="vrac-dest">
                <button className="btn ghost" onClick={() => runBatch("auto")}>✦ Retouche automatique<small>chaque photo est analysée séparément</small></button>
                {getClipboard() && <button className="btn ghost" onClick={() => runBatch(getClipboard()!)}>Coller les réglages copiés<small>depuis la dernière photo copiée</small></button>}
                {batch.presets.map((p) => <button key={p.id} className="btn ghost" onClick={() => runBatch(p.settings)}>{p.name}<small>preset</small></button>)}
              </div>
              <div className="actions"><span className="grow" /><button className="btn ghost" onClick={() => setBatch(null)}>Annuler</button></div>
            </>}
          </div>
        </div>
      )}
    </>
  );
}
