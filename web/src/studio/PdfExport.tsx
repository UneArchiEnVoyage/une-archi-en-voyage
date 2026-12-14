import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../supabase";
import { Photo } from "./Photo";
import { tripDates, type Destination, type Post } from "./model";
import type { Stop } from "./Itinerary";
import type { Resa } from "./Reservations";
import type { Line } from "./Budget";

type Kind = "programme" | "carnet";
type Data = { stops: Stop[]; resas: Resa[]; lines: Line[]; posts: Post[]; titles: Record<string, string> };
const SECTIONS: Record<Kind, { id: string; label: string; on: boolean }[]> = {
  programme: [
    { id: "infos", label: "Infos pratiques", on: true }, { id: "jours", label: "Programme jour par jour", on: true },
    { id: "pluie", label: "Alternatives pluie", on: true }, { id: "photos", label: "Photos des lieux", on: true },
    { id: "resas", label: "Réservations", on: true }, { id: "budget", label: "Budget prévisionnel", on: false },
  ],
  carnet: [
    { id: "jours", label: "Journées vécues", on: true }, { id: "photos", label: "Mes photos", on: true },
    { id: "adresses", label: "Mes bonnes adresses", on: true }, { id: "notes", label: "Notes et souvenirs", on: true },
    { id: "budget", label: "Budget réel", on: false },
  ],
};
const DAYS_FR = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const dayDate = (d: Destination, n: number) => {
  if (!d.start_date) return "";
  const x = new Date(d.start_date + "T12:00:00"); x.setDate(x.getDate() + n - 1);
  return `${DAYS_FR[x.getDay()]} ${x.getDate()} ${x.toLocaleDateString("fr-FR", { month: "long" })}`;
};
const eur = (n: number) => `${Math.round(n).toLocaleString("fr-FR")} €`;
const HIDDEN = /^\s*(dates? du voyage|d[ée]partement)\s*:/i;

/** Bouton et fenêtre d'export : choix des rubriques, aperçu, puis impression ou enregistrement en PDF. */
export function PdfExport({ d }: { d: Destination }) {
  const [kind, setKind] = useState<Kind | null>(null);
  return (
    <>
      <div className="pdf-row">
        <span>Exporter en PDF</span>
        <button className="link-btn" onClick={() => setKind("programme")}>Programme</button>
        <button className="link-btn" onClick={() => setKind("carnet")}>Carnet de voyage</button>
      </div>
      {kind && <PdfDialog d={d} kind={kind} onClose={() => setKind(null)} />}
    </>
  );
}

function PdfDialog({ d, kind, onClose }: { d: Destination; kind: Kind; onClose: () => void }) {
  const [sel, setSel] = useState<Record<string, boolean>>(() => Object.fromEntries(SECTIONS[kind].map((s) => [s.id, s.on])));
  const [data, setData] = useState<Data | null>(null);
  const [preview, setPreview] = useState(false);
  const doc = useRef<HTMLDivElement>(null);

  useEffect(() => {
    (async () => {
      const [s, r, l, p] = await Promise.all([
        supabase.from("itinerary_stops").select("*").eq("destination_id", d.id).order("day").order("position"),
        supabase.from("reservations").select("*").eq("destination_id", d.id).order("start_at", { nullsFirst: false }),
        supabase.from("budget_lines").select("*").eq("destination_id", d.id),
        supabase.from("posts").select("*").eq("destination_id", d.id).order("position", { ascending: false }),
      ]);
      setData({ stops: (s.data as Stop[]) ?? [], resas: (r.data as Resa[]) ?? [], lines: (l.data as Line[]) ?? [], posts: (p.data as Post[]) ?? [], titles: (d.day_titles as Record<string, string>) ?? {} });
    })();
  }, [d]);

  async function print() {
    // On attend que toutes les photos soient chargées avant d'ouvrir l'impression
    const imgs = [...(doc.current?.querySelectorAll("img") ?? [])];
    await Promise.all(imgs.map((i) => (i.complete ? null : new Promise((r) => { i.onload = r; i.onerror = r; setTimeout(r, 8000); }))));
    const prev = document.title;
    document.title = `${d.name} — ${kind === "programme" ? "Programme de voyage" : "Carnet de voyage"}`;
    document.body.classList.add("printing");
    window.print();
    setTimeout(() => { document.body.classList.remove("printing"); document.title = prev; }, 500);
  }

  return createPortal(
    <div className={`pdf-overlay ${preview ? "previewing" : ""}`}>
      {!preview ? (
        <div className="modal-backdrop" onClick={onClose}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{kind === "programme" ? "Programme de voyage" : "Carnet de voyage"}</h2>
            <p className="hint">{kind === "programme" ? "Le guide à emporter : jour par jour, adresses, alternatives pluie, réservations." : "Le souvenir du voyage : ce que vous avez vraiment fait, vos photos, vos adresses."}</p>
            <div className="pdf-opts">
              {SECTIONS[kind].map((s) => (
                <label key={s.id} className="pdf-opt"><input type="checkbox" checked={!!sel[s.id]} onChange={(e) => setSel({ ...sel, [s.id]: e.target.checked })} /><span>{s.label}</span></label>
              ))}
            </div>
            <div className="actions"><span className="grow" /><button className="btn ghost" onClick={onClose}>Annuler</button><button className="btn primary" disabled={!data} onClick={() => setPreview(true)}>{data ? "Aperçu" : "…"}</button></div>
          </div>
        </div>
      ) : (
        <>
          <div className="pdf-toolbar">
            <button className="btn ghost small" onClick={() => setPreview(false)}>← Rubriques</button>
            <span className="grow" />
            <button className="btn ghost small" onClick={onClose}>Fermer</button>
            <button className="btn primary small" onClick={print}>Enregistrer en PDF</button>
          </div>
          <p className="pdf-tip">Dans la fenêtre qui s'ouvre, choisissez « Enregistrer en PDF » (Mac) ou touchez le bouton Partager pour l'enregistrer dans Fichiers ou l'envoyer (iPhone, iPad).</p>
          <div className="pdf-doc" ref={doc}>{data && (kind === "programme" ? <Programme d={d} data={data} sel={sel} /> : <Carnet d={d} data={data} sel={sel} />)}</div>
        </>
      )}
    </div>,
    document.body,
  );
}

