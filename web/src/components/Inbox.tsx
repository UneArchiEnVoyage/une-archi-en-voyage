import { useState } from "react";
import { supabase } from "../supabase";
import { sendLink } from "./AddLink";
import { CATEGORIES, categoryOf, platformLabel, type Place, type Share, type Suggestion } from "../model";
import { CategoryIcon, Icon } from "./Icon";

const SHARE_STATUS: Record<Share["status"], string> = {
  en_attente: "En file d'attente",
  en_cours: "Analyse en cours…",
  termine: "Terminé",
  erreur: "Échec",
};

function friendlyError(e: string | null): string {
  if (!e) return "l'analyse n'a pas abouti.";
  if (/saturé|503|UNAVAILABLE|429|RESOURCE_EXHAUSTED/i.test(e)) return "l'IA est saturée pour le moment. Réessayez dans quelques minutes.";
  if (/inaccessible/i.test(e)) return "la publication n'a pas pu être récupérée (privée, supprimée ou bloquée).";
  if (/Aucun lieu/i.test(e)) return "aucun lieu identifiable dans cette publication.";
  if (/interrompue|timed out|Timeout/i.test(e)) return "l'analyse a été interrompue. Réessayez.";
  return e.length > 140 ? "l'analyse a échoué." : e;
}

export function Inbox({ suggestions, shares, places, reload }: { suggestions: Suggestion[]; shares: Share[]; places: Place[]; reload: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const shareById = new Map(shares.map((s) => [s.id, s]));
  const placeById = new Map(places.map((p) => [p.id, p]));
  // Une analyse « en cours » depuis plus de 8 minutes a été interrompue : on la traite comme un échec.
  const stale = (s: Share) => Date.now() - new Date(s.created_at).getTime() > 8 * 60 * 1000;
  const pending = (s: Share) => s.status === "en_attente" || s.status === "en_cours";
  const running = shares.filter((s) => pending(s) && !stale(s));
  const failed = shares
    .filter((s) => s.status === "erreur" || (pending(s) && stale(s)))
    .map((s) => (s.status === "erreur" ? s : { ...s, error: "analyse interrompue" }))
    .slice(0, 3);

  async function accept(s: Suggestion, category: string) {
    setBusy(s.id);
    const share = s.share_id ? shareById.get(s.share_id) : undefined;
    const { error } = await supabase.from("places").insert({
      name: s.name, category, status: "a_decouvrir", lat: s.lat, lng: s.lng, address: s.address,
      city: s.city, region: s.region, department: s.department, country: s.country,
      country_code: s.country_code, continent: s.continent, destination: s.city,
      photo_url: s.photo_url, photo_credit: s.photo_credit, osm_id: s.osm_id, website: s.website,
      notes: s.evidence && !s.evidence.startsWith("Cité dans") ? s.evidence : null,
      source_url: share?.url ?? null, source_platform: share?.platform ?? null,
    });
    if (!error) await supabase.from("suggestions").update({ status: "accepte" }).eq("id", s.id);
    setBusy(null);
    reload();
  }

  const reject = async (s: Suggestion) => { await supabase.from("suggestions").update({ status: "refuse" }).eq("id", s.id); reload(); };

  return (
    <section className="page">
      <header className="page-head">
        <h1>À trier</h1>
        <p className="muted">Les lieux trouvés dans vos partages. Gardez ceux qui vous intéressent.</p>
      </header>

      {running.map((s) => (
        <div key={s.id} className="notice">
          <span className="spinner" aria-hidden="true" /> {platformLabel(s.platform)} · {SHARE_STATUS[s.status]}
        </div>
      ))}
      {failed.map((s) => (
        <div key={s.id} className="notice error">
          <span className="notice-text">{platformLabel(s.platform)} : {friendlyError(s.error)}</span>
          <span className="notice-actions">
            <button className="btn ghost small" onClick={async () => { await supabase.from("shares").delete().eq("id", s.id); reload(); await sendLink(s.url); reload(); }}>Réessayer</button>
            <button className="link-btn" onClick={async () => { await supabase.from("shares").delete().eq("id", s.id); reload(); }}>Masquer</button>
          </span>
        </div>
      ))}

      {suggestions.length === 0 && running.length === 0 && (
        <p className="empty">Rien à valider. Partagez une vidéo TikTok, une publication Instagram ou un lieu Google Maps vers l'application.</p>
      )}

      <ul className="cards">
        {suggestions.filter((s, i, all) => all.findIndex((x) => x.name.toLowerCase() === s.name.toLowerCase()) === i).map((s) => (
          <SuggestionCard key={s.id} s={s} busy={busy === s.id} share={s.share_id ? shareById.get(s.share_id) : undefined}
            duplicate={s.duplicate_of ? placeById.get(s.duplicate_of) : undefined}
            onAccept={(cat) => accept(s, cat)} onReject={() => reject(s)} />
        ))}
      </ul>
    </section>
  );
}

function SuggestionCard({ s, share, duplicate, busy, onAccept, onReject }: {
  s: Suggestion; share?: Share; duplicate?: Place; busy: boolean;
  onAccept: (category: string) => void; onReject: () => void;
}) {
  const [category, setCategory] = useState(s.category);
  const where = [s.city, s.country].filter(Boolean).join(", ");
  return (
    <li className="card">
      <div className="card-photo">
        {s.photo_url ? <img src={s.photo_url} alt="" loading="lazy" /> : <CategoryIcon id={category} size={32} />}
      </div>
      <div className="card-body">
        <p className="eyebrow" style={{ color: categoryOf(category).color }}>
          {platformLabel(share?.platform ?? null)}
        </p>
        <h3>{s.name}</h3>
        {where && <p className="muted">{where}</p>}
        {s.precision === "ville" && <p className="warn">Adresse exacte non trouvée : le point sera placé sur la ville.</p>}
        {s.precision === "inconnu" && <p className="warn">Lieu non situé sur la carte.</p>}
        {duplicate && <p className="warn">Peut-être déjà enregistré : « {duplicate.name} ».</p>}
        {s.evidence && <p className="evidence">{s.evidence}</p>}
        {!s.photo_url && s.precision === "inconnu" && <p className="hint">Adresse et photo en cours de recherche…</p>}
        <div className="card-actions">
          <select aria-label="Catégorie" value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
          <button className="btn ghost" onClick={onReject} disabled={busy}>Ignorer</button>
          <button className="btn primary" onClick={() => onAccept(category)} disabled={busy}>
            <Icon name="check" size={16} /> Garder
          </button>
        </div>
      </div>
    </li>
  );
}
