import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { Icon } from "../components/Icon";
import { shortDate, type Bloc, type Destination, type Post } from "./model";
import { Photo } from "./Photo";
import { useInstagramFeed } from "./instagram";
import { incoherence, orderByDate, saveUpdates, swapBlocDates } from "./dateSync";

interface Props {
  posts: Post[];
  blocs: Bloc[];
  destinations: Destination[];
  setPosts: (fn: (p: Post[]) => Post[]) => void;
  setBlocs: (fn: (b: Bloc[]) => Bloc[]) => void;
  onOpen: (p: Partial<Post>) => void;
  onAccount: () => void;
}

type Group = { key: string; bloc: Bloc | null; posts: Post[] };
type Cell = { kind: "post"; post: Post; group: string } | { kind: "slot"; group: string; num: number } | { kind: "label"; group: Group };

const byPos = (a: { position: number }, b: { position: number }) => b.position - a.position;

/** Position à donner pour insérer un élément juste avant `target` (ou à la fin si target est null). */
function between<T extends { id: string; position: number }>(list: T[], movingId: string, target: T | null, after: boolean): number {
  const rest = list.filter((x) => x.id !== movingId);
  if (!target) return rest.length ? rest[rest.length - 1].position - 1000 : Date.now() / 1000;
  const i = rest.findIndex((x) => x.id === target.id);
  const a = after ? rest[i] : rest[i - 1];
  const b = after ? rest[i + 1] : rest[i];
  if (!a) return b.position + 1000;
  if (!b) return a.position - 1000;
  return (a.position + b.position) / 2;
}

/**
 * Place de chaque post dans la grille 3×3 d'un bloc.
 * Numéro = ordre de publication : 1 = en bas à droite (publié en premier), 9 = en haut à gauche.
 * Un post dont la position vaut 1 à 9 occupe cette place ; les autres (anciens posts) remplissent les places libres.
 * Renvoie un tableau dans l'ordre d'affichage (haut-gauche → bas-droite) : index d ↔ numéro 9 - d.
 */
export function layoutBloc(blocPosts: Post[]): { cells: (Post | null)[]; num: Map<string, number> } {
  const cells: (Post | null)[] = Array(9).fill(null);
  const num = new Map<string, number>();
  const loose: Post[] = [];
  for (const p of [...blocPosts].sort(byPos)) {
    const n = p.position;
    if (Number.isInteger(n) && n >= 1 && n <= 9 && !cells[9 - n]) { cells[9 - n] = p; num.set(p.id, n); }
    else loose.push(p);
  }
  for (const p of loose) {
    const d = cells.findIndex((c) => !c);
    if (d === -1) { cells.push(p); num.set(p.id, 0); continue; }
    cells[d] = p; num.set(p.id, 9 - d);
  }
  return { cells, num };
}

