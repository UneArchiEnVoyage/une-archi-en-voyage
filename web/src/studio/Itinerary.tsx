import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { supabase } from "../supabase";
import { useTableChange } from "./useStudio";
import { Icon } from "../components/Icon";
import { STYLE, warmStyle } from "../components/MapView";
import { savePhoto } from "./localPhotos";
import { useLongPressDrag } from "./useLongPressDrag";
import { PlaceLink, PlaceUses } from "./PlaceLink";
import { Photo } from "./Photo";
import type { Destination } from "./model";

export type Plan = "beau" | "pluie" | "reel";
export interface Stop {
  id: string; destination_id: string; plan: Plan; day: number; position: number;
  time: string | null; title: string; note: string | null; shot: string | null; address: string | null;
  lat: number | null; lng: number | null; photo: string | null; done: boolean; source_id: string | null;
  photos?: string[] | null; category?: string | null; duration?: string | null; price?: number | null; currency?: string | null;
  opening_hours?: string | null; website?: string | null; booking_url?: string | null; booking_status?: string | null; meteo?: "beau" | "pluie" | "tous" | null;
  travel?: string | null; reservation_id?: string | null; place_id?: string | null;
}

export const STOP_CATEGORIES = ["Musée", "Monument", "Architecture", "Balade", "Point de vue", "Café", "Restaurant", "Bar", "Shopping", "Marché", "Spa et détente", "Spectacle", "Transport", "Hébergement"];
export const BOOKING: Record<string, string> = { a_reserver: "À réserver", reservee: "Réservé", annulee: "Annulé", inutile: "Sans réservation" };
const fmtPrice = (p?: number | null, c?: string | null) => (p == null ? "" : `${String(p).replace(".", ",")} ${c && c !== "EUR" ? c : "€"}`);

