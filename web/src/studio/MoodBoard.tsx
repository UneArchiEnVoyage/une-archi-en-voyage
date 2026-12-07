import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { deletePhoto, getBoard, savePhoto, setBoard } from "./localPhotos";
import { Photo } from "./Photo";

/** Mood board libre d'une destination : photos en vrac, en mosaïque. Tout reste sur cet appareil. */
export function MoodBoard({ destId }: { destId: string }) {
  const [refs, setRefs] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(0);
  const [zoom, setZoom] = useState<string | null>(null);

  useEffect(() => { getBoard(destId).then(setRefs); }, [destId]);

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setBusy(files.length);
    const added: string[] = [];
    for (const f of Array.from(files)) {
      try { added.push(await savePhoto(f)); } catch { /* ignorée */ }
      setBusy((n) => n - 1);
    }
    const next = [...added.reverse(), ...(refs ?? [])];
    setRefs(next);
    await setBoard(destId, next);
  }

  async function remove(ref: string) {
    const next = (refs ?? []).filter((r) => r !== ref);
    setRefs(next);
    setZoom(null);
    await setBoard(destId, next);
    await deletePhoto(ref);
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
      {refs && refs.length === 0 && (
        <p className="hint">Ajoutez des photos en vrac : ambiances, matières, couleurs, inspirations… Elles restent sur cet appareil.</p>
      )}
      {refs && refs.length > 0 && (
        <div className="mood">
          {refs.map((r) => (
            <button key={r} className="mood-item" onClick={() => setZoom(r)}><Photo src={r} /></button>
          ))}
        </div>
      )}
      {zoom && (
        <div className="mood-zoom" onClick={() => setZoom(null)}>
          <Photo src={zoom} />
          <div className="mood-zoom-bar" onClick={(e) => e.stopPropagation()}>
            <button className="btn ghost" onClick={() => setZoom(null)}>Fermer</button>
            <button className="btn danger-btn" onClick={() => remove(zoom)}><Icon name="trash" size={16} /> Retirer</button>
          </div>
        </div>
      )}
    </>
  );
}