function Cover({ d, title }: { d: Destination; title: string }) {
  return (
    <section className="pdf-page pdf-cover">
      {d.cover_url && <div className="pdf-cover-img"><Photo src={d.cover_url} /></div>}
      <div className="pdf-cover-txt">
        <p className="pdf-brand">Une archi en voyage</p>
        <h1>{d.name}</h1>
        <p className="pdf-sub">{[d.country, tripDates(d)].filter(Boolean).join(" · ")}</p>
        <p className="pdf-kind">{title}</p>
      </div>
    </section>
  );
}

function StopBlock({ s, photos, d }: { s: Stop; photos: boolean; d: Destination }) {
  const meta = [s.category, s.duration, s.price != null ? `${s.price} ${s.currency && s.currency !== "EUR" ? s.currency : "€"} / pers.` : null, s.opening_hours].filter(Boolean).join(" · ");
  const pic = s.photo ?? s.photos?.[0];
  return (
    <div className="pdf-stop">
      <div className="pdf-stop-txt">
        {s.time && <p className="pdf-time">{s.time}</p>}
        <h4>{s.title}</h4>
        {meta && <p className="pdf-meta">{meta}</p>}
        {s.note && <p>{s.note}</p>}
        {s.shot && <p className="pdf-shot">Prise de vue — {s.shot}</p>}
        {s.address && <p className="pdf-addr">{s.address}{d.name && !s.address.includes(d.name) ? `, ${d.name}` : ""}</p>}
        {s.travel && <p className="pdf-travel">↓ {s.travel}</p>}
      </div>
      {photos && pic && <div className="pdf-stop-img"><Photo src={pic} /></div>}
    </div>
  );
}

function days(stops: Stop[], plan: string) { return [...new Set(stops.filter((s) => s.plan === plan).map((s) => s.day))].sort((a, b) => a - b); }

