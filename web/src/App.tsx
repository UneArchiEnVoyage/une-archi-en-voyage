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
import { Filters, applyFilters, emptyFilters, type FilterState } from "./components/Filters";
import { Icon } from "./components/Icon";

type Tab = "carte" | "liste" | "valider" | "reglages";

/** Lien reçu par le menu Partager d'Android (?partage&url=…&text=…) */
function readSharedLink(): string | undefined {
  const params = new URLSearchParams(window.location.search);
  if (!params.has("partage")) return undefined;
  const value = [params.get("url"), params.get("text"), params.get("title")].filter(Boolean).join(" ");
  window.history.replaceState(null, "", window.location.pathname);
  return value || undefined;
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<Tab>("carte");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filters, setFilters] = useState<FilterState>(emptyFilters);
  const [showFilters, setShowFilters] = useState(false);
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
  const active = filters.q || filters.categories.length || filters.statuses.length || filters.country;

  if (!configured) return <main className="login"><div className="login-inner"><h1>Configuration manquante</h1><p>Les adresses Supabase ne sont pas encore renseignées.</p></div></main>;
  if (!ready) return null;
  if (!session) return <Login />;

  return (
    <div className={`app tab-${tab}`}>
      <header className="topbar">
        <div className="brand">Une archi <em>en voyage</em></div>
        {(tab === "carte" || tab === "liste") && (
          <button className={`icon-btn ${active ? "dot" : ""}`} onClick={() => setShowFilters((v) => !v)} aria-label="Filtres">
            <Icon name="filter" />
          </button>
        )}
      </header>

      {(tab === "carte" || tab === "liste") && showFilters && (
        <Filters places={places} value={filters} onChange={setFilters} />
      )}

      <main className="content">
        {tab === "carte" && (
          <>
            <MapView places={visible} onSelect={select} focus={selected} />
            <p className="map-count">{visible.length} lieu{visible.length > 1 ? "x" : ""}</p>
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
        <button className={tab === "liste" ? "on" : ""} onClick={() => setTab("liste")}><Icon name="list" /><span>Lieux</span></button>
        <button className="add" onClick={() => setAdding(true)} aria-label="Ajouter un lien"><Icon name="plus" size={24} /></button>
        <button className={tab === "valider" ? "on" : ""} onClick={() => setTab("valider")}>
          <Icon name="inbox" /><span>À valider</span>
          {suggestions.length > 0 && <b className="badge">{suggestions.length}</b>}
        </button>
        <button className={tab === "reglages" ? "on" : ""} onClick={() => setTab("reglages")}><Icon name="settings" /><span>Réglages</span></button>
      </nav>
    </div>
  );
}
