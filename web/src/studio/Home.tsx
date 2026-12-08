import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { Photo } from "./Photo";
import type { Bloc, Destination, Post } from "./model";

interface Props {
  destinations: Destination[];
  posts: Post[];
  blocs: Bloc[];
  onOpenDest: (id: string) => void;
  onAllDest: () => void;
  onNewPost: () => void;
  onSettings: () => void;
}

const nice = (s: string | null) => (s && s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s);
const isDep = (d: Destination) => d.kind === "bretagne" && !!d.department && d.name === d.department;

/** Nom lisible d'un bloc : sans la destination devant ni « bloc 01 » derrière. */
function blocTitle(name: string, dest: string) {
  let t = name.replace(/\s*bloc\s*\d+\s*$/i, "").trim();
  if (t.toLowerCase() === dest.toLowerCase()) t = "";
  else if (t.toLowerCase().startsWith(dest.toLowerCase() + " ")) t = t.slice(dest.length).trim();
  return t;
}

// L'animation d'arrivée ne se joue qu'à l'ouverture de l'appli, pas à chaque retour sur l'accueil.
let introPlayed = false;

/** Accueil façon magazine : la une (prochain post) puis le carnet des destinations. */
export function Home({ destinations, posts, blocs, onOpenDest, onAllDest, onNewPost, onSettings }: Props) {
  const [intro] = useState(() => { const first = !introPlayed; introPlayed = true; return first; });
  const now = new Date().toISOString();
  const cover = (d: Destination) => d.cover_url ?? posts.find((p) => p.destination_id === d.id && p.photos[0])?.photos[0] ?? null;

  const next = posts.filter((p) => p.status !== "publie" && p.scheduled_at && p.scheduled_at >= now)
    .sort((a, b) => a.scheduled_at!.localeCompare(b.scheduled_at!))[0];
  const nextDest = next ? destinations.find((d) => d.id === next.destination_id) : undefined;
  const destBlocs = nextDest ? blocs.filter((b) => b.destination_id === nextDest.id).sort((a, b) => a.created_at.localeCompare(b.created_at)) : [];
  const nextBloc = next ? destBlocs.find((b) => b.id === next.bloc_id) : undefined;
  const blocNum = nextBloc ? destBlocs.indexOf(nextBloc) + 1 : null;
  const blocName = nextBloc && nextDest ? blocTitle(nextBloc.name, nextDest.name) : "";
  const blocCount = nextBloc ? posts.filter((p) => p.bloc_id === nextBloc.id && p.status !== "publie").length : 0;

  const list = destinations.filter((d) => !isDep(d) && d.kind !== "bretagne")
    .sort((a, b) => Number(!!cover(b)) - Number(!!cover(a)) || (b.start_date ?? "").localeCompare(a.start_date ?? ""));
  const featured = list.slice(0, 4);
  const more = list.slice(4, 10);
  const count = (d: Destination) => {
    const n = blocs.filter((b) => b.destination_id === d.id).length;
    const p = posts.filter((x) => x.destination_id === d.id && x.status !== "publie").length;
    return `${n} bloc${n > 1 ? "s" : ""} · ${p} post${p > 1 ? "s" : ""}`;
  };
  const today = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  const nextDay = next?.scheduled_at ? new Date(next.scheduled_at).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "short" }) : "";

  return (
    <div className={`home ${intro ? "intro" : ""}`}>
      <header className="home-top">
        <button className="home-icon" onClick={onSettings} aria-label="Réglages"><Icon name="settings" size={19} /></button>
        <span className="home-brand">Une archi en voyage</span>
        <button className="home-icon add" onClick={onNewPost} aria-label="Nouveau post"><Icon name="plus" size={18} /></button>
      </header>

      <section className="home-hello">
        <p className="eb">{today}</p>
        <Typed intro={intro} />
      </section>

      {nextDest && (
        <section className="home-une">
          <button className="une-photo" onClick={() => onOpenDest(nextDest.id)} aria-label={`Ouvrir ${nextDest.name}`}>
            <Photo src={cover(nextDest)} label={nextDest.name} />
          </button>
          <div className="une-card">
            <p className="eb">À la une{blocNum ? ` · Bloc ${blocNum}` : ""}</p>
            <p className="une-title">{blocName ? <>{nextDest.name}<br /><em>{blocName}</em></> : nextDest.name}</p>
            <p className="une-sub">Prochain post {nextDay}{nextBloc ? ` · ${blocCount}/9` : ""}</p>
            <button className="une-btn" onClick={() => onOpenDest(nextDest.id)}>Ouvrir le bloc</button>
          </div>
        </section>
      )}

      <div className="home-section">
        <div><p className="eb">Le carnet</p><h2>Destinations</h2></div>
        <button className="link-btn" onClick={onAllDest}>Tout voir</button>
      </div>

      {featured.map((d, i) => (
        <article key={d.id} className={`carnet-row ${i % 2 ? "alt" : ""}`} style={{ animationDelay: `${2.7 + i * 0.25}s` }}>
          <button className={`carnet-photo ${i % 2 ? "" : "arch"}`} onClick={() => onOpenDest(d.id)} aria-label={`Ouvrir ${d.name}`}>
            <Photo src={cover(d)} label={d.name} />
          </button>
          <button className={`carnet-card ${i % 2 ? "dark" : ""}`} onClick={() => onOpenDest(d.id)}>
            <span className="carnet-n">{String(i + 1).padStart(2, "0")}</span>
            <span className="eb">{nice(d.country) ?? "Voyage"}</span>
            <span className="carnet-name">{d.name}</span>
            <span className="carnet-sub">{count(d)}</span>
          </button>
        </article>
      ))}

      {more.length > 0 && (
        <div className="carnet-grid">
          {more.map((d) => (
            <button key={d.id} onClick={() => onOpenDest(d.id)}>
              <span className="carnet-thumb"><Photo src={cover(d)} label={d.name} /></span>
              <span className="carnet-small">{d.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** « Bonjour, Maëlig » qui s'écrit comme si on le tapait (seulement à l'ouverture de l'appli). */
function Typed({ intro }: { intro: boolean }) {
  const a = "Bonjour,", b = "Maëlig", total = a.length + b.length;
  const [n, setN] = useState(intro ? 0 : total);
  useEffect(() => {
    if (n >= total) return;
    const t = setTimeout(() => setN((x) => x + 1), n === 0 ? 350 : n === a.length ? 260 : 85);
    return () => clearTimeout(t);
  }, [n]);
  const part = (txt: string, from: number) => {
    const k = Math.max(0, Math.min(txt.length, n - from));
    return <>{txt.slice(0, k)}<span className="typed-rest">{txt.slice(k)}</span></>;
  };
  const caretOnA = n < a.length;
  return (
    <h1 aria-label="Bonjour, Maëlig">
      {part(a, 0)}{caretOnA && n < total && <i className="caret" />}<br />
      <em>{part(b, a.length)}{!caretOnA && n < total && <i className="caret" />}</em>
    </h1>
  );
}