const PLANS: { id: Plan; label: string }[] = [
  { id: "beau", label: "Beau temps" },
  { id: "pluie", label: "Pluie" },
  { id: "reel", label: "Réalisé" },
];
type View = Plan | "tout";
const VIEWS: { id: View; label: string }[] = [{ id: "tout", label: "Tout" }, ...PLANS];
const toMin = (t?: string | null) => { const m = t?.match(/(\d{1,2})\s*[h:]\s*(\d{0,2})/i); return m ? Number(m[1]) * 60 + Number(m[2] || 0) : null; };
const norm = (x?: string | null) => (x ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const DAYS_FR = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const MONTHS_FR = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

const Sun = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></svg>;
const Rain = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 0 1 18 0z" /><path d="M12 12v7a2 2 0 0 1-4 0" /></svg>;
const Pen = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></svg>;
const Camera = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="M3 8h4l2-3h6l2 3h4v11H3z" /><circle cx="12" cy="13" r="3.5" /></svg>;
const Cloud = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M7 18h10a4 4 0 0 0 .4-8 6 6 0 0 0-11.3 1.5A3.3 3.3 0 0 0 7 18z" /></svg>;
const All = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h10" /></svg>;
const PLAN_ICON: Record<View, () => JSX.Element> = { tout: All, beau: Sun, pluie: Rain, reel: Pen };
/** Scénario d'une activité dans la vue « Tout » (ce sont les programmes, pas la météo réelle). */
const SCEN: Record<"beau" | "pluie" | "tous", { label: string; I: () => JSX.Element }> = {
  beau: { label: "Beau temps", I: Sun }, pluie: { label: "Alternative pluie", I: Rain }, tous: { label: "Tous temps", I: Cloud },
};

/** Lien Google Maps vers l'étape (coordonnées si connues, sinon recherche par nom). */
export function mapsUrl(s: Pick<Stop, "lat" | "lng" | "title" | "address">, d: Destination) {
  const q = s.lat != null && s.lng != null ? `${s.lat},${s.lng}` : [s.address || s.title, d.name, d.country].filter(Boolean).join(", ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

/** Position d'un lieu (OpenStreetMap, gratuit). */
export async function geocode(q: string): Promise<{ lat: number; lng: number } | null> {
  const u = new URL("https://nominatim.openstreetmap.org/search");
  u.searchParams.set("q", q); u.searchParams.set("format", "jsonv2"); u.searchParams.set("limit", "1"); u.searchParams.set("accept-language", "fr");
  const hit = (await fetch(u).then((x) => (x.ok ? x.json() : [])).catch(() => []))[0];
  return hit ? { lat: Number(hit.lat), lng: Number(hit.lon) } : null;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function dayLabel(d: Destination, n: number) {
  if (!d.start_date) return { top: `Jour ${n}`, sub: "" };
  const x = new Date(d.start_date + "T12:00:00"); x.setDate(x.getDate() + n - 1);
  return { top: `${DAYS_FR[x.getDay()]} ${x.getDate()}`, sub: MONTHS_FR[x.getMonth()] };
}

export function Itinerary({ d }: { d: Destination }) {
  const [stops, setStops] = useState<Stop[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [view, setPlan] = useState<View>("tout");
  const plan: Plan = view === "tout" ? "beau" : view;
  const [day, setDay] = useState(1);
  const [editing, setEditing] = useState<Partial<Stop> | null>(null);
  const [viewing, setViewing] = useState<Stop | null>(null);
  const [titles, setTitles] = useState<Record<string, string>>(d.day_titles ?? {});
  const [active, setActive] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("itinerary_stops").select("*").eq("destination_id", d.id).order("day").order("position");
    setMissing(Boolean(error));
    setStops((data as Stop[]) ?? []);
  }, [d.id]);
  useTableChange(["itinerary_stops"], load);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setUndoMove(null); }, [day, plan]);
  useEffect(() => { setTitles(d.day_titles ?? {}); }, [d.day_titles]);

  // Nombre de jours : la durée du voyage, ou le plus grand jour utilisé
  const nDays = useMemo(() => {
    let n = 1;
    if (d.start_date && d.end_date) n = Math.round((new Date(d.end_date).getTime() - new Date(d.start_date).getTime()) / 864e5) + 1;
    for (const s of stops ?? []) n = Math.max(n, s.day);
    return Math.min(Math.max(n, 1), 30);
  }, [d.start_date, d.end_date, stops]);

  // Ouvre directement sur aujourd'hui pendant le voyage
  useEffect(() => {
    if (!d.start_date) return;
    const today = Math.floor((Date.now() - new Date(d.start_date + "T00:00:00").getTime()) / 864e5) + 1;
    if (today >= 1 && today <= nDays) setDay(today);
  }, [d.start_date, nDays]);

  // Vue « Tout » : beau temps et pluie ensemble, dans l'ordre des horaires ; une activité identique
  // (même nom et même horaire) dans les deux programmes n'apparaît qu'une fois, en « Tous temps »
  const scen = useMemo(() => {
    const m = new Map<string, "beau" | "pluie" | "tous">();
    const day1 = (stops ?? []).filter((s) => s.day === day);
    const pl = day1.filter((s) => s.plan === "pluie");
    const be = day1.filter((s) => s.plan === "beau");
    // Même activité dans les deux programmes (même nom, même horaire) : une seule fois, « tous temps »
    for (const b of be) {
      const twin = pl.find((p) => norm(p.title) && norm(p.title) === norm(b.title) && (p.time ?? "") === (b.time ?? "") && !m.has(p.id));
      if (twin) { m.set(b.id, b.meteo ?? "tous"); m.set(twin.id, "hidden" as never); }
    }
    // Sinon : choix manuel s'il existe ; « beau temps » / « alternative pluie » seulement si l'autre programme
    // prévoit autre chose au même horaire ; tout le reste (arrivée à l'hôtel, déjeuner…) est « tous temps »
    const clash = (x: Stop, others: Stop[]) => { const t = toMin(x.time); return t != null && others.some((o) => toMin(o.time) === t && norm(o.title) !== norm(x.title)); };
    for (const b of be) if (!m.has(b.id)) m.set(b.id, b.meteo ?? (clash(b, pl) ? "beau" : "tous"));
    for (const p of pl) if (!m.has(p.id)) m.set(p.id, p.meteo ?? (clash(p, be) ? "pluie" : "tous"));
    return m;
  }, [stops, day]);
  const list = useMemo(() => {
    const day1 = (stops ?? []).filter((s) => s.day === day);
    if (view === "reel") return day1.filter((s) => s.plan === "reel").sort((a, b) => a.position - b.position);
    // Beau temps / Pluie : le programme, plus les activités « tous temps » saisies dans l'autre programme
    const other = view === "beau" ? "pluie" : "beau";
    const mine = day1.filter((s) => s.plan === view);
    const borrowed = view === "tout" ? [] : day1.filter((s) => s.plan === other && scen.get(s.id) === "tous"
      && !mine.some((x) => norm(x.title) === norm(s.title) && (x.time ?? "") === (s.time ?? "")));
    if (view !== "tout" && !borrowed.length) return day1.filter((s) => s.plan === view).sort((a, b) => a.position - b.position);
    // Ordre des horaires ; une activité sans horaire se place après la précédente de son programme
    const keyed: { s: Stop; k: number }[] = [];
    for (const p of ["beau", "pluie"] as const) {
      let last = -1;
      day1.filter((s) => s.plan === p).sort((a, b) => a.position - b.position).forEach((s, i) => {
        const t = toMin(s.time); if (t != null) last = t;
        const keep = view === "tout" ? scen.get(s.id) !== ("hidden" as never) : s.plan === view || borrowed.includes(s);
        if (keep) keyed.push({ s, k: (t ?? last) + i * 0.001 + (p === "pluie" ? 0.0005 : 0) });
      });
    }
    return keyed.sort((a, b) => a.k - b.k).map((x) => x.s);
  }, [stops, view, day, scen]);
  const count = (p: View, n: number) => (stops ?? []).filter((s) => (p === "tout" ? s.plan !== "reel" : s.plan === p) && s.day === n).length;

  // Place sur la carte les étapes sans position (une requête par seconde, règle d'OpenStreetMap)
  const geoBusy = useRef(false);
  useEffect(() => {
    const todo = (stops ?? []).filter((s) => s.lat == null && !s.id.startsWith("tmp"));
    if (!todo.length || geoBusy.current) return;
    geoBusy.current = true;
    (async () => {
      let changed = false;
      for (const s of todo.slice(0, 25)) {
        const pos = await geocode([s.address || s.title, d.name, d.country].filter(Boolean).join(", "))
          ?? (s.address ? await geocode([s.title, d.name, d.country].filter(Boolean).join(", ")) : null);
        if (pos) { await supabase.from("itinerary_stops").update(pos).eq("id", s.id); changed = true; }
        else await supabase.from("itinerary_stops").update({ lat: 0, lng: 0 }).eq("id", s.id); // introuvable : on n'y revient pas
        await wait(1100);
      }
      geoBusy.current = false;
      if (changed) load();
    })();
  }, [stops, d.name, d.country, load]);

  async function saveTitle(v: string) {
    const { data } = await supabase.from("destinations").select("day_titles").eq("id", d.id).single();
    const next = { ...((data?.day_titles as Record<string, string>) ?? titles), [String(day)]: v.trim() };
    if (!v.trim()) delete next[String(day)];
    setTitles(next);
    await supabase.from("destinations").update({ day_titles: next }).eq("id", d.id);
  }

  async function markDone(s: Stop) {
    if (s.done) {
      await supabase.from("itinerary_stops").delete().eq("source_id", s.id).eq("plan", "reel");
      await supabase.from("itinerary_stops").update({ done: false }).eq("id", s.id);
    } else {
      const last = (stops ?? []).filter((x) => x.plan === "reel" && x.day === s.day).reduce((m, x) => Math.max(m, x.position), 0);
      const { id: _id, plan: _p, done: _d, position: _pos, ...rest } = s;
      await supabase.from("itinerary_stops").insert({ ...rest, plan: "reel", position: last + 1, done: false, source_id: s.id });
      await supabase.from("itinerary_stops").update({ done: true }).eq("id", s.id);
    }
    load();
  }

  const [uploading, setUploading] = useState<string | null>(null);
  async function addPhoto(s: Stop, f: File) {
    setUploading(s.id);
    try {
      const ref = await savePhoto(f);
      await supabase.from("itinerary_stops").update({ photo: ref }).eq("id", s.id);
      setStops((x) => (x ?? []).map((y) => (y.id === s.id ? { ...y, photo: ref } : y)));
    } catch { alert("La photo n'a pas pu être ajoutée."); }
    setUploading(null);
  }

  // Pas eu le temps : l'étape passe à la fin du jour suivant
  async function postpone(s: Stop) {
    const last = (stops ?? []).filter((x) => x.plan === s.plan && x.day === s.day + 1).reduce((m, x) => Math.max(m, x.position), 0);
    setStops((x) => (x ?? []).map((y) => (y.id === s.id ? { ...y, day: s.day + 1, position: last + 1 } : y)));
    await supabase.from("itinerary_stops").update({ day: s.day + 1, position: last + 1 }).eq("id", s.id);
    setUndoMove({ s, label: dayLabel(d, s.day + 1).top });
  }
  const [undoMove, setUndoMove] = useState<{ s: Stop; label: string } | null>(null);
  async function cancelPostpone() {
    if (!undoMove) return;
    const { s } = undoMove; setUndoMove(null);
    await supabase.from("itinerary_stops").update({ day: s.day, position: s.position }).eq("id", s.id);
    load();
  }

  async function move(s: Stop, dir: -1 | 1) {
    const i = list.findIndex((x) => x.id === s.id), j = i + dir;
    if (j < 0 || j >= list.length) return;
    const o = list[j];
    await supabase.from("itinerary_stops").update({ position: o.position }).eq("id", s.id);
    await supabase.from("itinerary_stops").update({ position: s.position }).eq("id", o.id);
    load();
  }

  // Glisser-déposer : appui long sur une étape, puis lâcher sur un jour (en fin de journée) ou sur une autre étape (juste avant)
  async function dropOn(id: string, target: string) {
    const s = (stops ?? []).find((x) => x.id === id);
    if (!s) return;
    if (target.startsWith("day:")) {
      const nd = Number(target.slice(4));
      if (nd === s.day) return;
      const last = (stops ?? []).filter((x) => x.plan === s.plan && x.day === nd).reduce((m, x) => Math.max(m, x.position), 0);
      setStops((x) => (x ?? []).map((y) => (y.id === id ? { ...y, day: nd, position: last + 1 } : y)));
      await supabase.from("itinerary_stops").update({ day: nd, position: last + 1 }).eq("id", id);
    } else if (target.startsWith("stop:")) {
      const before = (stops ?? []).find((x) => x.id === target.slice(5));
      if (!before || before.id === id) return;
      const dayList = (stops ?? []).filter((x) => x.plan === before.plan && x.day === before.day && x.id !== id).sort((a, b) => a.position - b.position);
      dayList.splice(dayList.findIndex((x) => x.id === before.id), 0, { ...s, day: before.day, plan: before.plan });
      setStops((x) => (x ?? []).map((y) => { const i = dayList.findIndex((z) => z.id === y.id); return i >= 0 ? { ...y, day: before.day, plan: before.plan, position: i + 1 } : y; }));
      for (let i = 0; i < dayList.length; i++) {
        const z = dayList[i];
        if (z.id === id) await supabase.from("itinerary_stops").update({ day: before.day, plan: before.plan, position: i + 1 }).eq("id", id);
        else if (z.position !== i + 1) await supabase.from("itinerary_stops").update({ position: i + 1 }).eq("id", z.id);
      }
    }
  }
  const { drag, handlers, wasDrag } = useLongPressDrag((id, t) => { dropOn(id, t); });
  const dragged = drag ? (stops ?? []).find((x) => x.id === drag.id) : null;

  if (missing) return (
    <>
      <div className="section-row"><h3>Itinéraire</h3></div>
      <p className="hint">L'itinéraire n'est pas encore activé : lancez le fichier A_LANCER.sql dans Supabase (SQL Editor).</p>
    </>
  );

  const PlanIcon = PLAN_ICON[view];
  const lbl = dayLabel(d, day);

  return (
    <section className="itin">
      <div className="section-row"><h3>Itinéraire</h3></div>

      <div className="itin-switch" role="tablist">
        {VIEWS.map((p) => { const I = PLAN_ICON[p.id]; return (
          <button key={p.id} role="tab" className={view === p.id ? "on" : ""} onClick={() => setPlan(p.id)}><I /><span>{p.label}</span></button>
        ); })}
        <i className="itin-thumb" style={{ transform: `translateX(${VIEWS.findIndex((p) => p.id === view) * 100}%)` }} />
      </div>

      <div className="itin-days">
        {Array.from({ length: nDays }, (_, i) => i + 1).map((n) => { const l = dayLabel(d, n); const c = count(view, n); return (
          <button key={n} data-drop={`day:${n}`} className={`${day === n ? "on" : ""} ${drag?.over === `day:${n}` ? "over" : ""}`} onClick={() => setDay(n)}>
            <small>{d.start_date ? l.sub : "Jour"}</small><b>{d.start_date ? l.top.split(" ")[1] : n}</b><small>{d.start_date ? l.top.split(" ")[0] : ""}</small>
            {c > 0 && <i />}
          </button>
        ); })}
        <button className="itin-day-add" onClick={() => setDay(nDays + 1)} aria-label="Ajouter un jour"><Icon name="plus" size={16} /></button>
      </div>

      <div className="itin-card">
        <div className="itin-head">
          <p className="itin-eyebrow"><PlanIcon /> Jour {day}{d.start_date ? ` · ${lbl.top} ${lbl.sub}` : ""}</p>
          <input key={`${day}`} className="itin-title" defaultValue={titles[String(day)] ?? ""} placeholder="Titre de la journée"
            onBlur={(e) => { if (e.target.value !== (titles[String(day)] ?? "")) saveTitle(e.target.value); }}
            onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
        </div>

        <DayMap stops={list} active={active} onPick={(id) => { setActive(id); document.getElementById(`stop-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }); }} />

        {list.length === 0 ? (
          <p className="itin-empty">{view === "tout" ? "Ajoutez vos activités de beau temps et leurs alternatives en cas de pluie : elles apparaissent ici ensemble, dans l'ordre des horaires." : plan === "reel" ? "Sur place, touchez « Fait » sur une étape de l'itinéraire possible : elle arrive ici. Ou ajoutez ce que vous découvrez." : plan === "pluie" ? "Le plan B si le temps se gâte : musées, cafés, passages couverts…" : "Ce que vous voulez voir ce jour-là, dans l'ordre."}</p>
        ) : (
          <ol className="itin-list">
            {list.map((s, i) => (
              <li key={s.id} id={`stop-${s.id}`} data-drop={view === "tout" || s.plan !== view ? undefined : `stop:${s.id}`} className={`${s.done ? "done" : ""} ${active === s.id ? "active" : ""} ${drag?.id === s.id ? "lifted" : ""} ${drag && drag.over === `stop:${s.id}` && drag.id !== s.id ? "over" : ""}`}>
                {view === "tout" ? (() => { const sc = SCEN[(scen.get(s.id) as "beau" | "pluie" | "tous") ?? "beau"]; return <span className={`itin-num itin-scen sc-${scen.get(s.id)}`} title={sc.label} aria-label={sc.label}><sc.I /></span>; })() : <span className="itin-num">{i + 1}</span>}
                <div className="itin-body" {...(view === "tout" || s.plan !== view ? {} : handlers(s.id))} onClick={() => { if (!wasDrag()) setViewing(s); }}>
                  <div className="itin-text">
                    {(s.time || s.duration) && <span className="itin-time">{[s.time, s.duration && `${s.duration}`].filter(Boolean).join(" · ")}</span>}
                    <b>{s.title}</b>
                    {view === "tout" ? <span className={`itin-scen-l sc-${scen.get(s.id)}`}>{SCEN[(scen.get(s.id) as "beau" | "pluie" | "tous") ?? "beau"].label}</span>
                      : view !== "reel" && (scen.get(s.id) === "tous" || scen.get(s.id) === ("hidden" as never)) && <span className="itin-scen-l sc-tous">Tous temps</span>}
                    {(s.category || s.price != null || (s.booking_status && s.booking_status !== "inutile")) && (
                      <span className="itin-meta">
                        {s.category && <i>{s.category}</i>}
                        {s.price != null && <i>{fmtPrice(s.price, s.currency)} / pers.</i>}
                        {s.booking_status && s.booking_status !== "inutile" && <i className={`bk bk-${s.booking_status}`}>{BOOKING[s.booking_status]}</i>}
                      </span>
                    )}
                    {s.note && <p>{s.note}</p>}
                    {s.shot && <p className="itin-shot"><Camera /> {s.shot}</p>}
                    {s.address && <small className="itin-addr">{s.address}</small>}
                  </div>
                  {s.photo ? <span className="itin-photo"><Photo src={s.photo} /></span> : (
                    <label className="itin-photo itin-photo-add" onClick={(e) => e.stopPropagation()} aria-label="Ajouter une photo">
                      {uploading === s.id ? <small>…</small> : <><Icon name="image" size={18} /><small>Photo</small></>}
                      <input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) addPhoto(s, f); e.target.value = ""; }} />
                    </label>
                  )}
                </div>
                <div className="itin-actions">
                  <a href={mapsUrl(s, d)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}><Icon name="pin" size={14} /> Maps</a>
                  {plan !== "reel" && <button className={s.done ? "on" : ""} onClick={() => markDone(s)}><Icon name="check" size={14} /> {s.done ? "Fait" : "J'y suis allée"}</button>}
                  {plan !== "reel" && !s.done && day < nDays && <button className="itin-later" onClick={() => postpone(s)}>Demain →</button>}
                </div>
                {s.travel && i < list.length - 1 && <p className="itin-travel">↓ {s.travel}</p>}
              </li>
            ))}
          </ol>
        )}
        {undoMove && undoMove.s.day === day && (
          <div className="itin-undo"><span>« {undoMove.s.title} » reporté à {d.start_date ? undoMove.label : `jour ${day + 1}`}</span><button onClick={cancelPostpone}>Annuler</button></div>
        )}
        <button className="itin-add" onClick={() => setEditing({ plan, day })}><Icon name="plus" size={16} /> Ajouter une étape</button>
        {list.length > 1 && view !== "tout" && <p className="itin-tip">Appui long sur une étape pour la glisser à une autre place ou sur un autre jour.</p>}
      </div>

      {dragged && drag && <div className="itin-ghost" style={{ left: drag.x, top: drag.y }}>{dragged.title}</div>}
      {viewing && <StopSheet d={d} s={(stops ?? []).find((x) => x.id === viewing.id) ?? viewing} nDays={nDays}
        onEdit={() => { setEditing(viewing); setViewing(null); }} onClose={() => setViewing(null)} onChanged={load} />}

      {editing && <StopEditor d={d} stop={editing} siblings={list} nDays={nDays}
        onMove={editing.id ? (dir) => { const s = (stops ?? []).find((x) => x.id === editing.id); if (s) move(s, dir); } : undefined}
        onClose={(changed) => { setEditing(null); if (changed) load(); }} />}
    </section>
  );
}

/** Carte de la journée : étapes numérotées et tracé en pointillés. */
function DayMap({ stops, active, onPick }: { stops: Stop[]; active: string | null; onPick: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  const [ready, setReady] = useState(false);
  const pts = stops.map((s, i) => ({ s, i })).filter(({ s }) => s.lat != null && s.lng != null && !(s.lat === 0 && s.lng === 0));

  useEffect(() => {
    if (!box.current || map.current) return;
    const m = new maplibregl.Map({ container: box.current, style: STYLE, center: [10, 50], zoom: 3, attributionControl: { compact: true }, cooperativeGestures: true });
    m.on("load", () => {
      warmStyle(m);
      m.addSource("route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "route", type: "line", source: "route", paint: { "line-color": "#6D2932", "line-width": 2, "line-dasharray": [1.5, 2], "line-opacity": 0.7 }, layout: { "line-cap": "round", "line-join": "round" } });
      setReady(true);
    });
    map.current = m;
    return () => { m.remove(); map.current = null; };
  }, []);

  const key = pts.map(({ s }) => `${s.id}:${s.lat}:${s.lng}`).join("|");
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    markers.current.forEach((x) => x.remove());
    markers.current = pts.map(({ s, i }) => {
      const el = document.createElement("button");
      el.className = "itin-pin"; el.textContent = String(i + 1); el.setAttribute("aria-label", s.title);
      el.onclick = (e) => { e.stopPropagation(); onPick(s.id); };
      return new maplibregl.Marker({ element: el }).setLngLat([s.lng!, s.lat!]).addTo(m);
    });
    (m.getSource("route") as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: pts.length > 1 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: pts.map(({ s }) => [s.lng!, s.lat!]) } }] : [] });
    if (pts.length === 1) m.jumpTo({ center: [pts[0].s.lng!, pts[0].s.lat!], zoom: 14 });
    else if (pts.length > 1) {
      const b = new maplibregl.LngLatBounds();
      pts.forEach(({ s }) => b.extend([s.lng!, s.lat!]));
      m.fitBounds(b, { padding: 42, maxZoom: 15, duration: 0 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready]);

  useEffect(() => {
    markers.current.forEach((mk) => mk.getElement().classList.toggle("on", mk.getElement().getAttribute("aria-label") === stops.find((s) => s.id === active)?.title));
  }, [active, stops, key]);

  return <div className={`itin-map ${pts.length ? "" : "empty"}`}><div ref={box} className="itin-map-box" />{!pts.length && <span className="itin-map-hint">Les étapes apparaîtront ici</span>}</div>;
}

/** Fiche d'une étape : toutes les infos à l'ouverture, puis Modifier, Dupliquer, Supprimer. */
function StopSheet({ d, s, nDays, onEdit, onClose, onChanged }: { d: Destination; s: Stop; nDays: number; onEdit: () => void; onClose: () => void; onChanged: () => void }) {
  const [idx, setIdx] = useState(0);
  const [dup, setDup] = useState<{ plan: Plan; day: number } | null>(null);
  const pics = [s.photo, ...(s.photos ?? [])].filter(Boolean) as string[];
  const rows: [string, string | null | undefined][] = [
    ["Heure", s.time], ["Durée", s.duration], ["Catégorie", s.category],
    ["Tarif", s.price != null ? `${fmtPrice(s.price, s.currency)} par personne` : null],
    ["Horaires d'ouverture", s.opening_hours], ["Réservation", s.booking_status ? BOOKING[s.booking_status] : null],
    ["Adresse", s.address], ["Note", s.note], ["Trajet vers l'étape suivante", s.travel],
  ];
  async function duplicate() {
    if (!dup) return;
    const { data: last } = await supabase.from("itinerary_stops").select("position").eq("destination_id", d.id).eq("plan", dup.plan).eq("day", dup.day).order("position", { ascending: false }).limit(1);
    const { id: _i, done: _d, source_id: _s, position: _p, ...rest } = s;
    await supabase.from("itinerary_stops").insert({ ...rest, plan: dup.plan, day: dup.day, position: (last?.[0]?.position ?? 0) + 1, done: false });
    setDup(null); onChanged(); onClose();
  }
  async function remove() {
    if (!confirm(`Supprimer « ${s.title} » ?`)) return;
    await supabase.from("itinerary_stops").delete().eq("id", s.id);
    if (s.source_id) await supabase.from("itinerary_stops").update({ done: false }).eq("id", s.source_id);
    onChanged(); onClose();
  }
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal mb-sheet" onClick={(e) => e.stopPropagation()}>
        {pics.length > 0 && (
          <div className="mb-pics">
            <div className="mb-pic stop-pic"><Photo src={pics[Math.min(idx, pics.length - 1)]} /></div>
            {pics.length > 1 && <div className="mb-dots">{pics.map((_, i) => <button key={i} className={i === idx ? "on" : ""} onClick={() => setIdx(i)} aria-label={`Photo ${i + 1}`} />)}</div>}
          </div>
        )}
        <div className="mb-head">
          <p className="mb-eb">Jour {s.day} · {PLANS.find((p) => p.id === s.plan)?.label}</p>
          <h2>{s.title}</h2>
        </div>
        {s.shot && <p className="itin-shot sheet-shot"><Camera /> {s.shot}</p>}
        <PlaceUses placeId={s.place_id} self={s.id} />
        <dl className="mb-info">{rows.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <div className="sheet-links">
          <a className="btn ghost small" href={mapsUrl(s, d)} target="_blank" rel="noreferrer"><Icon name="pin" size={14} /> Maps</a>
          {s.website && <a className="btn ghost small" href={s.website} target="_blank" rel="noreferrer"><Icon name="external" size={14} /> Site officiel</a>}
          {s.booking_url && <a className="btn ghost small" href={s.booking_url} target="_blank" rel="noreferrer"><Icon name="calendar" size={14} /> Réserver</a>}
        </div>
        {dup ? (
          <div className="dup-box">
            <span>Dupliquer dans</span>
            <select value={dup.plan} onChange={(e) => setDup({ ...dup, plan: e.target.value as Plan })}>{PLANS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
            <select value={dup.day} onChange={(e) => setDup({ ...dup, day: Number(e.target.value) })}>{Array.from({ length: nDays }, (_, i) => i + 1).map((n) => <option key={n} value={n}>Jour {n}{d.start_date ? ` · ${dayLabel(d, n).top}` : ""}</option>)}</select>
            <button className="btn primary small" onClick={duplicate}>OK</button>
          </div>
        ) : null}
        <div className="actions">
          <button className="link-btn danger-link" onClick={remove}><Icon name="trash" size={15} /> Supprimer</button>
          <span className="grow" />
          <button className="btn ghost" onClick={() => setDup(dup ? null : { plan: s.plan === "beau" ? "pluie" : "beau", day: s.day })}>Dupliquer</button>
          <button className="btn primary" onClick={onEdit}>Modifier</button>
        </div>
      </div>
    </div>
  );
}

function StopEditor({ d, stop, siblings, nDays, onMove, onClose }: {
  d: Destination; stop: Partial<Stop>; siblings: Stop[]; nDays: number; onMove?: (dir: -1 | 1) => void; onClose: (changed: boolean) => void;
}) {
  const [s, setS] = useState<Partial<Stop>>(stop);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<Stop>) => setS((x) => ({ ...x, ...p }));

  async function save() {
    if (!s.title?.trim()) return;
    setBusy(true);
    const row: Partial<Stop> = {
      title: s.title.trim(), time: s.time?.trim() || null, note: s.note?.trim() || null, shot: s.shot?.trim() || null,
      address: s.address?.trim() || null, photo: s.photo ?? null, day: s.day ?? 1, plan: s.plan ?? "beau",
      photos: s.photos ?? [], category: s.category?.trim() || null, duration: s.duration?.trim() || null,
      price: s.price === null || s.price === undefined || String(s.price).trim() === "" ? null : Number(String(s.price).replace(",", ".")),
      currency: (s.currency || "EUR").toUpperCase(), opening_hours: s.opening_hours?.trim() || null, website: s.website?.trim() || null,
      booking_url: s.booking_url?.trim() || null, booking_status: s.booking_status || null, travel: s.travel?.trim() || null,
      place_id: s.place_id ?? null, meteo: s.meteo ?? null,
    };
    // Lieu modifié : on recalcule sa position sur la carte
    if (row.place_id && s.lat != null) Object.assign(row, { lat: s.lat, lng: s.lng });
    else if (!stop.id || row.address !== (stop.address ?? null) || row.title !== stop.title) {
      const pos = await geocode([row.address || row.title, d.name, d.country].filter(Boolean).join(", "));
      Object.assign(row, pos ?? { lat: null, lng: null });
    }
    if (stop.id) {
      if (row.day !== stop.day) row.position = siblings.length + 1000;
      await supabase.from("itinerary_stops").update(row).eq("id", stop.id);
    } else {
      const last = siblings.reduce((m, x) => Math.max(m, x.position), 0);
      await supabase.from("itinerary_stops").insert({ ...row, destination_id: d.id, position: last + 1 });
    }
    setBusy(false); onClose(true);
  }
  async function remove() {
    if (!stop.id || !confirm(`Supprimer « ${stop.title} » ?`)) return;
    await supabase.from("itinerary_stops").delete().eq("id", stop.id);
    if (stop.source_id) await supabase.from("itinerary_stops").update({ done: false }).eq("id", stop.source_id);
    onClose(true);
  }

  return (
    <div className="modal-backdrop" onClick={() => onClose(false)}>
      <div className="modal itin-editor" onClick={(e) => e.stopPropagation()}>
        <h2>{stop.id ? "Modifier l'étape" : "Nouvelle étape"}</h2>
        <div className="segmented three">{PLANS.map((p) => <button key={p.id} className={s.plan === p.id ? "on" : ""} onClick={() => set({ plan: p.id })}>{p.label}</button>)}</div>
        <div className="form-2 itin-form-row">
          <label className="field"><span>Jour</span>
            <select value={s.day ?? 1} onChange={(e) => set({ day: Number(e.target.value) })}>
              {Array.from({ length: Math.max(nDays, s.day ?? 1) + 1 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>Jour {n}{d.start_date ? ` · ${dayLabel(d, n).top}` : ""}</option>)}
            </select>
          </label>
          <label className="field"><span>Heure</span><input value={s.time ?? ""} onChange={(e) => set({ time: e.target.value })} placeholder="9h30" /></label>
        </div>
        <label className="field"><span>Lieu</span><input value={s.title ?? ""} onChange={(e) => set({ title: e.target.value })} placeholder="Gamla Stan" autoFocus={!stop.id} /></label>
        <label className="field"><span>Adresse (facultatif, pour la carte)</span><input value={s.address ?? ""} onChange={(e) => set({ address: e.target.value })} placeholder="Stortorget, Stockholm" /></label>
        <PlaceLink d={d} placeId={s.place_id} name={s.title} address={s.address} lat={s.lat} lng={s.lng}
          onChange={(p) => set(p ? { place_id: p.id, address: p.address ?? s.address ?? null, lat: p.lat, lng: p.lng } : { place_id: null })} />
        <div className="field"><span>Selon la météo (vue « Tout »)</span>
          <div className="mb-chips">
            {([[null, "Automatique"], ["tous", "Tous temps"], ["beau", "Seulement s'il fait beau"], ["pluie", "Alternative pluie"]] as const).map(([k, l]) => (
              <button key={l} type="button" className={(s.meteo ?? null) === k ? "on" : ""} onClick={() => set({ meteo: k })}>{l}</button>
            ))}
          </div>
        </div>
        <label className="field"><span>Note</span><textarea rows={2} value={s.note ?? ""} onChange={(e) => set({ note: e.target.value })} placeholder="Marché de Noël, déjeuner suédois…" /></label>
        <label className="field"><span>Idée de prise de vue</span><textarea rows={2} value={s.shot ?? ""} onChange={(e) => set({ shot: e.target.value })} placeholder="Façades colorées depuis le coin de la place, lumière du matin" /></label>
        <details className="itin-more" open={!!(stop.category || stop.price != null || stop.website || stop.booking_url || stop.opening_hours)}>
          <summary>Infos pratiques</summary>
          <div className="itin-form-row">
            <label className="field"><span>Catégorie</span>
              <input list="stop-cats" value={s.category ?? ""} onChange={(e) => set({ category: e.target.value })} placeholder="Musée" />
              <datalist id="stop-cats">{STOP_CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
            </label>
            <label className="field"><span>Durée</span><input value={s.duration ?? ""} onChange={(e) => set({ duration: e.target.value })} placeholder="1h30" /></label>
          </div>
          <div className="itin-form-row">
            <label className="field"><span>Tarif par personne</span><input inputMode="decimal" value={s.price ?? ""} onChange={(e) => set({ price: e.target.value as unknown as number })} placeholder="190" /></label>
            <label className="field"><span>Devise</span><input value={s.currency ?? "EUR"} onChange={(e) => set({ currency: e.target.value })} placeholder="SEK" maxLength={3} /></label>
          </div>
          <label className="field"><span>Horaires d'ouverture</span><input value={s.opening_hours ?? ""} onChange={(e) => set({ opening_hours: e.target.value })} placeholder="10h–17h, fermé le lundi" /></label>
          <label className="field"><span>Site officiel</span><input type="url" value={s.website ?? ""} onChange={(e) => set({ website: e.target.value })} placeholder="https://…" /></label>
          <label className="field"><span>Lien de réservation</span><input type="url" value={s.booking_url ?? ""} onChange={(e) => set({ booking_url: e.target.value })} placeholder="https://…" /></label>
          <label className="field"><span>Réservation</span>
            <select value={s.booking_status ?? ""} onChange={(e) => set({ booking_status: e.target.value || null })}>
              <option value="">Non précisé</option>{Object.entries(BOOKING).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="field"><span>Trajet vers l'étape suivante</span><input value={s.travel ?? ""} onChange={(e) => set({ travel: e.target.value })} placeholder="10 min à pied, 2 arrêts de métro…" /></label>
        </details>
        <div className="field"><span>Photos</span>
          <div className="itin-photo-pick itin-photos">
            {(s.photos ?? []).map((r, i) => (
              <span key={r + i} className="itin-photo"><Photo src={r} /><button className="itin-photo-x" onClick={() => set({ photos: (s.photos ?? []).filter((_, j) => j !== i) })} aria-label="Retirer">×</button></span>
            ))}
            <label className="btn ghost small">Ajouter des photos<input type="file" accept="image/*" multiple hidden onChange={async (e) => {
              const fs = Array.from(e.target.files ?? []); const refs: string[] = [];
              for (const f of fs) { try { refs.push(await savePhoto(f)); } catch { /* ignorée */ } }
              setS((x) => ({ ...x, photos: [...(x.photos ?? []), ...refs] }));
            }} /></label>
          </div>
        </div>
        <div className="field"><span>Photo principale</span>
          <div className="itin-photo-pick">
            {s.photo && <span className="itin-photo"><Photo src={s.photo} /></span>}
            <label className="btn ghost small">{s.photo ? "Changer" : "Ajouter une photo"}<input type="file" accept="image/*" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) set({ photo: await savePhoto(f) }); }} /></label>
            {s.photo && <button className="link-btn" onClick={() => set({ photo: null })}>Retirer</button>}
          </div>
        </div>
        {onMove && <div className="itin-order"><span>Ordre</span><button className="btn ghost small" onClick={() => onMove(-1)}>Monter</button><button className="btn ghost small" onClick={() => onMove(1)}>Descendre</button></div>}
        <div className="actions">
          {stop.id && <button className="link-btn danger-link" onClick={remove}><Icon name="trash" size={15} /> Supprimer</button>}
          <span className="grow" />
          <button className="btn ghost" onClick={() => onClose(false)}>Annuler</button>
          <button className="btn primary" onClick={save} disabled={busy || !s.title?.trim()}>{busy ? "…" : "Enregistrer"}</button>
        </div>
      </div>
    </div>
  );
}

/* ---------- Infos du voyage (notes générales) ---------- */
const HIDDEN = /^\s*(dates? du voyage|d[ée]partement)\s*:/i;

export function TripNotes({ d }: { d: Destination }) {
  const visible = (d.notes ?? "").split("\n").filter((l) => !HIDDEN.test(l)).join("\n").trim();
  const [edit, setEdit] = useState<string | null>(null);
  const paras = visible.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

  async function save() {
    const hidden = (d.notes ?? "").split("\n").filter((l) => HIDDEN.test(l));
    const text = [hidden.join("\n"), (edit ?? "").trim()].filter(Boolean).join("\n\n");
    await supabase.from("destinations").update({ notes: text || null }).eq("id", d.id);
    setEdit(null);
  }

  return (
    <>
      <div className="section-row"><h3>Infos pratiques</h3></div>
      {paras.length ? (
        <div className="trip-notes" onClick={() => setEdit(visible)}>
          {paras.map((p, i) => {
            const m = p.match(/^([^:\n]{2,40}?)\s*:\s*([\s\S]+)$/);
            const items = (m ? m[2] : p).split(/\s+·\s+|\n/).map((x) => x.trim()).filter(Boolean);
            return (
              <div key={i} className="trip-note">
                <span className="trip-note-label">{m ? m[1] : i === 0 ? "Infos" : "Note"}</span>
                {items.length > 1 ? <ul>{items.map((x, j) => <li key={j}>{x}</li>)}</ul> : <p>{items[0]}</p>}
              </div>
            );
          })}
          <span className="trip-notes-edit">Modifier</span>
        </div>
      ) : (
        <button className="trip-notes-add" onClick={() => setEdit("")}><Icon name="plus" size={15} /> Infos du voyage (hôtel, réservations, idées de contenu…)</button>
      )}
      {edit !== null && (
        <div className="modal-backdrop" onClick={() => setEdit(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Infos du voyage</h2>
            <p className="hint">Un paragraphe par sujet. Commencez par un titre suivi de « : » (ex. « Hôtel : … »), et séparez les éléments d'une liste par « · » ou un retour à la ligne.</p>
            <textarea className="trip-notes-area" rows={12} value={edit} onChange={(e) => setEdit(e.target.value)} placeholder={"Hôtel : Hobo, Norrmalm, petit-déjeuner inclus\n\nÀ réserver : The Nest · Skansen · croisière"} autoFocus />
            <div className="actions"><button className="btn ghost" onClick={() => setEdit(null)}>Annuler</button><button className="btn primary" onClick={save}>Enregistrer</button></div>
          </div>
        </div>
      )}
    </>
  );
}
