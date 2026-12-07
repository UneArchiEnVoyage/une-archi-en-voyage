import { useState } from "react";
import { supabase } from "../supabase";
import { Icon } from "../components/Icon";
import { FORMATS, POST_STATUSES, RUBRIQUES, toLocalInput, type Bloc, type Destination, type Post } from "./model";
import { savePhoto } from "./localPhotos";
import { Photo } from "./Photo";

interface Props {
  post: Partial<Post> | null;
  destinations: Destination[];
  blocs: Bloc[];
  onClose: () => void;
}

export function PostEditor({ post, destinations, blocs, onClose }: Props) {
  const [draft, setDraft] = useState<Partial<Post>>({
    format: "carrousel", status: "a_preparer", photos: [], ...post,
  });
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Post>) => setDraft((d) => ({ ...d, ...patch }));
  const photos = draft.photos ?? [];

  async function addPhotos(files: FileList | null) {
    if (!files?.length) return;
    setUploading(files.length);
    const urls: string[] = [];
    for (const f of Array.from(files)) {
      try { urls.push(await savePhoto(f)); } catch { /* ignorée */ }
      setUploading((n) => n - 1);
    }
    if (urls.length < files.length) setError("Certaines photos n'ont pas pu être ajoutées.");
    setDraft((d) => ({ ...d, photos: [...(d.photos ?? []), ...urls] }));
  }

  function movePhoto(i: number, dir: -1 | 1) {
    const next = [...photos];
    const j = i + dir;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    set({ photos: next });
  }

  async function save(status?: Post["status"]) {
    setBusy(true);
    setError(null);
    const row = {
      title: draft.title || null,
      caption: draft.caption || null,
      rubrique: draft.rubrique || null,
      format: draft.format,
      status: status ?? draft.status,
      scheduled_at: draft.scheduled_at || null,
      destination_id: draft.destination_id || null,
      bloc_id: draft.bloc_id || null,
      canva_url: draft.canva_url?.trim() || null,
      photos,
    };
    const { error } = draft.id
      ? await supabase.from("posts").update(row).eq("id", draft.id)
      : await supabase.from("posts").insert(row);
    setBusy(false);
    if (error) return setError("Enregistrement impossible : " + error.message);
    onClose();
  }

  async function remove() {
    if (!draft.id || !confirm("Supprimer ce post ?")) return;
    await supabase.from("posts").delete().eq("id", draft.id);
    onClose();
  }

  return (
    <div className="sheet editor" role="dialog" aria-label="Post">
      <header className="editor-head">
        <button className="icon-btn" onClick={onClose} aria-label="Fermer"><Icon name="close" /></button>
        <h2>{draft.id ? "Modifier le post" : "Nouveau post"}</h2>
        <button className="btn small primary" disabled={busy || uploading > 0} onClick={() => save()}>Enregistrer</button>
      </header>

      <div className="editor-body">
        <div className="photo-row">
          {photos.map((url, i) => (
            <figure key={url} className="photo-thumb">
              <Photo src={url} />
              <span className="photo-num">{i + 1}</span>
              <div className="photo-tools">
                <button onClick={() => movePhoto(i, -1)} aria-label="Avancer">‹</button>
                <button onClick={() => set({ photos: photos.filter((u) => u !== url) })} aria-label="Retirer">×</button>
                <button onClick={() => movePhoto(i, 1)} aria-label="Reculer">›</button>
              </div>
            </figure>
          ))}
          <label className="photo-add">
            {uploading > 0 ? <span className="spinner" /> : <Icon name="image" size={26} />}
            <span>{uploading > 0 ? `${uploading} en cours…` : "Ajouter des photos"}</span>
            <small>Gardées sur cet appareil</small>
            <input type="file" accept="image/*" multiple hidden onChange={(e) => { addPhotos(e.target.files); e.target.value = ""; }} />
          </label>
        </div>

        <label className="field"><span>Titre (pour vous)</span>
          <input value={draft.title ?? ""} onChange={(e) => set({ title: e.target.value })} placeholder="Ex. Les toits de Gamla Stan" />
        </label>

        <label className="field"><span>Destination</span>
          <select value={draft.destination_id ?? ""} onChange={(e) => set({ destination_id: e.target.value || null })}>
            <option value="">—</option>
            {destinations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>

        <label className="field"><span>Bloc</span>
          <select value={draft.bloc_id ?? ""} onChange={async (e) => {
            if (e.target.value === "__new") {
              const d = destinations.find((x) => x.id === draft.destination_id);
              const n = blocs.filter((b) => b.destination_id === (draft.destination_id ?? null)).length + 1;
              const name = prompt("Nom du bloc", `${d?.name ?? "Bloc"} bloc ${String(n).padStart(2, "0")}`);
              if (!name) return;
              const { data } = await supabase.from("blocs").insert({ name, destination_id: draft.destination_id || null }).select("id").single();
              if (data) set({ bloc_id: data.id });
            } else set({ bloc_id: e.target.value || null });
          }}>
            <option value="">Hors bloc</option>
            {blocs.filter((b) => !draft.destination_id || b.destination_id === draft.destination_id || b.id === draft.bloc_id).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            <option value="__new">+ Nouveau bloc…</option>
          </select>
        </label>

        <div className="field"><span>Rubrique</span>
          <div className="chips wrap">
            {RUBRIQUES.map((r) => (
              <button key={r} className={`chip ${draft.rubrique === r ? "on" : ""}`} onClick={() => set({ rubrique: draft.rubrique === r ? null : r })}>{r}</button>
            ))}
          </div>
        </div>

        <div className="field"><span>Format</span>
          <div className="segmented four">
            {FORMATS.map((f) => (
              <button key={f.id} className={draft.format === f.id ? "on" : ""} onClick={() => set({ format: f.id })}>{f.label}</button>
            ))}
          </div>
        </div>

        <label className="field"><span>Légende</span>
          <textarea rows={7} value={draft.caption ?? ""} onChange={(e) => set({ caption: e.target.value })} placeholder="Votre texte, vos hashtags…" />
          <small className="hint">{(draft.caption ?? "").length} / 2200</small>
        </label>

        <label className="field"><span>Lien Canva</span>
          <input value={draft.canva_url ?? ""} onChange={(e) => set({ canva_url: e.target.value })} placeholder="https://www.canva.com/design/…" inputMode="url" />
          {draft.canva_url?.startsWith("http") && <a className="link-btn" href={draft.canva_url} target="_blank" rel="noreferrer">Ouvrir dans Canva</a>}
        </label>

        <label className="field"><span>Date de publication prévue</span>
          <input type="datetime-local" value={toLocalInput(draft.scheduled_at ?? null)}
            onChange={(e) => set({ scheduled_at: e.target.value ? new Date(e.target.value).toISOString() : null })} />
        </label>

        <div className="field"><span>Avancement</span>
          <div className="segmented three">
            {POST_STATUSES.map((s) => (
              <button key={s.id} className={draft.status === s.id ? "on" : ""} onClick={() => set({ status: s.id })}>{s.label}</button>
            ))}
          </div>
        </div>

        {error && <p className="error">{error}</p>}

        <div className="actions">
          <button className="btn primary" disabled={busy || uploading > 0} onClick={() => save(draft.scheduled_at && draft.status === "pret" ? "programme" : undefined)}>
            <Icon name="check" size={18} /> {draft.scheduled_at && draft.status === "pret" ? "Programmer" : "Enregistrer"}
          </button>
          {draft.caption && (
            <button className="btn ghost" onClick={() => navigator.clipboard?.writeText(draft.caption ?? "")}>Copier la légende</button>
          )}
        </div>

        {draft.id && (
          <div className="danger">
            {draft.status !== "publie" && <button className="btn ghost" onClick={() => save("publie")}>Marquer comme publié</button>}
            <button className="btn danger-btn" onClick={remove}><Icon name="trash" size={16} /> Supprimer</button>
          </div>
        )}
      </div>
    </div>
  );
}
