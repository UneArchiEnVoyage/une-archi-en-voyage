import { useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { Icon } from "../components/Icon";
import { shortDate, type Destination, type Post } from "./model";

interface Props {
  posts: Post[];
  destinations: Destination[];
  setPosts: (fn: (p: Post[]) => Post[]) => void;
  onOpen: (p: Post) => void;
  onNew: () => void;
  onAccount: () => void;
  initial: string;
}

/** Ordre du feed : comme sur Instagram, le plus récent en haut à gauche. */
function feedOrder(posts: Post[]): Post[] {
  const upcoming = posts.filter((p) => p.status !== "publie").sort((a, b) => b.position - a.position);
  const published = posts.filter((p) => p.status === "publie").sort((a, b) => b.position - a.position);
  return [...upcoming, ...published];
}

export function Feed({ posts, destinations, setPosts, onOpen, onNew, onAccount, initial }: Props) {
  const [bloc, setBloc] = useState<string>("tous");
  const [reorder, setReorder] = useState(false);
  const [drag, setDrag] = useState<{ id: string; over: number } | null>(null);
  const gridRef = useRef<HTMLUListElement>(null);

  const ordered = useMemo(() => feedOrder(posts), [posts]);
  const shown = bloc === "tous" ? ordered : ordered.filter((p) => p.destination_id === bloc);
  const upcoming = shown.filter((p) => p.status !== "publie");
  const published = shown.filter((p) => p.status === "publie");
  const destName = (id: string | null) => destinations.find((d) => d.id === id)?.name;
  const usedDest = destinations.filter((d) => posts.some((p) => p.destination_id === d.id));

  /** Déplace un post à la place `to` parmi les posts à venir affichés, en recalculant sa position. */
  async function move(id: string, to: number) {
    const list = upcoming.filter((p) => p.id !== id);
    const before = list[to - 1];
    const after = list[to];
    let pos: number;
    if (!before && !after) return;
    if (!before) pos = after.position + 1000;
    else if (!after) pos = before.position - 1000;
    else pos = (before.position + after.position) / 2;
    setPosts((all) => all.map((p) => (p.id === id ? { ...p, position: pos } : p)));
    await supabase.from("posts").update({ position: pos }).eq("id", id);
  }

  function indexAt(x: number, y: number): number | null {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-idx]");
    return el ? Number(el.dataset.idx) : null;
  }

  return (
    <div className="studio-page">
      <header className="studio-head">
        <div>
          <p className="eyebrow">@unearchienvoyage</p>
          <h1>Mon feed</h1>
        </div>
        <button className="round-btn" onClick={onAccount} aria-label="Mon compte">{initial}</button>
      </header>

      <div className="chips studio-chips">
        <button className={`chip ${bloc === "tous" ? "on" : ""}`} onClick={() => setBloc("tous")}>Tout</button>
        {usedDest.map((d) => (
          <button key={d.id} className={`chip ${bloc === d.id ? "on" : ""}`} onClick={() => setBloc(d.id)}>{d.name}</button>
        ))}
      </div>

      {upcoming.length > 0 && (
        <div className="feed-bar">
          <span>{upcoming.length} à venir</span>
          <button className={`link-btn ${reorder ? "on" : ""}`} onClick={() => setReorder((v) => !v)}>
            <Icon name="move" size={16} /> {reorder ? "Terminé" : "Réorganiser"}
          </button>
        </div>
      )}
      {reorder && <p className="hint feed-hint">Faites glisser un post à venir pour tester l'ordre de votre feed.</p>}

      {shown.length === 0 ? (
        <div className="empty">
          <p>Votre feed est vide.</p>
          <button className="btn primary" onClick={onNew}><Icon name="plus" size={18} /> Préparer un post</button>
        </div>
      ) : (
        <ul className={`feed ${reorder ? "reordering" : ""}`} ref={gridRef}>
          {shown.map((p, i) => {
            const isUpcoming = p.status !== "publie";
            const dragging = drag?.id === p.id;
            const over = drag && drag.over === i && !dragging;
            return (
              <li key={p.id} data-idx={isUpcoming ? i : undefined}
                className={`${isUpcoming ? "upcoming" : ""} ${dragging ? "dragging" : ""} ${over ? "over" : ""}`}
                onPointerDown={(e) => {
                  if (!reorder || !isUpcoming) return;
                  (e.target as HTMLElement).setPointerCapture(e.pointerId);
                  setDrag({ id: p.id, over: i });
                }}
                onPointerMove={(e) => {
                  if (!drag) return;
                  const idx = indexAt(e.clientX, e.clientY);
                  if (idx !== null && idx !== drag.over) setDrag({ ...drag, over: idx });
                }}
                onPointerUp={() => {
                  if (drag) {
                    if (drag.over !== upcoming.findIndex((x) => x.id === drag.id)) move(drag.id, drag.over);
                    setDrag(null);
                  }
                }}
                onPointerCancel={() => setDrag(null)}
              >
                <button className="feed-tile" onClick={() => !reorder && onOpen(p)} tabIndex={reorder ? -1 : 0}>
                  {p.photos[0] ? <img src={p.photos[0]} alt="" loading="lazy" draggable={false} /> : <span className="feed-empty">{p.title || destName(p.destination_id) || "Post"}</span>}
                  {p.photos.length > 1 && <i className="feed-multi" aria-label="Carrousel" />}
                  {isUpcoming && <b className="feed-date">{p.scheduled_at ? shortDate(p.scheduled_at) : "à dater"}</b>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {published.length === 0 && upcoming.length > 0 && (
        <p className="hint feed-hint">Vos posts publiés apparaîtront ici quand vous les marquerez « Publié » (ou quand on reliera Instagram).</p>
      )}
    </div>
  );
}
