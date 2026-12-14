import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useTableChange } from "./useStudio";
import { Icon } from "../components/Icon";
import { deleteDocument, documentBlob, openDocument, saveDocument, type Doc } from "./localPhotos";
import { geocode } from "./Itinerary";
import { PlaceLink, PlaceUses } from "./PlaceLink";
import type { Destination } from "./model";

export type Resa = {
  id: string; destination_id: string; type: string; name: string; start_at: string | null; end_at: string | null;
  address: string | null; lat: number | null; lng: number | null; reference: string | null; amount: number | null; currency: string;
  status: "a_reserver" | "reservee" | "annulee"; payment: "a_payer" | "acompte" | "paye"; url: string | null; documents: Doc[];
  note: string | null; stop_id: string | null; place_id?: string | null;
};
type StopLite = { id: string; title: string; day: number; plan: string };

export const RESA_TYPES: { id: string; label: string }[] = [
  { id: "vol", label: "Vol" }, { id: "hebergement", label: "Hébergement" }, { id: "train", label: "Train et transport" },
  { id: "voiture", label: "Location de voiture" }, { id: "activite", label: "Activité et visite" }, { id: "restaurant", label: "Restaurant" }, { id: "autre", label: "Autre" },
];
const STATUS = { a_reserver: "À réserver", reservee: "Réservée", annulee: "Annulée" } as const;
const PAY = { a_payer: "À payer", acompte: "Acompte versé", paye: "Payée" } as const;
const typeLabel = (t: string) => RESA_TYPES.find((x) => x.id === t)?.label ?? "Autre";
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("fr-FR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(":", "h") : "");
const money = (a: number | null, c: string) => (a == null ? "" : `${Number(a).toLocaleString("fr-FR")} ${c === "EUR" ? "€" : c}`);
// Champ date-heure : ISO (UTC) ⇄ valeur locale de l'input
const toLocalInput = (iso: string | null) => { if (!iso) return ""; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);

/** Réservations d'un voyage, avec billets et documents privés. */
export function Reservations({ d }: { d: Destination }) {
  const [items, setItems] = useState<Resa[] | null>(null);
  const [stops, setStops] = useState<StopLite[]>([]);
  const [open, setOpen] = useState<Resa | null>(null);
  const [editing, setEditing] = useState<Partial<Resa> | null>(null);
  const [missing, setMissing] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("reservations").select("*").eq("destination_id", d.id).order("start_at", { nullsFirst: false });
    setMissing(Boolean(error)); setItems((data as Resa[]) ?? []);
  }, [d.id]);
  const loadStops = useCallback(async () => {
    const { data } = await supabase.from("itinerary_stops").select("id,title,day,plan").eq("destination_id", d.id).neq("plan", "reel").order("day").order("position");
    setStops((data as StopLite[]) ?? []);
  }, [d.id]);
  useTableChange(["reservations"], load);
  useTableChange(["itinerary_stops"], loadStops);
  useEffect(() => { load(); loadStops(); }, [load, loadStops]);
  const current = open ? (items ?? []).find((r) => r.id === open.id) ?? null : null;

  const counts = useMemo(() => {
    const l = items ?? [];
    return { ok: l.filter((r) => r.status === "reservee").length, todo: l.filter((r) => r.status === "a_reserver").length, unpaid: l.filter((r) => r.status === "reservee" && r.payment !== "paye").length };
  }, [items]);

  if (missing) return null;
  return (
    <section className="resas">
      <div className="section-row"><h3>Réservations</h3>
        {(items?.length ?? 0) > 0 && <span className="muted">{counts.ok} réservée{counts.ok > 1 ? "s" : ""}{counts.todo ? ` · ${counts.todo} à réserver` : ""}</span>}
      </div>
      <div className="resa-list">
        {items?.length === 0 && <p className="itin-empty">Vols, hôtel, train, voiture, activités, restaurants : tout au même endroit, avec les billets.</p>}
        {(items ?? []).map((r) => (
          <button key={r.id} className={`resa-row st-${r.status}`} onClick={() => setOpen(r)}>
            <span className="resa-type">{typeLabel(r.type)}</span>
            <b>{r.name}</b>
            <small>{[when(r.start_at), r.reference && `n° ${r.reference}`].filter(Boolean).join(" · ")}</small>
            <span className="resa-tags">
              <i className={`bk bk-${r.status}`}>{STATUS[r.status]}</i>
              {r.status === "reservee" && <i className={r.payment === "paye" ? "bk bk-reservee" : "bk"}>{PAY[r.payment]}</i>}
              {r.amount != null && <i>{money(r.amount, r.currency)}</i>}
              {(r.documents?.length ?? 0) > 0 && <i>{r.documents.length} document{r.documents.length > 1 ? "s" : ""}</i>}
            </span>
          </button>
        ))}
        <button className="itin-add" onClick={() => setEditing({ type: "hebergement", status: "a_reserver", payment: "a_payer", currency: "EUR", documents: [] })}><Icon name="plus" size={16} /> Ajouter une réservation</button>
      </div>
      {current && !editing && <ResaSheet r={current} stops={stops} d={d} onEdit={() => setEditing(current)} onClose={() => setOpen(null)} onChanged={load} />}
      {editing && <ResaEditor d={d} r={editing} stops={stops} onClose={(ch) => { setEditing(null); if (ch) load(); }} />}
    </section>
  );
}

