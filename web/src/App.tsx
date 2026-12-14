import { OfflineBanner } from "./components/OfflineBanner";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { configured, supabase } from "./supabase";
import { useData } from "./useData";
import type { Place } from "./model";
import { Login } from "./components/Login";
import { MapView } from "./components/MapView";
import { PlaceSheet } from "./components/PlaceSheet";
import { PlaceList } from "./components/PlaceList";
import { Inbox } from "./components/Inbox";
import { AddLink } from "./components/AddLink";
import { Settings } from "./components/Settings";
import { CategoryChips, Filters, applyFilters, emptyFilters, type FilterState } from "./components/Filters";
import { PlaceStrip } from "./components/PlaceList";
import { Icon } from "./components/Icon";
import { GoogleExplore } from "./components/GoogleExplore";
import { useStudio } from "./studio/useStudio";
import type { Post } from "./studio/model";
import { Home } from "./studio/Home";
import { Feed } from "./studio/Feed";
import { PostEditor } from "./studio/PostEditor";
import { Destinations } from "./studio/Destinations";
import { Calendar } from "./studio/Calendar";
import { Ideas } from "./studio/Ideas";
import { syncLocalPhotos } from "./studio/localPhotos";
import { TravelMap } from "./studio/TravelMap";

type Tab = "accueil" | "feed" | "destinations" | "calendrier" | "idees" | "carte" | "liste" | "valider" | "reglages";
const PLACE_TABS: Tab[] = ["carte", "liste", "valider"];

/** Lien reçu par le menu Partager d'Android (?partage&url=…&text=…) */
function readSharedLink(): string | undefined {
  const params = new URLSearchParams(window.location.search);
  if (!params.has("partage")) return undefined;
  const value = [params.get("url"), params.get("text"), params.get("title")].filter(Boolean).join(" ");
  window.history.replaceState(null, "", window.location.pathname);
  return value || undefined;
}