export function Feed({ posts, blocs, destinations, setPosts, setBlocs, onOpen, onAccount }: Props) {
  const [mode, setMode] = useState<"feed" | "apercu" | "blocs">("feed");
  const [showEmpty, setShowEmpty] = useState(false);
  // Numéro de chaque bloc dans sa destination (Bloc 1, Bloc 2…), comme la numérotation automatique des posts
  const blocNum = useMemo(() => {
    const m = new Map<string, number>();
    const byDest = new Map<string, Bloc[]>();
    for (const b of blocs) { const k = b.destination_id ?? ""; byDest.set(k, [...(byDest.get(k) ?? []), b]); }
    for (const list of byDest.values()) [...list].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)).forEach((b, i) => m.set(b.id, i + 1));
    return m;
  }, [blocs]);
  const [toast, setToast] = useState<{ text: string; actions: { label: string; run?: () => void }[] } | null>(null);
  const applyUpdates = async (ups: { id: string; patch: Partial<Post> }[]) => {
    if (!ups.length) return;
    setPosts((all) => all.map((p) => { const u = ups.find((x) => x.id === p.id); return u ? { ...p, ...u.patch } : p; }));
    await saveUpdates(ups);
  };
  const [dest, setDest] = useState("tous");
  const reorder = false;
  const [picked, setPicked] = useState<string | null>(null);
  // Glisser-déposer au doigt : appui long sur une photo, puis glisser jusqu'à la case voulue.
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; over: string | null } | null>(null);
  const press = useRef<{ id: string; x: number; y: number; timer: number } | null>(null);
  const justDropped = useRef(false);
  const destName = (id: string | null) => destinations.find((d) => d.id === id)?.name;
  const ig = useInstagramFeed(true);

  const { groups, published } = useMemo(() => {
    const upcoming = posts.filter((p) => p.status !== "publie");
    const loose = upcoming.filter((p) => !p.bloc_id || !blocs.some((b) => b.id === p.bloc_id)).sort(byPos);
    const gs: Group[] = [];
    if (loose.length) gs.push({ key: "sans-bloc", bloc: null, posts: loose });
    for (const b of [...blocs].sort(byPos)) {
      const bp = upcoming.filter((p) => p.bloc_id === b.id).sort(byPos);
      if (bp.length || showEmpty) gs.push({ key: b.id, bloc: b, posts: bp });
    }
    return { groups: gs, published: posts.filter((p) => p.status === "publie").sort(byPos) };
  }, [posts, blocs, showEmpty]);

  const visible = dest === "tous" ? groups : groups
    .map((g) => ({ ...g, posts: g.posts.filter((p) => p.destination_id === dest || g.bloc?.destination_id === dest) }))
    .filter((g) => g.posts.length || g.bloc?.destination_id === dest);
  const shownPublished = dest === "tous" ? published : published.filter((p) => p.destination_id === dest);
  const usedDest = destinations.filter((d) => posts.some((p) => p.destination_id === d.id) || blocs.some((b) => b.destination_id === d.id));

  const cells: Cell[] = [];
  for (const g of visible) {
    if (mode === "feed") cells.push({ kind: "label", group: g });
    if (g.bloc && mode === "feed") {
      layoutBloc(g.posts).cells.forEach((p, d) => cells.push(p ? { kind: "post", post: p, group: g.key } : { kind: "slot", group: g.key, num: 9 - d }));
    } else if (g.bloc) {
      for (const p of layoutBloc(g.posts).cells) if (p) cells.push({ kind: "post", post: p, group: g.key });
    } else {
      for (const p of g.posts) cells.push({ kind: "post", post: p, group: g.key });
    }
  }

  /* ───── Déplacement d'un post : vers une place précise d'un bloc, ou dans « À ranger » ───── */
  async function dropPost(id: string, overKey: string) {
    const moving = posts.find((p) => p.id === id);
    if (!moving || overKey === id) return;
    if (overKey === "trier") {
      // Les photos du carrousel repartent dans « À trier » ; le carrousel reste, vide. Rien n'est supprimé.
      const { error: e1 } = await supabase.from("vrac_photos").update({ post_id: null }).eq("post_id", id);
      if (e1) { alert("Les photos n'ont pas pu revenir dans « À trier ». Réessayez."); return; }
      const { error: e2 } = await supabase.from("posts").update({ photos: [] }).eq("id", id);
      if (e2) { alert("Le carrousel n'a pas pu être vidé. Réessayez."); return; }
      setPosts((all) => all.map((p) => (p.id === id ? { ...p, photos: [] } : p)));
      return;
    }
    const updates = new Map<string, Partial<Post>>();

    let blocKey: string | null = null;
    let targetNum = 0;
    let target: Post | null = null;
    if (overKey.startsWith("slot:")) {
      const [, g, n] = overKey.split(":");
      blocKey = g; targetNum = Number(n);
    } else {
      target = posts.find((p) => p.id === overKey) ?? null;
      const g = groups.find((x) => x.posts.some((p) => p.id === overKey));
      if (!target || !g) return;
      if (!g.bloc) {
        // Groupe « À ranger » : ordre libre
        const list = g.posts;
        const after = list.findIndex((p) => p.id === id) > -1 && list.findIndex((p) => p.id === id) < list.findIndex((p) => p.id === target!.id);
        updates.set(id, { position: between(list, id, target, after), bloc_id: null });
      } else {
        blocKey = g.bloc.id;
        targetNum = layoutBloc(g.posts).num.get(target.id) ?? 0;
      }
    }

    if (blocKey) {
      const g = groups.find((x) => x.key === blocKey);
      if (!g?.bloc) return;
      const lay = layoutBloc(g.posts);
      // Fige la place actuelle de chaque post du bloc pour que rien ne bouge à côté.
      for (const [pid, n] of lay.num) if (n > 0) updates.set(pid, { position: n });
      const fromSameBloc = moving.bloc_id === g.bloc.id;
      const movingNum = fromSameBloc ? lay.num.get(id) ?? 0 : 0;
      if (target) {
        if (fromSameBloc && movingNum) updates.set(target.id, { position: movingNum });
        else {
          const free = lay.cells.findIndex((c) => !c);
          updates.set(target.id, free === -1 ? { position: moving.position, bloc_id: moving.bloc_id } : { position: 9 - free });
        }
      }
      updates.set(id, { position: targetNum, bloc_id: g.bloc.id, destination_id: g.bloc.destination_id ?? moving.destination_id });
    }

    const changed = [...updates].filter(([pid, u]) => {
      const p = posts.find((x) => x.id === pid);
      return p && Object.entries(u).some(([k, v]) => (p as unknown as Record<string, unknown>)[k] !== v);
    });
    setPosts((all) => all.map((p) => (updates.has(p.id) ? { ...p, ...updates.get(p.id) } : p)));
    await Promise.all(changed.map(([pid, u]) => supabase.from("posts").update(u).eq("id", pid)));

    // Vérifie que la nouvelle place colle avec la date de publication
    const next = posts.map((p) => (updates.has(p.id) ? { ...p, ...updates.get(p.id) } : p));
    const bad = incoherence(feedSequence(next), id);
    const moved = next.find((p) => p.id === id)!;
    if (bad && moved.scheduled_at) {
      const other = bad.before ?? bad.after!;
      const when = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
      setToast({
        text: `Ce post est prévu le ${when(moved.scheduled_at)}, mais il est placé ${bad.before ? "au-dessus d'un" : "en dessous d'un"} post prévu le ${when(other.scheduled_at!)}. Sur Instagram, le plus récent est en haut.`,
        actions: [
          ...(moved.bloc_id === other.bloc_id ? [{ label: "Échanger leurs dates", run: () => applyUpdates([
            { id: moved.id, patch: { scheduled_at: other.scheduled_at } }, { id: other.id, patch: { scheduled_at: moved.scheduled_at } }]) }] : []),
          { label: "Remettre dans l'ordre des dates", run: () => applyUpdates(orderByDate(next, moved.bloc_id ?? null)) },
          { label: "Garder ainsi" },
        ],
      });
    }
  }

  /** Ordre réel du feed, de haut en bas, pour un état donné des posts. */
  function feedSequence(list: Post[]): Post[] {
    const up = list.filter((p) => p.status !== "publie");
    const out: Post[] = up.filter((p) => !p.bloc_id || !blocs.some((b) => b.id === p.bloc_id)).sort(byPos);
    for (const b of [...blocs].sort(byPos)) out.push(...layoutBloc(up.filter((p) => p.bloc_id === b.id)).cells.filter((p): p is Post => !!p));
    return out;
  }

  const usedBlocIds = new Set(posts.filter((p) => p.status !== "publie" && p.bloc_id).map((p) => p.bloc_id));
  const emptyCount = blocs.filter((b) => !usedBlocIds.has(b.id)).length;
  const sortedBlocs = [...blocs].filter((b) => showEmpty || usedBlocIds.has(b.id)).sort(byPos);
  async function moveBloc(id: string, dir: -1 | 1) {
    const i = sortedBlocs.findIndex((b) => b.id === id);
    const target = sortedBlocs[i + dir];
    if (!target) return;
    const position = between(sortedBlocs, id, target, dir === 1);
    setBlocs((all) => all.map((b) => (b.id === id ? { ...b, position } : b)));
    await supabase.from("blocs").update({ position }).eq("id", id);

    // Le bloc qui se retrouve en dessous doit être publié avant : on propose de redistribuer les dates.
    const lower = dir === 1 ? id : target.id;
    const upper = dir === 1 ? target.id : id;
    const dates = (bid: string) => posts.filter((p) => p.bloc_id === bid && p.scheduled_at && p.status !== "publie").map((p) => p.scheduled_at!).sort();
    const lo = dates(lower), hi = dates(upper);
    if (lo.length && hi.length && lo[lo.length - 1] > hi[0]) {
      const name = (bid: string) => blocs.find((b) => b.id === bid)?.name ?? "";
      setToast({
        text: `« ${name(lower)} » est maintenant sous « ${name(upper)} », mais ses dates sont plus tardives. Décaler les dates pour suivre le nouvel ordre ? (les heures sont gardées)`,
        actions: [
          { label: "Décaler les dates", run: () => applyUpdates(swapBlocDates(posts, lower, upper)).then(() => {
            const after = posts.map((p) => { const u = swapBlocDates(posts, lower, upper).find((x) => x.id === p.id); return u ? { ...p, ...u.patch } : p; });
            return applyUpdates([...orderByDate(after, lower), ...orderByDate(after, upper)]);
          }) },
          { label: "Garder les dates" },
        ],
      });
    }
  }

  const keyAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-key]")?.dataset.key ?? null;
  const dragRef = useRef(drag);
  dragRef.current = drag;

  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const k = keyAt(e.clientX, e.clientY);
      setDrag((d) => (d ? { ...d, x: e.clientX, y: e.clientY, over: k } : d));
    };
    const up = () => {
      const d = dragRef.current;
      setDrag(null);
      justDropped.current = true;
      setTimeout(() => { justDropped.current = false; }, 400);
      if (d?.over && d.over !== d.id) dropPost(d.id, d.over);
    };
    const block = (e: TouchEvent) => e.preventDefault(); // empêche la page de défiler pendant le glisser
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    document.addEventListener("touchmove", block, { passive: false });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.removeEventListener("touchmove", block);
    };
  }, [!!drag]);

  const pressHandlers = (id: string) => mode !== "feed" || reorder ? {} : {
    onPointerDown: (e: React.PointerEvent) => {
      const x = e.clientX, y = e.clientY;
      press.current = { id, x, y, timer: window.setTimeout(() => {
        press.current = null;
        try { navigator.vibrate?.(15); } catch { /* rien */ }
        setDrag({ id, x, y, over: null });
      }, 380) };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const p = press.current;
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) { clearTimeout(p.timer); press.current = null; }
    },
    onPointerUp: () => { if (press.current) { clearTimeout(press.current.timer); press.current = null; } },
    onPointerCancel: () => { if (press.current) { clearTimeout(press.current.timer); press.current = null; } },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };
  const draggedPost = drag ? posts.find((p) => p.id === drag.id) : null;

  /** Mode « Déplacer » : 1er toucher = choisir le post, 2e toucher = sa nouvelle place (case vide ou autre post à échanger). */
  async function tapInReorder(key: string) {
    if (!picked) { if (!key.startsWith("slot:")) setPicked(key); return; }
    if (picked === key) { setPicked(null); return; }
    const id = picked;
    setPicked(null);
    await dropPost(id, key);
  }

  return (
    <div className="studio-page">
      <header className="studio-head">
        <div>
          <p className="eyebrow">@{ig.profile?.username ?? "unearchienvoyage"}{ig.profile?.followers_count != null ? ` · ${ig.profile.followers_count.toLocaleString("fr-FR")} abonnés` : ""}</p>
          <h1>Mon feed</h1>
        </div>
        <button className="round-btn" onClick={onAccount} aria-label="Réglages"><Icon name="settings" size={22} /></button>
      </header>

      <div className="segmented three feed-modes">
        <button className={mode === "feed" ? "on" : ""} onClick={() => setMode("feed")}>Organiser</button>
        <button className={mode === "apercu" ? "on" : ""} onClick={() => setMode("apercu")}>Aperçu</button>
        <button className={mode === "blocs" ? "on" : ""} onClick={() => setMode("blocs")}>Blocs</button>
      </div>

      {mode !== "blocs" && (
        <div className="chips studio-chips">
          <button className={`chip ${dest === "tous" ? "on" : ""}`} onClick={() => setDest("tous")}>Tout</button>
          {usedDest.map((d) => <button key={d.id} className={`chip ${dest === d.id ? "on" : ""}`} onClick={() => setDest(d.id)}>{d.name}</button>)}
        </div>
      )}

      {mode === "feed" && (
        <div className="feed-bar">
          <span>{groups.reduce((n, g) => n + g.posts.length, 0)} à venir · {blocs.length} bloc{blocs.length > 1 ? "s" : ""}</span>
          <button className="link-btn" onClick={() => setShowEmpty((v) => !v)}>{showEmpty ? "Masquer les blocs vides" : `Blocs vides (${emptyCount})`}</button>
        </div>
      )}

      {mode === "blocs" ? (
        <>
          <p className="hint feed-hint">Le bloc du haut sera publié en dernier.</p>
          {blocs.length === 0 && <p className="empty">Créez vos blocs depuis une destination (onglet Destinations) ou en préparant un post.</p>}
          <div className="bloc-grids">
            {sortedBlocs.map((b, i) => {
              const bp = posts.filter((p) => p.bloc_id === b.id && p.status !== "publie").sort(byPos);
              return (
                <section key={b.id} className="bloc-grid-card">
                  <header>
                    <div className="bloc-text">
                      <b>{b.name}</b>
                      <small>{destName(b.destination_id) ?? "Sans destination"} · {bp.length}/9</small>
                    </div>
                    <div className="bloc-arrows">
                      <button aria-label="Monter le bloc" disabled={i === 0} onClick={() => moveBloc(b.id, -1)}>↑</button>
                      <button aria-label="Descendre le bloc" disabled={i === sortedBlocs.length - 1} onClick={() => moveBloc(b.id, 1)}>↓</button>
                    </div>
                  </header>
                  <div className="bloc-nine">
                    {layoutBloc(bp).cells.filter((p): p is Post => !!p).map((p) => (
                      <button key={p.id} className="nine-cell" onClick={() => onOpen(p)}>
                        <Photo thumb={!!p.photos[0]} src={p.photos[0]} label={p.slot_label || p.title || ""} />
                      </button>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      ) : cells.length === 0 && shownPublished.length === 0 && !ig.media.length ? (
        <div className="empty">
          <p>Votre feed est vide.</p>
          <button className="btn primary" onClick={() => onOpen({})}><Icon name="plus" size={18} /> Préparer un post</button>
        </div>
      ) : (
        <>
          {drag && <div data-key="trier" className={`feed-drop-trier ${drag.over === "trier" ? "over" : ""}`}>Déposer ici : renvoyer les photos dans « À trier »</div>}
        <ul className={`feed ${mode === "apercu" ? "apercu" : ""} ${picked ? "picking" : ""}`}>
          {cells.map((c) => {
            if (c.kind === "label") {
              const g = c.group;
              return (
                <li key={`l-${g.key}`} className="feed-label">
                  <div>
                    <b>{g.bloc ? g.bloc.name : "À ranger dans un bloc"}</b>
                    <span>{g.bloc ? `${destName(g.bloc.destination_id) ?? ""} · ${g.posts.length}/9` : `${g.posts.length} post${g.posts.length > 1 ? "s" : ""}`}</span>
                  </div>
                  {g.bloc && (() => {
                    const i = sortedBlocs.findIndex((b) => b.id === g.bloc!.id);
                    return (
                      <div className="bloc-arrows">
                        <button aria-label="Monter le bloc" disabled={i <= 0} onClick={() => moveBloc(g.bloc!.id, -1)}>↑</button>
                        <button aria-label="Descendre le bloc" disabled={i === sortedBlocs.length - 1} onClick={() => moveBloc(g.bloc!.id, 1)}>↓</button>
                      </div>
                    );
                  })()}
                </li>
              );
            }
            if (c.kind === "slot") {
              const key = `slot:${c.group}:${c.num}`;
              const bloc = blocs.find((b) => b.id === c.group);
              const slotName = `Bloc ${blocNum.get(c.group) ?? "?"} – Post ${10 - c.num}`;
              return (
                <li key={key} data-key={key} className={`feed-slot ${drag?.over === key ? "over" : ""}`}>
                  <button onClick={() => reorder ? tapInReorder(key) : onOpen({ bloc_id: c.group, destination_id: bloc?.destination_id ?? null, position: c.num })} aria-label={`Ajouter ${slotName}`}>
                    <Icon name="plus" size={18} />
                    <small>{10 - c.num}</small>
                  </button>
                </li>
              );
            }
            const p = c.post;
            return (
              <li key={p.id} data-key={p.id} {...pressHandlers(p.id)}
                className={`upcoming ${picked === p.id ? "picked" : ""} ${drag?.id === p.id ? "dragging" : ""} ${drag?.over === p.id && drag.id !== p.id ? "over" : ""}`}>
                <button className="feed-tile" onClick={() => { if (justDropped.current || drag) return; if (reorder) tapInReorder(p.id); else onOpen(p); }}>
                  <Photo thumb={!!p.photos[0]} src={p.photos[0]} label={p.slot_label || p.title || destName(p.destination_id) || "Post"} />
                  {p.photos.length > 1 && <i className="feed-multi" aria-label="Carrousel" />}
                  {mode === "feed" && <b className="feed-date">{p.scheduled_at ? shortDate(p.scheduled_at) : "à dater"}</b>}
                </button>
              </li>
            );
          })}
          {ig.linked ? (
            <>
              {mode === "feed" && <li className="feed-label"><b>Sur Instagram</b><span>{ig.loading ? "mise à jour…" : `${ig.media.length} posts`}</span></li>}
              {ig.media.map((m) => (
                <li key={m.id}>
                  <a className="feed-tile" href={m.permalink} target="_blank" rel="noreferrer" onClick={(e) => reorder && e.preventDefault()}>
                    <img src={m.media_type === "VIDEO" ? m.thumbnail_url : m.media_url} alt="" loading="lazy" draggable={false} />
                    {m.media_type === "CAROUSEL_ALBUM" && <i className="feed-multi" aria-label="Carrousel" />}
                    {m.media_type === "VIDEO" && <i className="feed-reel" aria-label="Reel">▶</i>}
                  </a>
                </li>
              ))}
            </>
          ) : (
            <>
              {shownPublished.length > 0 && mode === "feed" && (
                <li className="feed-label"><b>Déjà publié</b><span>{shownPublished.length}</span></li>
              )}
              {shownPublished.map((p) => (
                <li key={p.id}>
                  <button className="feed-tile" onClick={() => !reorder && onOpen(p)}>
                    <Photo thumb={!!p.photos[0]} src={p.photos[0]} label={p.slot_label || p.title || "Post"} />
                  </button>
                </li>
              ))}
            </>
          )}
        </ul>
        </>
      )}
      {toast && (
        <div className="feed-toast" role="status">
          <p>{toast.text}</p>
          <div>
            {toast.actions.map((a) => (
              <button key={a.label} className={a.run ? "btn small primary" : "btn small ghost"} onClick={() => { setToast(null); a.run?.(); }}>{a.label}</button>
            ))}
          </div>
        </div>
      )}
      {drag && draggedPost && (
        <div className="drag-ghost" style={{ left: drag.x, top: drag.y }}>
          <Photo src={draggedPost.photos[0]} label={draggedPost.slot_label || draggedPost.title || "Post"} />
        </div>
      )}
    </div>
  );
}