function ResaSheet({ r, stops, d, onEdit, onClose, onChanged }: { r: Resa; stops: StopLite[]; d: Destination; onEdit: () => void; onClose: () => void; onChanged: () => void }) {
  const stop = stops.find((s) => s.id === r.stop_id);
  const [msg, setMsg] = useState<string | null>(null);
  const rows: [string, string | null][] = [
    ["Date", r.start_at ? when(r.start_at) + (r.end_at ? ` → ${when(r.end_at)}` : "") : null],
    ["Numéro de réservation", r.reference], ["Montant", r.amount != null ? money(r.amount, r.currency) : null],
    ["Paiement", PAY[r.payment]], ["Adresse", r.address],
    ["Étape du programme", stop ? `Jour ${stop.day} · ${stop.title}` : null], ["Notes", r.note],
  ];
  async function toBudget(kind: "prevu" | "reel") {
    if (r.amount == null) { setMsg("Indiquez d'abord un montant."); return; }
    const rate = r.currency === "EUR" ? 1 : Number(d.rates?.[r.currency] ?? 1);
    const { data: cat } = await supabase.from("budget_categories").select("id,name");
    const want = { vol: "Vols", hebergement: "Hébergement", train: "Transports", voiture: "Transports", activite: "Activités et visites", restaurant: "Restaurants et cafés" }[r.type] ?? "Autres dépenses";
    const { error } = await supabase.from("budget_lines").insert({ destination_id: d.id, kind, label: r.name, amount: r.amount, currency: r.currency, rate, reservation_id: r.id, category_id: (cat ?? []).find((c) => c.name === want)?.id ?? null });
    setMsg(error ? (error.code === "23505" ? `Déjà comptée dans le ${kind === "prevu" ? "prévisionnel" : "réel"}.` : error.message) : `Ajoutée au ${kind === "prevu" ? "prévisionnel" : "budget réel"}.`);
  }
  async function remove() {
    if (!confirm(`Supprimer la réservation « ${r.name} » et ses documents ?`)) return;
    await supabase.from("reservations").delete().eq("id", r.id);
    for (const doc of r.documents ?? []) await deleteDocument(doc.ref);
    onClose(); onChanged();
  }
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal mb-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="mb-head"><p className="mb-eb">{typeLabel(r.type)} · {STATUS[r.status]}</p><h2>{r.name}</h2></div>
        <dl className="mb-info">{rows.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <PlaceUses placeId={r.place_id} self={r.id} />
        {(r.documents?.length ?? 0) > 0 && (
          <div className="resa-docs">
            {r.documents.map((doc) => <DocTile key={doc.ref} doc={doc} />)}
          </div>
        )}
        <div className="sheet-links">
          {r.url && <a className="btn ghost small" href={r.url} target="_blank" rel="noreferrer"><Icon name="external" size={14} /> Ma réservation</a>}
          {(r.address || r.lat != null) && <a className="btn ghost small" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(r.lat != null ? `${r.lat},${r.lng}` : String(r.address))}`} target="_blank" rel="noreferrer"><Icon name="pin" size={14} /> Maps</a>}
          <button className="btn ghost small" onClick={() => toBudget(r.status === "reservee" && r.payment === "paye" ? "reel" : "prevu")}>→ Budget</button>
        </div>
        {msg && <p className="hint">{msg}</p>}
        <div className="actions">
          <button className="link-btn danger-link" onClick={remove}><Icon name="trash" size={15} /> Supprimer</button>
          <span className="grow" />
          <button className="btn ghost" onClick={onClose}>Fermer</button>
          <button className="btn primary" onClick={onEdit}>Modifier</button>
        </div>
      </div>
    </div>
  );
}

/** Un document : image (billet, QR code) affichée en grand, PDF ouvert d'un toucher. */
function DocTile({ doc }: { doc: Doc }) {
  const [img, setImg] = useState<string | null>(null);
  const isImg = (doc.type || "").startsWith("image/");
  useEffect(() => {
    if (!isImg) return;
    let url: string | null = null;
    documentBlob(doc.ref).then((b) => { if (b) { url = URL.createObjectURL(b); setImg(url); } });
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [doc.ref, isImg]);
  return (
    <button className="resa-doc" onClick={() => openDocument(doc)}>
      {isImg && img ? <img src={img} alt="" /> : <span className="resa-doc-ic">{(doc.type || "").includes("pdf") ? "PDF" : "DOC"}</span>}
      <small>{doc.name}</small>
    </button>
  );
}

function ResaEditor({ d, r, stops, onClose }: { d: Destination; r: Partial<Resa>; stops: StopLite[]; onClose: (changed: boolean) => void }) {
  const [v, setV] = useState<Partial<Resa>>(r);
  const [busy, setBusy] = useState(false);
  const [up, setUp] = useState(0);
  const set = (p: Partial<Resa>) => setV((x) => ({ ...x, ...p }));

  async function addDocs(files: FileList | null) {
    if (!files?.length) return;
    setUp(files.length);
    const docs: Doc[] = [];
    for (const f of Array.from(files)) { try { docs.push(await saveDocument(f)); } catch (e) { alert(`« ${f.name} » n'a pas pu être enregistré : ${(e as Error).message}`); } setUp((n) => n - 1); }
    setV((x) => ({ ...x, documents: [...(x.documents ?? []), ...docs] }));
  }
  async function removeDoc(doc: Doc) {
    if (!confirm(`Retirer « ${doc.name} » ?`)) return;
    setV((x) => ({ ...x, documents: (x.documents ?? []).filter((y) => y.ref !== doc.ref) }));
    await deleteDocument(doc.ref);
  }
  async function save() {
    if (!v.name?.trim()) return;
    setBusy(true);
    const row: Partial<Resa> = {
      type: v.type ?? "autre", name: v.name.trim(), start_at: v.start_at ?? null, end_at: v.end_at ?? null, address: v.address?.trim() || null,
      reference: v.reference?.trim() || null, amount: v.amount == null || String(v.amount).trim() === "" ? null : Number(String(v.amount).replace(",", ".")),
      currency: (v.currency || "EUR").toUpperCase(), status: v.status ?? "a_reserver", payment: v.payment ?? "a_payer", url: v.url?.trim() || null,
      documents: v.documents ?? [], note: v.note?.trim() || null, stop_id: v.stop_id || null, place_id: v.place_id ?? null,
    };
    if (row.place_id && v.lat != null) Object.assign(row, { lat: v.lat, lng: v.lng });
    else if (row.address && row.address !== r.address) Object.assign(row, (await geocode(`${row.address}, ${d.name}`)) ?? { lat: null, lng: null });
    const res = r.id ? await supabase.from("reservations").update(row).eq("id", r.id) : await supabase.from("reservations").insert({ ...row, destination_id: d.id }).select("id").single();
    // Étape liée : elle connaît aussi sa réservation (et son statut)
    const rid = r.id ?? (res.data as { id?: string } | null)?.id;
    if (rid && row.stop_id) await supabase.from("itinerary_stops").update({ reservation_id: rid, booking_status: row.status }).eq("id", row.stop_id);
    setBusy(false); onClose(!res.error);
  }

  return (
    <div className="modal-backdrop" onClick={() => onClose(false)}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{r.id ? "Modifier la réservation" : "Nouvelle réservation"}</h2>
        <div className="resa-types">{RESA_TYPES.map((t) => <button key={t.id} className={v.type === t.id ? "on" : ""} onClick={() => set({ type: t.id })}>{t.label}</button>)}</div>
        <label className="field"><span>Nom</span><input value={v.name ?? ""} onChange={(e) => set({ name: e.target.value })} placeholder="Hôtel Hobo" autoFocus={!r.id} /></label>
        <div className="itin-form-row">
          <label className="field"><span>{v.type === "hebergement" ? "Arrivée" : "Début"}</span><input type="datetime-local" value={toLocalInput(v.start_at ?? null)} onChange={(e) => set({ start_at: fromLocalInput(e.target.value) })} /></label>
          <label className="field"><span>{v.type === "hebergement" ? "Départ" : "Fin"}</span><input type="datetime-local" value={toLocalInput(v.end_at ?? null)} onChange={(e) => set({ end_at: fromLocalInput(e.target.value) })} /></label>
        </div>
        <div className="segmented three">{(Object.keys(STATUS) as (keyof typeof STATUS)[]).map((k) => <button key={k} className={v.status === k ? "on" : ""} onClick={() => set({ status: k })}>{STATUS[k]}</button>)}</div>
        <label className="field"><span>Numéro de réservation</span><input value={v.reference ?? ""} onChange={(e) => set({ reference: e.target.value })} placeholder="ABC123" /></label>
        <div className="itin-form-row">
          <label className="field"><span>Montant</span><input inputMode="decimal" value={v.amount ?? ""} onChange={(e) => set({ amount: e.target.value as unknown as number })} placeholder="540" /></label>
          <label className="field"><span>Devise</span><input value={v.currency ?? "EUR"} maxLength={3} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} /></label>
        </div>
        <label className="field"><span>Paiement</span>
          <select value={v.payment ?? "a_payer"} onChange={(e) => set({ payment: e.target.value as Resa["payment"] })}>{(Object.keys(PAY) as (keyof typeof PAY)[]).map((k) => <option key={k} value={k}>{PAY[k]}</option>)}</select>
        </label>
        <label className="field"><span>Adresse</span><input value={v.address ?? ""} onChange={(e) => set({ address: e.target.value })} placeholder="Brunkebergstorg 4, Stockholm" /></label>
        <PlaceLink d={d} placeId={v.place_id} name={v.name} address={v.address} lat={v.lat} lng={v.lng} category={v.type === "hebergement" ? "hotel" : v.type === "restaurant" ? "restaurant" : v.type === "activite" ? "activite" : "autre"}
          onChange={(p) => set(p ? { place_id: p.id, address: p.address ?? v.address ?? null, lat: p.lat, lng: p.lng } : { place_id: null })} />
        <label className="field"><span>Lien vers la réservation</span><input type="url" value={v.url ?? ""} onChange={(e) => set({ url: e.target.value })} placeholder="https://…" /></label>
        <div className="field"><span>Billets et documents (PDF, captures, QR codes) — privés</span>
          <div className="resa-docs edit">
            {(v.documents ?? []).map((doc) => <span key={doc.ref} className="resa-doc"><span className="resa-doc-ic">{(doc.type || "").includes("pdf") ? "PDF" : "IMG"}</span><small>{doc.name}</small><button className="itin-photo-x" onClick={() => removeDoc(doc)} aria-label="Retirer">×</button></span>)}
            <label className="resa-doc add">{up > 0 ? <small>{up} en cours…</small> : <><Icon name="plus" size={18} /><small>Ajouter</small></>}<input type="file" accept="application/pdf,image/*" multiple hidden onChange={(e) => { addDocs(e.target.files); e.target.value = ""; }} /></label>
          </div>
        </div>
        <label className="field"><span>Étape du programme liée</span>
          <select value={v.stop_id ?? ""} onChange={(e) => set({ stop_id: e.target.value || null })}>
            <option value="">Aucune</option>{stops.map((s) => <option key={s.id} value={s.id}>Jour {s.day} · {s.title}{s.plan === "pluie" ? " (pluie)" : ""}</option>)}
          </select>
        </label>
        <label className="field"><span>Notes</span><textarea rows={2} value={v.note ?? ""} onChange={(e) => set({ note: e.target.value })} /></label>
        <div className="actions">
          <span className="grow" />
          <button className="btn ghost" onClick={() => onClose(false)}>Annuler</button>
          <button className="btn primary" onClick={save} disabled={busy || up > 0 || !v.name?.trim()}>{busy ? "…" : "Enregistrer"}</button>
        </div>
      </div>
    </div>
  );
}
