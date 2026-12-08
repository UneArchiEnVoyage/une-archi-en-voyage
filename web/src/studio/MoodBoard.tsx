import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabase";
import { Icon } from "../components/Icon";
import { deletePhoto, savePhoto } from "./localPhotos";
import { Photo } from "./Photo";

type Mood = { id: string; ref: string };

/** Mood board libre d'une destination : photos en vrac, en mosaïque, synchronisées sur tous les appareils. */
export function MoodBoard({ destId }: { destId: string }) {
  const [items, setItems] = useState<Mood[] | null>(null);
  const [busy, setBusy] = useState(0);
  const [zoom, setZoom] = useState<Mood | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase.from("mood_photos").select("id,ref").eq("destination_id", destId).order("created_at", { ascending: false });
    setItems((data as Mood[]) ?? []);
  }, [destId]);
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
            <button key={m.id} className="mood-item" onClick={() => setZoom(m)}><Photo src={m.ref} /></button>
          ))}
        </div>
      )}
      {zoom && (
        <div className="mood-zoom" onClick={() => setZoom(null)}>
          <Photo src={zoom.ref} />
          <div className="mood-zoom-bar" onClick={(e) => e.stopPropagation()}>
            <button className="btn ghost" onClick={() => setZoom(null)}>Fermer</button>
            <button className="btn danger-btn" onClick={() => remove(zoom)}><Icon name="trash" size={16} /> Retirer</button>
          </div>
        </div>
      )}
    </>
  );
}
