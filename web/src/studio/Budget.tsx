import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useTableChange } from "./useStudio";
import { Icon } from "../components/Icon";
import type { Destination } from "./model";

type Cat = { id: string; name: string; position: number };
export type Line = {
  id: string; destination_id: string; category_id: string | null; label: string; kind: "prevu" | "reel"; amount: number;
  currency: string; rate: number; shared: boolean; person: string | null; date: string | null;
  reservation_id: string | null; stop_id: string | null; note: string | null;
};
type ResaLite = { id: string; name: string; type: string; amount: number | null; currency: string; status: string };
type StopLite = { id: string; title: string; day: number; price: number | null; currency: string | null; plan: string };

const eur = (n: number) => `${Math.round(n).toLocaleString("fr-FR")} €`;
const toEur = (l: Pick<Line, "amount" | "rate">) => Number(l.amount || 0) * Number(l.rate || 1);
const RESA_CAT: Record<string, string> = { vol: "Vols", hebergement: "Hébergement", train: "Transports", voiture: "Transports", activite: "Activités et visites", restaurant: "Restaurants et cafés", autre: "Autres dépenses" };

/** Budget d'un voyage : prévisionnel et dépenses réelles, en euros, par catégorie et par personne. */
export function Budget({ d }: { d: Destination }) {
  const [lines, setLines] = useState<Line[] | null>(null);
  const [cats, setCats] = useState<Cat[]>([]);
  const [resas, setResas] = useState<ResaLite[]>([]);
  const [stops, setStops] = useState<StopLite[]>([]);
  const [kind, setKind] = useState<"prevu" | "reel">(d.status === "termine" || d.status === "en_cours" ? "reel" : "prevu");
  const [editing, setEditing] = useState<Partial<Line> | null>(null);
  const [missing, setMissing] = useState(false);
  const travelers = Math.max(1, d.travelers ?? 2);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("budget_lines").select("*").eq("destination_id", d.id).order("date", { nullsFirst: false }).order("created_at");
    setMissing(Boolean(error)); setLines((data as Line[]) ?? []);
  }, [d.id]);
  const loadRefs = useCallback(async () => {
    const [c, r, s] = await Promise.all([
      supabase.from("budget_categories").select("id,name,position").order("position"),
      supabase.from("reservations").select("id,name,type,amount,currency,status").eq("destination_id", d.id),
      supabase.from("itinerary_stops").select("id,title,day,price,currency,plan").eq("destination_id", d.id).neq("plan", "reel").order("day").order("position"),
    ]);
    setCats((c.data as Cat[]) ?? []); setResas((r.data as ResaLite[]) ?? []); setStops((s.data as StopLite[]) ?? []);
  }, [d.id]);
  useTableChange(["budget_lines"], load);
  useTableChange(["budget_categories", "reservations", "itinerary_stops"], loadRefs);
  useEffect(() => { load(); loadRefs(); }, [load, loadRefs]);

  const sum = (k: "prevu" | "reel", f?: (l: Line) => boolean) => (lines ?? []).filter((l) => l.kind === k && (!f || f(l))).reduce((s, l) => s + toEur(l), 0);
  const planned = sum("prevu"), real = sum("reel");
  const byCat = useMemo(() => {
    const rows = [...cats.map((c) => ({ id: c.id as string | null, name: c.name })), { id: null, name: "Sans catégorie" }]
      .map((c) => ({ ...c, prevu: sum("prevu", (l) => l.category_id === c.id), reel: sum("reel", (l) => l.category_id === c.id) }))
      .filter((c) => c.prevu || c.reel);
    return rows;
  }, [lines, cats]); // eslint-disable-line
  const max = Math.max(1, ...byCat.map((c) => Math.max(c.prevu, c.reel)));
  const people = [...new Set((lines ?? []).filter((l) => !l.shared && l.person).map((l) => l.person as string))];
  const shownLines = (lines ?? []).filter((l) => l.kind === kind);
  const gap = real - planned;

  async function setTravelers(n: number) {
    await supabase.from("destinations").update({ travelers: Math.max(1, Math.min(20, n)) }).eq("id", d.id);
  }

  // Ajouts groupés, sans doublon (une réservation / une étape ne compte qu'une fois par colonne)
  const catId = (name: string) => cats.find((c) => c.name === name)?.id ?? null;
  const rateOf = (cur: string) => (cur === "EUR" ? 1 : Number(d.rates?.[cur] ?? 1));
  const linkedResa = new Set((lines ?? []).filter((l) => l.kind === kind && l.reservation_id).map((l) => l.reservation_id));
  const linkedStop = new Set((lines ?? []).filter((l) => l.kind === kind && l.stop_id).map((l) => l.stop_id));
  const resaTodo = resas.filter((r) => r.status !== "annulee" && Number(r.amount) > 0 && !linkedResa.has(r.id));
  const stopTodo = stops.filter((s) => s.plan === "beau" && Number(s.price) > 0 && !linkedStop.has(s.id));
  async function importAll() {
    const rows = [
      ...resaTodo.map((r) => ({ destination_id: d.id, kind, label: r.name, amount: Number(r.amount), currency: r.currency, rate: rateOf(r.currency), category_id: catId(RESA_CAT[r.type] ?? "Autres dépenses"), reservation_id: r.id })),
      ...stopTodo.map((s) => ({ destination_id: d.id, kind, label: s.title, amount: Number(s.price) * travelers, currency: s.currency ?? "EUR", rate: rateOf(s.currency ?? "EUR"), category_id: catId("Activités et visites"), stop_id: s.id, note: `${s.price} × ${travelers} voyageurs` })),
    ];
    if (rows.length) await supabase.from("budget_lines").insert(rows);
    load();
  }

  if (missing) return null;
  return (
    <section className="budget">
      <div className="section-row"><h3>Budget</h3>
        <div className="bud-trav">
          <button onClick={() => setTravelers(travelers - 1)} aria-label="Un voyageur de moins">−</button>
          <span>{travelers} voyageur{travelers > 1 ? "s" : ""}</span>
          <button onClick={() => setTravelers(travelers + 1)} aria-label="Un voyageur de plus">+</button>
        </div>
      </div>

      <div className="bud-card">
        <div className="bud-totals">
          <div><small>Prévu</small><b>{eur(planned)}</b><em>{eur(planned / travelers)} / pers.</em></div>
          <div><small>Dépensé</small><b>{eur(real)}</b><em>{eur(real / travelers)} / pers.</em></div>
          <div className={gap > 0 ? "over" : "under"}><small>Écart</small><b>{planned || real ? `${gap > 0 ? "+" : gap < 0 ? "−" : ""}${eur(Math.abs(gap))}` : "—"}</b><em>{planned ? `${Math.round((real / planned) * 100)} % du prévu` : ""}</em></div>
        </div>
        {planned > 0 && <div className="bud-gauge"><i style={{ width: `${Math.min(100, (real / planned) * 100)}%` }} className={real > planned ? "over" : ""} /></div>}
        {byCat.length > 0 && (
          <ul className="bud-cats">
            {byCat.map((c) => (
              <li key={c.id ?? "none"}>
                <span>{c.name}</span>
                <div className="bud-bars"><i className="p" style={{ width: `${(c.prevu / max) * 100}%` }} /><i className={`r ${c.reel > c.prevu && c.prevu ? "over" : ""}`} style={{ width: `${(c.reel / max) * 100}%` }} /></div>
                <small>{eur(c.reel)} / {eur(c.prevu)}</small>
              </li>
            ))}
          </ul>
        )}
        {byCat.length > 0 && <p className="bud-legend"><i className="p" /> prévu <i className="r" /> dépensé</p>}
        {people.length > 0 && (
          <p className="bud-people">Dépenses individuelles : {people.map((p) => `${p} ${eur(sum("reel", (l) => !l.shared && l.person === p) || sum("prevu", (l) => !l.shared && l.person === p))}`).join(" · ")}</p>
        )}
      </div>

      <div className="itin-switch two bud-switch" role="tablist">
        <button className={kind === "prevu" ? "on" : ""} onClick={() => setKind("prevu")}>Prévisionnel</button>
        <button className={kind === "reel" ? "on" : ""} onClick={() => setKind("reel")}>Dépenses réelles</button>
        <i className="itin-thumb" style={{ width: "calc((100% - 8px) / 2)", transform: `translateX(${kind === "prevu" ? 0 : 100}%)` }} />
      </div>

      <div className="bud-lines">
        {shownLines.length === 0 && <p className="itin-empty">{kind === "prevu" ? "Ajoutez vos postes prévus : vols, hébergement, activités…" : "Notez vos dépenses au fil du voyage."}</p>}
        {cats.concat([{ id: "", name: "Sans catégorie", position: 999 }]).map((c) => {
          const ls = shownLines.filter((l) => (l.category_id ?? "") === c.id);
          if (!ls.length) return null;
          return (
            <div key={c.id || "none"} className="bud-group">
              <p className="bud-group-h"><span>{c.name}</span><b>{eur(ls.reduce((s, l) => s + toEur(l), 0))}</b></p>
              {ls.map((l) => (
                <button key={l.id} className="bud-line" onClick={() => setEditing(l)}>
                  <span className="bud-line-t">{l.label}<small>{[l.date && new Date(l.date + "T12:00").toLocaleDateString("fr-FR", { day: "numeric", month: "short" }), !l.shared && (l.person ? `pour ${l.person}` : "individuelle"), l.reservation_id && "réservation", l.stop_id && "activité"].filter(Boolean).join(" · ")}</small></span>
                  <span className="bud-line-a">{eur(toEur(l))}{l.currency !== "EUR" && <small>{Number(l.amount).toLocaleString("fr-FR")} {l.currency}</small>}</span>
                </button>
              ))}
            </div>
          );
        })}
        {(resaTodo.length > 0 || stopTodo.length > 0) && (
          <button className="bud-import" onClick={importAll}>
            Ajouter {[resaTodo.length && `${resaTodo.length} réservation${resaTodo.length > 1 ? "s" : ""}`, stopTodo.length && `${stopTodo.length} activité${stopTodo.length > 1 ? "s" : ""} payante${stopTodo.length > 1 ? "s" : ""}`].filter(Boolean).join(" et ")} au {kind === "prevu" ? "prévisionnel" : "réel"}
          </button>
        )}
        <button className="itin-add" onClick={() => setEditing({ kind, shared: true, currency: "EUR", rate: 1 })}><Icon name="plus" size={16} /> {kind === "prevu" ? "Ajouter un poste prévu" : "Ajouter une dépense"}</button>
      </div>

      {editing && <LineEditor d={d} line={editing} cats={cats} resas={resas} stops={stops} rateOf={rateOf} onClose={(ch) => { setEditing(null); if (ch) load(); }} />}
    </section>
  );
}

