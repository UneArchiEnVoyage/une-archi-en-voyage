import { useMemo, useState } from "react";
import { supabase } from "../supabase";
import { Icon } from "../components/Icon";
import { shortDate, type Bloc, type Destination, type Post } from "./model";
import { Photo } from "./Photo";
import { useInstagramFeed } from "./instagram";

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
type Cell = { kind: "post"; post: Post; group: string } | { kind: "slot"; group: string; n: number } | { kind: "label"; group: Group };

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

export function Feed({ posts, blocs, destinations, setPosts, setBlocs, onOpen, onAccount }: Props) {
  const [mode, setMode] = useState<"feed" | "apercu" | "blocs">("feed");
  const [dest, setDest] = useState("tous");
  const [reorder, setReorder] = useState(false);
  const [drag, setDrag] = useState<{ id: string; over: string | null } | null>(null);
  const destName = (id: string | null) => destinations.find((d) => d.id === id)?.name;
  const ig = useInstagramFeed(true);

  const { groups, published } = useMemo(() => {
    const upcoming = posts.filter((p) => p.status !== "publie");
    const loose = upcoming.filter((p) => !p.bloc_id || !blocs.some((b) => b.id === p.bloc_id)).sort(byPos);
    const gs: Group[] = [];
    if (loose.length) gs.push({ key: "sans-bloc", bloc: null, posts: loose });
    for (const b of [...blocs].sort(byPos)) gs.push({ key: b.id, bloc: b, posts: upcoming.filter((p) => p.bloc_id === b.id).sort(byPos) });
    return { groups: gs, published: posts.filter((p) => p.status === "publie").sort(byPos) };
  }, [posts, blocs]);

  const visible = dest === "tous" ? groups : groups
    .map((g) => ({ ...g, posts: g.posts.filter((p) => p.destination_id === dest || g.bloc?.destination_id === dest) }))
    .filter((g) => g.posts.length || g.bloc?.destination_id === dest);
  const shownPublished = dest === "tous" ? published : published.filter((p) => p.destination_id === dest);
  const usedDest = destinations.filter((d) => posts.some((p) => p.destination_id === d.id) || blocs.some((b) => b.destination_id === d.id));

  const cells: Cell[] = [];
  for (const g of visible) {
    if (mode === "feed") cells.push({ kind: "label", group: g });
    for (const p of g.posts) cells.push({ kind: "post", post: p, group: g.key });
    if (mode === "feed" && g.bloc && g.posts.length < 9) {
      for (let n = g.posts.length; n < 9; n++) cells.push({ kind: "slot", group: g.key, n });
    }
  }

  /* ───── Déplacement d'un post (au sein d'un bloc ou vers un autre bloc) ───── */
  async function dropPost(id: string, overKey: string) {
    const moving = posts.find((p) => p.id === id);
    if (!moving) return;
    let targetGroup: Group | undefined;
    let target: Post | null = null;
    if (overKey.startsWith("slot:")) {
      targetGroup = groups.find((g) => g.key === overKey.split(":")[1]);
    } else {
      target = posts.find((p) => p.id === overKey) ?? null;
      targetGroup = groups.find((g) => g.posts.some((p) => p.id === overKey));
    }
    if (!targetGroup || target?.id === id) return;
    const list = targetGroup.posts;
    const after = !!target && list.findIndex((p) => p.id === id) > -1 && list.findIndex((p) => p.id === id) < list.findIndex((p) => p.id === target!.id);
    const position = between(list, id, target, after);
    const bloc_id = targetGroup.bloc?.id ?? null;
    setPosts((all) => all.map((p) => (p.id === id ? { ...p, position, bloc_id } : p)));
    await supabase.from("posts").update({ position, bloc_id }).eq("id", id);
  }

  const sortedBlocs = [...blocs].sort(byPos);
  async function moveBloc(id: string, dir: -1 | 1) {
    const i = sortedBlocs.findIndex((b) => b.id === id);
    const target = sortedBlocs[i + dir];
    if (!target) return;
    const position = between(sortedBlocs, id, target, dir === 1);
    setBlocs((all) => all.map((b) => (b.id === id ? { ...b, position } : b)));
    await supabase.from("blocs").update({ position }).eq("id", id);
  }

  const keyAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-key]")?.dataset.key ?? null;
  const dragHandlers = (id: string, enabled: boolean, onDrop: (id: string, over: string) => void) => enabled ? {
    onPointerDown: (e: React.PointerEvent) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); setDrag({ id, over: null }); },
    onPointerMove: (e: React.PointerEvent) => { if (drag) { const k = keyAt(e.clientX, e.clientY); if (k !== drag.over) setDrag({ ...drag, over: k }); } },
    onPointerUp: () => { if (drag?.over) onDrop(drag.id, drag.over); setDrag(null); },
    onPointerCancel: () => setDrag(null),
  } : {};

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
        <button className={mode === "apercu" ? "on" : ""} onClick={() => { setMode("apercu"); setReorder(false); }}>Aperçu</button>
        <button className={mode === "blocs" ? "on" : ""} onClick={() => { setMode("blocs"); setReorder(false); }}>Blocs</button>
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
          <button className={`link-btn ${reorder ? "on" : ""}`} onClick={() => setReorder((v) => !v)}><Icon name="move" size={16} /> {reorder ? "Terminé" : "Déplacer des posts"}</button>
        </div>
      )}
      {reorder && <p className="hint feed-hint">Faites glisser un post sur un autre (ou sur une case vide d'un bloc) pour le déplacer.</p>}

      {mode === "blocs" ? (
        <>
          <p className="hint feed-hint">Les flèches montent ou descendent un bloc entier dans le feed : ses posts le suivent. Le bloc du haut sera publié en dernier.</p>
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
                    {Array.from({ length: Math.max(9, bp.length) }, (_, n) => {
                      const p = bp[n];
                      if (p) return (
                        <button key={p.id} className="nine-cell" onClick={() => onOpen(p)}>
                          <Photo src={p.photos[0]} label={p.title || ""} />
                        </button>
                      );
                      return n === bp.length
                        ? <button key={`e${n}`} className="nine-cell empty add" aria-label="Ajouter un post à ce bloc" onClick={() => onOpen({ bloc_id: b.id, destination_id: b.destination_id })}><Icon name="plus" size={18} /></button>
                        : <span key={`e${n}`} className="nine-cell empty" />;
                    })}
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
        <ul className={`feed ${reorder ? "reordering" : ""}`}>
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
              const key = `slot:${c.group}:${c.n}`;
              const over = drag?.over === key;
              const bloc = blocs.find((b) => b.id === c.group);
              return (
                <li key={key} data-key={key} className={`feed-slot ${over ? "over" : ""}`}>
                  {!reorder && c.n === groups.find((g) => g.key === c.group)?.posts.length && (
                    <button onClick={() => onOpen({ bloc_id: c.group, destination_id: bloc?.destination_id ?? null })} aria-label="Ajouter un post à ce bloc"><Icon name="plus" size={18} /></button>
                  )}
                </li>
              );
            }
            const p = c.post;
            const over = drag?.over === p.id && drag.id !== p.id;
            return (
              <li key={p.id} data-key={p.id} className={`upcoming ${drag?.id === p.id ? "dragging" : ""} ${over ? "over" : ""}`}
                {...dragHandlers(p.id, reorder, dropPost)}>
                <button className="feed-tile" onClick={() => !reorder && onOpen(p)} tabIndex={reorder ? -1 : 0}>
                  <Photo src={p.photos[0]} label={p.title || destName(p.destination_id) || "Post"} />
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
                    <Photo src={p.photos[0]} label={p.title || "Post"} />
                  </button>
                </li>
              ))}
            </>
          )}
        </ul>
      )}
    </div>
  );
}
