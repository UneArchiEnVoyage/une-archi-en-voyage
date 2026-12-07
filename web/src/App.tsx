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
import { Feed } from "./studio/Feed";
import { PostEditor } from "./studio/PostEditor";
import { Destinations } from "./studio/Destinations";
import { Calendar } from "./studio/Calendar";
import { Ideas } from "./studio/Ideas";
import { syncLocalPhotos } from "./studio/localPhotos";

type Tab = "feed" | "destinations" | "calendrier" | "idees" | "carte" | "liste" | "valider" | "reglages";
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
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(window.location.search).has("partage") ? "carte" : "feed"));
  const [editing, setEditing] = useState<Partial<Post> | null>(null);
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

      <main className="content">
        {studio.missingTables && !PLACE_TABS.includes(tab) && tab !== "reglages" && (
          <p className="notice error setup-note">Le studio n'est pas encore activé : lancez le fichier « studio » dans l'éditeur SQL de Supabase, puis rouvrez l'appli.</p>
        )}
        {!studio.missingTables && studio.missingBlocs && studio.ready && !PLACE_TABS.includes(tab) && tab !== "reglages" && (
          <p className="notice error setup-note">Les blocs de 9 ne sont pas encore activés : lancez le fichier « blocs » dans l'éditeur SQL de Supabase, puis rouvrez l'appli.</p>
        )}
        {tab === "feed" && <Feed posts={studio.posts} blocs={studio.blocs} destinations={studio.destinations} setPosts={studio.setPosts}
          setBlocs={studio.setBlocs} onOpen={setEditing} onAccount={() => setTab("reglages")} />}
        {tab === "destinations" && <Destinations destinations={studio.destinations} posts={studio.posts} ideas={studio.ideas}
          collabs={studio.collabs} blocs={studio.blocs} onOpenPost={setEditing} onOpenMap={() => setTab("carte")} />}
        {tab === "calendrier" && <Calendar posts={studio.posts} destinations={studio.destinations} onOpen={setEditing}
          onNew={(d) => { const at = new Date(d); at.setHours(18, 0, 0, 0); setEditing({ scheduled_at: at.toISOString() }); }} />}
        {tab === "idees" && <Ideas ideas={studio.ideas} destinations={studio.destinations} onMakePost={setEditing} />}
        {tab === "carte" && explore && <GoogleExplore onBack={() => setExplore(false)} />}
        {tab === "carte" && !explore && (
          <>
            <MapView places={visible} onSelect={select} focus={selected} />
            <div className="floating-top">
              <div className="search-row">
                <label className="search">
                  <Icon name="search" size={18} />
                  <input value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })}
                    placeholder="Une ville, un café, à visiter…" aria-label="Rechercher" />
                </label>
                <button className="round-btn" onClick={() => setTab("destinations")} aria-label="Retour au studio"><Icon name="back" /></button>
              </div>
              <div className="chips">
                <button className="chip explore-chip" onClick={() => setExplore(true)}>Explorer sur Google Maps</button>
                <button className="chip" onClick={() => setAdding(true)}><Icon name="plus" size={14} /> Ajouter un lieu</button>
                <button className="chip" onClick={() => setTab("liste")}>Carnet</button>
                {suggestions.length > 0 && <button className="chip" onClick={() => setTab("valider")}>À trier ({suggestions.length})</button>}
              </div>
              <CategoryChips places={places} value={filters} onChange={setFilters} />
            </div>
            <section className={`map-sheet ${sheetOpen ? "" : "closed"}`} aria-label="Lieux affichés">
              <button className="sheet-handle" onClick={() => setSheetOpen((v) => !v)} aria-label={sheetOpen ? "Réduire" : "Agrandir"}><span /></button>
              <div className="sheet-head">
                <h2>{sheetTitle(visible)}</h2>
                <span>{visible.length} lieu{visible.length > 1 ? "x" : ""}{suggestions.length ? ` · ${suggestions.length} à trier` : ""}</span>
              </div>
              <PlaceStrip places={visible} onSelect={select} />
            </section>
          </>
        )}
        {tab === "liste" && <PlaceList places={visible} onSelect={select} />}
        {tab === "valider" && <button className="link-btn back-link page-back" onClick={() => setTab("carte")}><Icon name="back" size={16} /> Carte</button>}
        {tab === "valider" && <Inbox suggestions={suggestions} shares={shares} places={places} reload={reload} />}
        {tab === "reglages" && <button className="link-btn back-link page-back" onClick={() => setTab("feed")}><Icon name="back" size={16} /> Studio</button>}
        {tab === "reglages" && <Settings places={places} email={session.user.email} />}
      </main>

      {selected && <PlaceSheet place={selected} onClose={() => setSelectedId(null)} />}
      {editing && <PostEditor post={editing} destinations={studio.destinations} blocs={studio.blocs} onClose={() => { setEditing(null); studio.reload(); }} />}
      {adding && <AddLink initial={sharedLink} onClose={() => setAdding(false)} />}

      <nav className="tabbar">
        <button className={tab === "feed" ? "on" : ""} onClick={() => setTab("feed")}><Icon name="grid" /><span>Feed</span></button>
        <button className={tab === "destinations" || PLACE_TABS.includes(tab) ? "on" : ""} onClick={() => setTab("destinations")}><Icon name="pin" /><span>Destinations</span></button>
        <button className="add" onClick={() => setEditing({})} aria-label="Nouveau post"><Icon name="plus" size={24} /></button>
        <button className={tab === "calendrier" ? "on" : ""} onClick={() => setTab("calendrier")}><Icon name="calendar" /><span>Calendrier</span></button>
        <button className={tab === "idees" ? "on" : ""} onClick={() => setTab("idees")}><Icon name="bulb" /><span>Idées</span></button>
      </nav>
    </div>
  );
}
