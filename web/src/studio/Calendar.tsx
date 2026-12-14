import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { postName, statusLabel, type Destination, type Post } from "./model";
import { Photo } from "./Photo";
import { useLongPressDrag } from "./useLongPressDrag";
import { moveToDate, sameTimeOn } from "./dateSync";

const MONTHS = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];
const WEEK = ["L", "M", "M", "J", "V", "S", "D"];
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function Calendar({ posts, destinations, onOpen, onNew, setPosts }: {
  posts: Post[]; destinations: Destination[]; onOpen: (p: Partial<Post>) => void; onNew: (date: Date) => void;
  setPosts: (fn: (p: Post[]) => Post[]) => void;
}) {
  const today = new Date();
  const [month, setMonth] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const [day, setDay] = useState<Date>(today);

  const byDay = new Map<string, Post[]>();
  for (const p of posts) {
    if (!p.scheduled_at) continue;
    const k = dayKey(new Date(p.scheduled_at));
    byDay.set(k, [...(byDay.get(k) ?? []), p]);
  }
  const first = (month.getDay() + 6) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))];
  const dayPosts = byDay.get(dayKey(day)) ?? [];
  const undated = posts.filter((p) => !p.scheduled_at && p.status !== "publie");
  const dest = (id: string | null) => destinations.find((d) => d.id === id)?.name;

  // Appui long sur une publication, puis glisser sur un autre jour : l'heure est conservée, le feed suit la nouvelle date.
  const { drag, handlers, wasDrag } = useLongPressDrag(async (id, target) => {
    const p = posts.find((x) => x.id === id);
    if (!p || target.startsWith("mois-")) return;
    const iso = sameTimeOn(target, p.scheduled_at);
    if (iso === p.scheduled_at) return;
    setDay(new Date(`${target}T12:00:00`));
    const updates = await moveToDate(posts, id, iso);
    setPosts((all) => all.map((x) => { const u = updates.find((y) => y.id === x.id); return u ? { ...x, ...u.patch } : x; }));
  });
  const dragged = drag ? posts.find((p) => p.id === drag.id) : null;
  // En glissant sur les flèches du mois, on change de mois (pour déplacer vers le mois suivant ou précédent).
  const overNav = drag?.over === "mois-prev" || drag?.over === "mois-next" ? drag.over : null;
  useEffect(() => {
    if (!overNav) return;
    const t = setTimeout(() => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + (overNav === "mois-next" ? 1 : -1), 1)), 650);
    return () => clearTimeout(t);
  }, [overNav, month]);

  return (
    <div className="studio-page">
      <header className="studio-head">
        <div><p className="eyebrow">Planning</p><h1>Calendrier</h1></div>
      </header>
      <div className="cal-nav">
        <button className="icon-btn" data-drop="mois-prev" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} aria-label="Mois précédent"><Icon name="back" /></button>
        <h3>{MONTHS[month.getMonth()]} {month.getFullYear()}</h3>
        <button className="icon-btn flip" data-drop="mois-next" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} aria-label="Mois suivant"><Icon name="back" /></button>
      </div>
      <div className="cal">
        {WEEK.map((w, i) => <span key={i} className="cal-w">{w}</span>)}
        {cells.map((c, i) => {
          if (!c) return <span key={i} />;
          const list = byDay.get(dayKey(c)) ?? [];
          const isToday = dayKey(c) === dayKey(today);
          const isSel = dayKey(c) === dayKey(day);
          return (
            <button key={i} data-drop={isoDay(c)} {...(list[0] ? handlers(list[0].id) : {})}
              className={`cal-d ${isToday ? "today" : ""} ${isSel ? "sel" : ""} ${drag?.over === isoDay(c) ? "over" : ""}`}
              onClick={() => { if (!wasDrag()) setDay(c); }}>
              {list[0]?.photos[0] ? <Photo src={list[0].photos[0]} /> : null}
              <span>{c.getDate()}</span>
              {list.length > 0 && !list[0].photos[0] && <i className={`cal-dot s-${list[0].status}`} />}
            </button>
          );
        })}
      </div>

      <div className="section-row">
        <h3>{day.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}</h3>
        <button className="link-btn" onClick={() => onNew(day)}><Icon name="plus" size={16} /> Post</button>
      </div>
      {dayPosts.length === 0 ? <p className="hint">Rien de prévu ce jour-là.</p> : <PostRows posts={dayPosts} dest={dest} onOpen={(p) => { if (!wasDrag()) onOpen(p); }} handlers={handlers} dragging={drag?.id} />}

      {undated.length > 0 && (
        <>
          <div className="section-row"><h3>Pas encore datés</h3><span className="muted">{undated.length}</span></div>
          <PostRows posts={undated} dest={dest} onOpen={(p) => { if (!wasDrag()) onOpen(p); }} handlers={handlers} dragging={drag?.id} />
        </>
      )}
      {drag && dragged && (
        <div className="drag-ghost" style={{ left: drag.x, top: drag.y }}>
          <Photo src={dragged.photos[0]} label={dragged.slot_label || dragged.title || "Post"} />
        </div>
      )}
    </div>
  );
}

function PostRows({ posts, dest, onOpen, handlers, dragging }: {
  posts: Post[]; dest: (id: string | null) => string | undefined; onOpen: (p: Post) => void;
  handlers: (id: string) => object; dragging?: string;
}) {
  return (
    <ul className="post-rows">
      {posts.map((p) => (
        <li key={p.id} {...handlers(p.id)} className={`${dragging === p.id ? "dragging" : ""} no-callout`}>
          <button onClick={() => onOpen(p)}>
            <span className="post-thumb"><Photo src={p.photos[0]} /></span>
            <span className="post-text">
              <b>{postName(p, p.rubrique || "Post sans bloc")}</b>
              <small>{[dest(p.destination_id), p.scheduled_at && new Date(p.scheduled_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })].filter(Boolean).join(" · ")}</small>
            </span>
            <span className={`status-pill s-${p.status}`}>{statusLabel(p.status)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