/** Titre du panneau : la ville la plus représentée parmi les lieux affichés. */
function sheetTitle(places: Place[]): string {
  const counts = new Map<string, number>();
  for (const p of places) {
    const key = p.destination ?? p.city;
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= places.length / 2 ? best[0] : "Mes lieux";
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(window.location.search).has("partage") ? "carte" : "accueil"));
  const [editing, setEditing] = useState<Partial<Post> | null>(null);
  const [menu, setMenu] = useState(false);
  const [openDest, setOpenDest] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filters, setFilters] = useState<FilterState>(emptyFilters);
  const [sheetOpen, setSheetOpen] = useState(true);
  const [explore, setExplore] = useState(false);
  const [sharedLink] = useState(readSharedLink);
  const [adding, setAdding] = useState<boolean>(Boolean(sharedLink));

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setReady(true); });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const { places, suggestions, shares, reload } = useData(session?.user.id);
  const visible = useMemo(() => applyFilters(places, filters), [places, filters]);
  const selected = places.find((p) => p.id === selectedId) ?? null;
  const studio = useStudio(session?.user.id);
  // Envoie dans l'espace privé les photos restées sur cet appareil, pour les voir partout.
  useEffect(() => {
    if (!session?.user.id) return;
    const t = setTimeout(() => { syncLocalPhotos().then((n) => { if (n) studio.reload(); }).catch(() => undefined); }, 1500);
    return () => clearTimeout(t);
  }, [session?.user.id]);
  const select = useCallback((p: Place) => setSelectedId(p.id), []);

  if (!configured) return <main className="login"><div className="login-inner"><h1>Configuration manquante</h1><p>Les adresses Supabase ne sont pas encore renseignées.</p></div></main>;
  if (!ready) return null;
  if (!session) return <Login />;

  return (
    <div className={`app tab-${tab}`}>
      {tab === "liste" && (
        <header className="page-head carnet-head">
          <button className="link-btn back-link" onClick={() => setTab("carte")}><Icon name="back" size={16} /> Carte</button>
          <h1>Carnet</h1>
          <Filters places={places} value={filters} onChange={setFilters} />
        </header>
      )}

      <OfflineBanner />
      <main className="content">
        {studio.missingTables && !PLACE_TABS.includes(tab) && tab !== "reglages" && (
          <p className="notice error setup-note">Le studio n'est pas encore activé : lancez le fichier « studio » dans l'éditeur SQL de Supabase, puis rouvrez l'appli.</p>
        )}
        {!studio.missingTables && studio.missingBlocs && studio.ready && !PLACE_TABS.includes(tab) && tab !== "reglages" && (
          <p className="notice error setup-note">Les blocs de 9 ne sont pas encore activés : lancez le fichier « blocs » dans l'éditeur SQL de Supabase, puis rouvrez l'appli.</p>
        )}
        {["feed", "destinations", "calendrier", "idees", "liste"].includes(tab) && (
          <header className="home-top page-menu">
            <button className="home-icon menu" onClick={() => setMenu(true)} aria-label="Ouvrir le menu"><span /><span /></button>
            <button className="home-brand" onClick={() => setTab("accueil")}>Une archi en voyage</button>
            <button className="home-icon add" onClick={() => setEditing({})} aria-label="Nouveau post"><Icon name="plus" size={18} /></button>
          </header>
        )}
        {tab === "accueil" && <Home destinations={studio.destinations} posts={studio.posts} blocs={studio.blocs}
          onOpenDest={(id) => { setOpenDest(id); setTab("destinations"); }} onAllDest={() => setTab("destinations")}
          onNewPost={() => setEditing({})} onSettings={() => setMenu(true)} />}
        {tab === "feed" && <Feed posts={studio.posts} blocs={studio.blocs} destinations={studio.destinations} setPosts={studio.setPosts}
          setBlocs={studio.setBlocs} onOpen={setEditing} onAccount={() => setTab("reglages")} />}
        {tab === "destinations" && <Destinations destinations={studio.destinations} posts={studio.posts} ideas={studio.ideas}
          collabs={studio.collabs} blocs={studio.blocs} onOpenPost={setEditing}
          openRequest={openDest} onOpenHandled={() => setOpenDest(null)} onOpenMap={() => setTab("carte")} />}
        {tab === "calendrier" && <Calendar posts={studio.posts} destinations={studio.destinations} onOpen={setEditing} setPosts={studio.setPosts}
          onNew={(d) => { const at = new Date(d); at.setHours(18, 0, 0, 0); setEditing({ scheduled_at: at.toISOString() }); }} />}
        {tab === "idees" && <Ideas ideas={studio.ideas} destinations={studio.destinations} onMakePost={setEditing} />}
        {tab === "carte" && <TravelMap destinations={studio.destinations} onMenu={() => setMenu(true)} onBack={() => setTab("destinations")} onOpen={(id) => { setOpenDest(id); setTab("destinations"); }} />}
        {tab === "liste" && <PlaceList places={visible} onSelect={select} />}
        {tab === "valider" && <button className="link-btn back-link page-back" onClick={() => setTab("carte")}><Icon name="back" size={16} /> Carte</button>}
        {tab === "valider" && <Inbox suggestions={suggestions} shares={shares} places={places} reload={reload} />}
        {tab === "reglages" && <button className="link-btn back-link page-back" onClick={() => setTab("accueil")}><Icon name="back" size={16} /> Accueil</button>}
        {tab === "reglages" && <Settings places={places} email={session.user.email} />}
      </main>

      {selected && <PlaceSheet place={selected} onClose={() => setSelectedId(null)} />}
      {editing && <PostEditor post={editing} destinations={studio.destinations} blocs={studio.blocs} allPosts={studio.posts} onClose={() => { setEditing(null); studio.reload(); }} />}
      {adding && <AddLink initial={sharedLink} onClose={() => setAdding(false)} />}

      {menu && <SideMenu tab={tab} onClose={() => setMenu(false)} onGo={(t) => { setTab(t); setMenu(false); }}
        destinations={studio.destinations} posts={studio.posts} ideas={studio.ideas} />}

      <nav className="tabbar" aria-label="Navigation">
        <button className={tab === "accueil" ? "on" : ""} onClick={() => setTab("accueil")} aria-label="Accueil"><Icon name="home" /></button>
        <button className={tab === "feed" ? "on" : ""} onClick={() => setTab("feed")} aria-label="Feed"><Icon name="grid" /></button>
        <button className={tab === "destinations" || tab === "liste" || tab === "valider" ? "on" : ""} onClick={() => setTab("destinations")} aria-label="Destinations"><Icon name="pin" /></button>
        <button className="add" onClick={() => setEditing({})} aria-label="Nouveau post"><Icon name="plus" size={22} /></button>
        <button className={tab === "calendrier" ? "on" : ""} onClick={() => setTab("calendrier")} aria-label="Calendrier"><Icon name="calendar" /></button>
        <button className={tab === "idees" ? "on" : ""} onClick={() => setTab("idees")} aria-label="Idées"><Icon name="bulb" /></button>
        <button className={tab === "carte" ? "on" : ""} onClick={() => setTab("carte")} aria-label="Carte"><Icon name="map" /></button>
      </nav>
    </div>
  );
}

