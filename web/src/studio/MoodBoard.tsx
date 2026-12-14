import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabase";
import { useTableChange } from "./useStudio";
import { Icon } from "../components/Icon";
import { deletePhoto, savePhoto } from "./localPhotos";
import { Photo } from "./Photo";

type Mood = { id: string; ref: string; caption?: string | null };

/** Mood board libre d'une destination : photos en vrac, en mosaïque, synchronisées sur tous les appareils. */
export function MoodBoard({ destId }: { destId: string }) {
  const [items, setItems] = useState<Mood[] | null>(null);
  const [busy, setBusy] = useState(0);
  const [zoom, setZoom] = useState<Mood | null>(null);
  const [caption, setCaption] = useState("");
  const [capErr, setCapErr] = useState(false);
  const open = (m: Mood) => { setZoom(m); setCaption(m.caption ?? ""); setCapErr(false); };
  async function saveCaption() {
    if (!zoom || caption.trim() === (zoom.caption ?? "")) return;
    const v = caption.trim() || null;
    const { error } = await supabase.from("mood_photos").update({ caption: v }).eq("id", zoom.id);
    if (error) { setCapErr(true); return; }
    setItems((x) => (x ?? []).map((i) => (i.id === zoom.id ? { ...i, caption: v } : i)));
    setZoom({ ...zoom, caption: v });
  }

  const load = useCallback(async () => {
    const q = (cols: string) => supabase.from("mood_photos").select(cols).eq("destination_id", destId).order("created_at", { ascending: false });
    let { data, error } = await q("id,ref,caption");
    if (error) ({ data } = await q("id,ref")); // colonne « caption » pas encore créée : on affiche quand même les photos
    setItems((data as unknown as Mood[]) ?? []);
  }, [destId]);
  useTableChange(["mood_photos"], load);
  useEffect(() => { load(); }, [load]);

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setBusy(files.length);
    for (const f of Array.from(files)) {
      try {
        const ref = await savePhoto(f);
        await supabase.from("mood_photos").insert({ destination_id: destId, ref });
      } catch { /* ignorée */ }
      setBusy((n) => n - 1);
    }
    load();
  }

  async function remove(m: Mood) {
    setZoom(null);
    setItems((x) => (x ?? []).filter((i) => i.id !== m.id));
    await supabase.from("mood_photos").delete().eq("id", m.id);
    await deletePhoto(m.ref);
  }

  return (
    <>
      <div className="section-row">
        <h3>Mood board</h3>
        <label className="link-btn mood-add">
          {busy > 0 ? `${busy} en cours…` : <><Icon name="plus" size={16} /> Photos</>}
          <input type="file" accept="image/*" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
        </label>
      </div>
      {items && items.length === 0 && (
        <p className="hint">Ajoutez des photos en vrac : ambiances, matières, couleurs, inspirations…</p>
      )}
      {items && items.length > 0 && (
        <div className={`mood mood-n${Math.min(items.length, 3)}`}>
          {items.map((m) => (
            <button key={m.id} className="mood-item" onClick={() => open(m)}>
              <Photo src={m.ref} />
              {m.caption && <span className="mood-cap">{m.caption}</span>}
            </button>
          ))}
        </div>
      )}
      {zoom && (
        <div className="mood-zoom" onClick={() => { saveCaption(); setZoom(null); }}>
          <Photo src={zoom.ref} />
          <div className="mood-legend" onClick={(e) => e.stopPropagation()}>
            <textarea rows={2} value={caption} onChange={(e) => setCaption(e.target.value)} onBlur={saveCaption}
              placeholder="Légende : lieu, idée que la photo vous a donnée…" />
            {capErr && <small>Légende non enregistrée : lancez d'abord le fichier SQL dans Supabase.</small>}
          </div>
          <div className="mood-zoom-bar" onClick={(e) => e.stopPropagation()}>
            <button className="btn ghost" onClick={() => { saveCaption(); setZoom(null); }}>Fermer</button>
            <button className="btn danger-btn" onClick={() => remove(zoom)}><Icon name="trash" size={16} /> Retirer</button>
          </div>
        </div>
      )}
    </>
  );
}
