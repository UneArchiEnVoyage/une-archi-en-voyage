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

type Tab = "carte" | "liste" | "valider" | "reglages";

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
  const [tab, setTab] = useState<Tab>("carte");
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
  const select = useCallback((p: Place) => setSelectedId(p.id), []);

  if (!configured) return <main className="login"><div className="login-inner"><h1>Configuration manquante</h1><p>Les adresses Supabase ne sont pas encore renseignées.</p></div></main>;
  if (!ready) return null;
  if (!session) return <Login />;

  return (
    <div className={`app tab-${tab}`}>
      {tab === "liste" && (
        <header className="page-head carnet-head">
          <h1>Carnet</h1>
          <Filters places={places} value={filters} onChange={setFilters} />
        </header>
      )}

      <main className="content">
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
                <button className="round-btn" onClick={() => setTab("reglages")} aria-label="Mon compte">
                  {(session.user.email ?? "M").slice(0, 1).toUpperCase()}
                </button>
              </div>
              <div className="chips">
                <button className="chip explore-chip" onClick={() => setExplore(true)}>Explorer sur Google Maps</button>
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
        {tab === "valider" && <Inbox suggestions={suggestions} shares={shares} places={places} reload={reload} />}
        {tab === "reglages" && <Settings places={places} email={session.user.email} />}
      </main>

      {selected && <PlaceSheet place={selected} onClose={() => setSelectedId(null)} />}
      {adding && <AddLink initial={sharedLink} onClose={() => setAdding(false)} />}

      <nav className="tabbar">
        <button className={tab === "carte" ? "on" : ""} onClick={() => setTab("carte")}><Icon name="map" /><span>Carte</span></button>
        <button className={tab === "liste" ? "on" : ""} onClick={() => setTab("liste")}><Icon name="list" /><span>Carnet</span></button>
        <button className="add" onClick={() => setAdding(true)} aria-label="Ajouter un lien"><Icon name="plus" size={24} /></button>
        <button className={tab === "valider" ? "on" : ""} onClick={() => setTab("valider")}>
          <Icon name="inbox" /><span>À trier</span>
          {suggestions.length > 0 && <b className="badge">{suggestions.length}</b>}
        </button>
        <button className={tab === "reglages" ? "on" : ""} onClick={() => setTab("reglages")}><Icon name="user" /><span>Moi</span></button>
      </nav>
    </div>
  );
}