function Programme({ d, data, sel }: { d: Destination; data: Data; sel: Record<string, boolean> }) {
  const notes = (d.notes ?? "").split("\n").filter((l) => !HIDDEN.test(l)).join("\n").trim().split(/\n\s*\n/).filter(Boolean);
  const all = [...new Set([...days(data.stops, "beau"), ...days(data.stops, "pluie")])].sort((a, b) => a - b);
  const planned = data.lines.filter((l) => l.kind === "prevu");
  return (
    <>
      <Cover d={d} title="Programme de voyage" />
      {sel.infos && notes.length > 0 && (
        <section className="pdf-page">
          <h2 className="pdf-h">Infos pratiques</h2>
          {notes.map((p, i) => { const m = p.match(/^([^:\n]{2,40}?)\s*:\s*([\s\S]+)$/); return (
            <div key={i} className="pdf-note"><p className="pdf-label">{m ? m[1] : "Note"}</p><p>{(m ? m[2] : p).split(/\s+·\s+/).join(" · ")}</p></div>
          ); })}
        </section>
      )}
      {sel.jours && all.map((n) => {
        const beau = data.stops.filter((s) => s.plan === "beau" && s.day === n);
        const pluie = data.stops.filter((s) => s.plan === "pluie" && s.day === n);
        return (
          <section key={n} className="pdf-page pdf-day">
            <p className="pdf-label">Jour {n}{dayDate(d, n) ? ` · ${dayDate(d, n)}` : ""}</p>
            <h2 className="pdf-h">{data.titles[String(n)] || `Jour ${n}`}</h2>
            {beau.map((s) => <StopBlock key={s.id} s={s} d={d} photos={!!sel.photos} />)}
            {sel.pluie && pluie.length > 0 && (
              <div className="pdf-rain">
                <p className="pdf-label">S'il pleut</p>
                {pluie.map((s) => <p key={s.id}><b>{s.title}</b>{s.note ? ` — ${s.note}` : ""}{s.address ? ` · ${s.address}` : ""}</p>)}
              </div>
            )}
          </section>
        );
      })}
      {sel.resas && data.resas.length > 0 && (
        <section className="pdf-page">
          <h2 className="pdf-h">Réservations</h2>
          <table className="pdf-table"><tbody>
            {data.resas.map((r) => (
              <tr key={r.id}><td><b>{r.name}</b><br /><small>{r.address ?? ""}</small></td>
                <td>{r.start_at ? new Date(r.start_at).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}</td>
                <td>{r.reference ? `n° ${r.reference}` : ""}</td>
                <td>{r.status === "reservee" ? "Réservée" : r.status === "annulee" ? "Annulée" : "À réserver"}</td></tr>
            ))}
          </tbody></table>
        </section>
      )}
      {sel.budget && planned.length > 0 && <BudgetPage lines={planned} d={d} title="Budget prévisionnel" />}
    </>
  );
}

function Carnet({ d, data, sel }: { d: Destination; data: Data; sel: Record<string, boolean> }) {
  const lived = days(data.stops, "reel");
  const real = data.lines.filter((l) => l.kind === "reel");
  const pics = data.posts.flatMap((p) => p.photos ?? []).slice(0, 24);
  const places = data.stops.filter((s) => s.plan === "reel" && (s.address || s.lat != null));
  return (
    <>
      <Cover d={d} title="Carnet de voyage" />
      {sel.jours && lived.map((n) => (
        <section key={n} className="pdf-page pdf-day">
          <p className="pdf-label">Jour {n}{dayDate(d, n) ? ` · ${dayDate(d, n)}` : ""}</p>
          <h2 className="pdf-h">{data.titles[String(n)] || `Jour ${n}`}</h2>
          {data.stops.filter((s) => s.plan === "reel" && s.day === n).map((s) => <StopBlock key={s.id} s={{ ...s, note: sel.notes ? s.note : null }} d={d} photos={!!sel.photos} />)}
        </section>
      ))}
      {sel.jours && lived.length === 0 && <section className="pdf-page"><p className="pdf-meta">Les journées vécues apparaîtront ici dès que des étapes seront dans « Mon itinéraire ».</p></section>}
      {sel.photos && pics.length > 0 && (
        <section className="pdf-page">
          <h2 className="pdf-h">Mes photos</h2>
          <div className="pdf-gallery">{pics.map((r, i) => <div key={r + i}><Photo src={r} /></div>)}</div>
        </section>
      )}
      {sel.adresses && places.length > 0 && (
        <section className="pdf-page">
          <h2 className="pdf-h">Mes bonnes adresses</h2>
          {places.map((s) => <p key={s.id} className="pdf-address"><b>{s.title}</b>{s.category ? ` · ${s.category}` : ""}<br /><small>{s.address ?? ""}</small></p>)}
        </section>
      )}
      {sel.budget && real.length > 0 && <BudgetPage lines={real} d={d} title="Budget du voyage" />}
    </>
  );
}

function BudgetPage({ lines, d, title }: { lines: Line[]; d: Destination; title: string }) {
  const total = lines.reduce((s, l) => s + Number(l.amount) * Number(l.rate || 1), 0);
  const n = Math.max(1, d.travelers ?? 2);
  return (
    <section className="pdf-page">
      <h2 className="pdf-h">{title}</h2>
      <p className="pdf-total">{eur(total)} <small>· {eur(total / n)} par personne ({n} voyageurs)</small></p>
      <table className="pdf-table"><tbody>
        {lines.map((l) => <tr key={l.id}><td>{l.label}</td><td className="r">{eur(Number(l.amount) * Number(l.rate || 1))}</td></tr>)}
      </tbody></table>
    </section>
  );
}
