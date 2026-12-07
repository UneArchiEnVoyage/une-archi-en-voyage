import { useState } from "react";
import { Icon } from "../components/Icon";
import { statusLabel, type Destination, type Post } from "./model";
import { Photo } from "./Photo";

const MONTHS = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];
const WEEK = ["L", "M", "M", "J", "V", "S", "D"];
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

export function Calendar({ posts, destinations, onOpen, onNew }: {
  posts: Post[]; destinations: Destination[]; onOpen: (p: Partial<Post>) => void; onNew: (date: Date) => void;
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

  return (
    <div className="studio-page">
      <header className="studio-head">
        <div><p className="eyebrow">Planning</p><h1>Calendrier</h1></div>
      </header>
      <div className="cal-nav">
        <button className="icon-btn" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} aria-label="Mois précédent"><Icon name="back" /></button>
        <h3>{MONTHS[month.getMonth()]} {month.getFullYear()}</h3>
        <button className="icon-btn flip" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} aria-label="Mois suivant"><Icon name="back" /></button>
      </div>
      <div className="cal">
        {WEEK.map((w, i) => <span key={i} className="cal-w">{w}</span>)}
        {cells.map((c, i) => {
          if (!c) return <span key={i} />;
          const list = byDay.get(dayKey(c)) ?? [];
          const isToday = dayKey(c) === dayKey(today);
          const isSel = dayKey(c) === dayKey(day);
          return (
            <button key={i} className={`cal-d ${isToday ? "today" : ""} ${isSel ? "sel" : ""}`} onClick={() => setDay(c)}>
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
      {dayPosts.length === 0 ? <p className="hint">Rien de prévu ce jour-là.</p> : <PostRows posts={dayPosts} dest={dest} onOpen={onOpen} />}

      {undated.length > 0 && (
        <>
          <div className="section-row"><h3>Pas encore datés</h3><span className="muted">{undated.length}</span></div>
          <PostRows posts={undated} dest={dest} onOpen={onOpen} />
        </>
      )}
    </div>
  );
}

function PostRows({ posts, dest, onOpen }: { posts: Post[]; dest: (id: string | null) => string | undefined; onOpen: (p: Post) => void }) {
  return (
    <ul className="post-rows">
      {posts.map((p) => (
        <li key={p.id}>
          <button onClick={() => onOpen(p)}>
            <span className="post-thumb"><Photo src={p.photos[0]} /></span>
            <span className="post-text">
              <b>{p.title || p.rubrique || "Post sans titre"}</b>
              <small>{[dest(p.destination_id), p.scheduled_at && new Date(p.scheduled_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })].filter(Boolean).join(" · ")}</small>
            </span>
            <span className={`status-pill s-${p.status}`}>{statusLabel(p.status)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