/** Menu latéral (s'ouvre par la gauche) avec un peu plus de détails sur chaque rubrique. */
function SideMenu({ tab, onClose, onGo, destinations, posts, ideas }: {
  tab: Tab; onClose: () => void; onGo: (t: Tab) => void;
  destinations: { id: string; status: string; name: string; department?: string | null; kind: string }[];
  posts: { status: string; scheduled_at: string | null }[]; ideas: { source_url: string | null; photo?: string | null }[];
}) {
  const now = new Date().toISOString();
  const upcoming = posts.filter((p) => p.status !== "publie" && p.scheduled_at && p.scheduled_at >= now).length;
  const toDo = posts.filter((p) => p.status !== "publie" && !p.scheduled_at).length;
  const dests = destinations.filter((d) => !(d.kind === "bretagne" && d.name === d.department));
  const done = dests.filter((d) => d.status === "termine").length;
  const inspi = ideas.filter((i) => i.source_url || i.photo).length;
  const s = (n: number, w: string) => `${n} ${w}${n > 1 ? "s" : ""}`;
  const items: { t: Tab; icon: Parameters<typeof Icon>[0]["name"]; label: string; sub: string }[] = [
    { t: "accueil", icon: "home", label: "Accueil", sub: "La une et le carnet" },
    { t: "feed", icon: "grid", label: "Feed", sub: `${s(upcoming, "post")} programmé${upcoming > 1 ? "s" : ""}` },
    { t: "destinations", icon: "pin", label: "Destinations", sub: `${s(dests.length, "destination")} · ${done} faite${done > 1 ? "s" : ""}` },
    { t: "calendrier", icon: "calendar", label: "Calendrier", sub: toDo ? `${s(toDo, "post")} sans date` : "Tout est daté" },
    { t: "idees", icon: "bulb", label: "Idées & inspirations", sub: `${s(inspi, "inspiration")} · ${s(ideas.length - inspi, "idée")}` },
    { t: "carte", icon: "map", label: "Carte des voyages", sub: `${done} lieu${done > 1 ? "x" : ""} visité${done > 1 ? "s" : ""}` },
  ];
  return (
    <div className="side-backdrop" onClick={onClose}>
      <aside className="side-menu" onClick={(e) => e.stopPropagation()} aria-label="Menu">
        <div className="side-head">
          <img src={`${import.meta.env.BASE_URL}icon-192.png`} alt="" />
          <button className="side-close" onClick={onClose} aria-label="Fermer le menu"><Icon name="close" size={20} /></button>
        </div>
        <p className="side-title">Une archi<br /><em>en voyage</em></p>
        <p className="side-handle">@unearchienvoyage</p>
        <nav className="side-items">
          {items.map((it) => (
            <button key={it.t} className={tab === it.t ? "on" : ""} onClick={() => onGo(it.t)}>
              <span className="side-ic"><Icon name={it.icon} size={18} /></span>
              <span><b>{it.label}</b><small>{it.sub}</small></span>
            </button>
          ))}
        </nav>
        <button className={`side-settings ${tab === "reglages" ? "on" : ""}`} onClick={() => onGo("reglages")}>
          <span className="side-ic"><Icon name="settings" size={18} /></span>
          <span><b>Réglages</b><small>Instagram, ChatGPT, sauvegarde</small></span>
        </button>
      </aside>
    </div>
  );
}