function LineEditor({ d, line, cats, resas, stops, rateOf, onClose }: {
  d: Destination; line: Partial<Line>; cats: Cat[]; resas: ResaLite[]; stops: StopLite[];
  rateOf: (c: string) => number; onClose: (changed: boolean) => void;
}) {
  const [v, setV] = useState<Partial<Line>>({ ...line, amount: line.amount ?? (undefined as unknown as number) });
  const [err, setErr] = useState<string | null>(null);
  const set = (p: Partial<Line>) => setV((x) => ({ ...x, ...p }));
  const cur = (v.currency || "EUR").toUpperCase();
  const amount = Number(String(v.amount ?? "").replace(",", "."));

  async function save() {
    if (!v.label?.trim() || !Number.isFinite(amount)) { setErr("Indiquez un libellé et un montant."); return; }
    const rate = cur === "EUR" ? 1 : Number(String(v.rate ?? rateOf(cur)).replace(",", ".")) || 1;
    const row = {
      label: v.label.trim(), kind: v.kind ?? "prevu", amount, currency: cur, rate, category_id: v.category_id || null,
      shared: v.shared !== false, person: v.shared === false ? v.person?.trim() || null : null, date: v.date || null,
      reservation_id: v.reservation_id || null, stop_id: v.stop_id || null, note: v.note?.trim() || null,
    };
    const res = line.id ? await supabase.from("budget_lines").update(row).eq("id", line.id) : await supabase.from("budget_lines").insert({ ...row, destination_id: d.id });
    if (res.error) { setErr(res.error.code === "23505" ? "Cette réservation ou cette activité est déjà comptée dans cette colonne du budget." : res.error.message); return; }
    // Taux mémorisé pour ce voyage
    if (cur !== "EUR" && rate !== Number(d.rates?.[cur])) {
      await supabase.from("destinations").update({ rates: { ...(d.rates ?? {}), [cur]: rate } }).eq("id", d.id);
    }
    onClose(true);
  }
  async function remove() {
    if (!line.id || !confirm(`Supprimer « ${line.label} » du budget ?`)) return;
    await supabase.from("budget_lines").delete().eq("id", line.id); onClose(true);
  }

  return (
    <div className="modal-backdrop" onClick={() => onClose(false)}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{line.id ? "Modifier" : v.kind === "reel" ? "Nouvelle dépense" : "Nouveau poste prévu"}</h2>
        <div className="segmented duo">
          <button className={v.kind !== "reel" ? "on" : ""} onClick={() => set({ kind: "prevu" })}>Prévu</button>
          <button className={v.kind === "reel" ? "on" : ""} onClick={() => set({ kind: "reel" })}>Réel</button>
        </div>
        <label className="field"><span>Libellé</span><input value={v.label ?? ""} onChange={(e) => set({ label: e.target.value })} placeholder="Hôtel Hobo, 3 nuits" autoFocus={!line.id} /></label>
        <label className="field"><span>Catégorie</span>
          <select value={v.category_id ?? ""} onChange={(e) => set({ category_id: e.target.value || null })}>
            <option value="">Sans catégorie</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <div className="itin-form-row">
          <label className="field"><span>Montant total</span><input inputMode="decimal" value={v.amount ?? ""} onChange={(e) => set({ amount: e.target.value as unknown as number })} placeholder="450" /></label>
          <label className="field"><span>Devise</span><input value={v.currency ?? "EUR"} maxLength={3} onChange={(e) => { const c = e.target.value.toUpperCase(); set({ currency: c, rate: c === "EUR" ? 1 : rateOf(c) }); }} placeholder="EUR" /></label>
        </div>
        {cur !== "EUR" && (
          <label className="field"><span>Taux : 1 {cur} = … €</span><input inputMode="decimal" value={v.rate ?? rateOf(cur)} onChange={(e) => set({ rate: e.target.value as unknown as number })} placeholder="0,087" />
            <small className="hint">{Number.isFinite(amount) ? `≈ ${Math.round(amount * (Number(String(v.rate ?? rateOf(cur)).replace(",", ".")) || 1))} €` : ""} · gardé pour ce voyage</small>
          </label>
        )}
        <div className="segmented duo">
          <button className={v.shared !== false ? "on" : ""} onClick={() => set({ shared: true })}>Commune</button>
          <button className={v.shared === false ? "on" : ""} onClick={() => set({ shared: false })}>Individuelle</button>
        </div>
        {v.shared === false && <label className="field"><span>Pour qui</span><input value={v.person ?? ""} onChange={(e) => set({ person: e.target.value })} placeholder="Maëlig" /></label>}
        <label className="field"><span>Date</span><input type="date" value={v.date ?? ""} onChange={(e) => set({ date: e.target.value })} /></label>
        <label className="field"><span>Réservation liée</span>
          <select value={v.reservation_id ?? ""} onChange={(e) => set({ reservation_id: e.target.value || null })}>
            <option value="">Aucune</option>{resas.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
        <label className="field"><span>Activité liée</span>
          <select value={v.stop_id ?? ""} onChange={(e) => set({ stop_id: e.target.value || null })}>
            <option value="">Aucune</option>{stops.map((s) => <option key={s.id} value={s.id}>Jour {s.day} · {s.title}</option>)}
          </select>
        </label>
        <label className="field"><span>Note</span><input value={v.note ?? ""} onChange={(e) => set({ note: e.target.value })} /></label>
        {err && <p className="notice error">{err}</p>}
        <div className="actions">
          {line.id && <button className="link-btn danger-link" onClick={remove}><Icon name="trash" size={15} /> Supprimer</button>}
          <span className="grow" />
          <button className="btn ghost" onClick={() => onClose(false)}>Annuler</button>
          <button className="btn primary" onClick={save}>Enregistrer</button>
        </div>
      </div>
    </div>
  );
}
