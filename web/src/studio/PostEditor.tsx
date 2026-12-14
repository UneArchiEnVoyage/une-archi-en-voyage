import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { Icon } from "../components/Icon";
import { FORMATS, POST_STATUSES, RUBRIQUES, toLocalInput, type Bloc, type Destination, type Post } from "./model";
import { photoFile, savePhoto } from "./localPhotos";
import { returnToTrier } from "./vracOrigin";
import { PhotoEditor } from "./PhotoEditor";
import { orderByDate, saveUpdates } from "./dateSync";
import { Photo } from "./Photo";

interface Props {
  post: Partial<Post> | null;
  destinations: Destination[];
  blocs: Bloc[];
  allPosts: Post[];
  onClose: () => void;
}

export function PostEditor({ post, destinations, blocs, allPosts, onClose }: Props) {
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

  // Retouche intégrée, non destructive : la nouvelle version prend la même place (l'original est conservé)
  const [retouching, setRetouching] = useState<number | null>(null);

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
      ...(!draft.id && draft.position && draft.bloc_id === post?.bloc_id ? { position: draft.position } : {}),
      canva_url: draft.canva_url?.trim() || null,
      photos,
    };
    const res = draft.id
      ? await supabase.from("posts").update(row).eq("id", draft.id).select("*").single()
      : await supabase.from("posts").insert(row).select("*").single();
    setBusy(false);
    if (res.error) return setError("Enregistrement impossible : " + res.error.message);
    // Date ou bloc changés : le feed suit l'ordre des dates
    const saved = res.data as Post;
    // Photos retirées du post : elles retournent dans « À trier », à leur ancienne place (jamais supprimées)
    const removed = (post?.photos ?? []).filter((r) => !photos.includes(r));
    if (removed.length) await returnToTrier(saved.id, removed, saved.destination_id, saved.bloc_id).catch(() => undefined);
    const before = allPosts.find((x) => x.id === saved.id);
    if (!before || before.scheduled_at !== saved.scheduled_at || before.bloc_id !== saved.bloc_id) {
      const next = [...allPosts.filter((x) => x.id !== saved.id), saved];
      await saveUpdates(orderByDate(next, saved.bloc_id ?? null)).catch(() => undefined);
    }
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

      {retouching !== null && photos[retouching] && (
        <PhotoEditor src={photos[retouching]} onDone={(ref) => { const i = retouching; setDraft((d) => ({ ...d, photos: (d.photos ?? []).map((u, j) => (j === i ? ref : u)) })); }} onClose={() => setRetouching(null)} />
      )}
      <div className="editor-body">
        <div className="photo-row">
          {photos.map((url, i) => (
            <figure key={url} className="photo-thumb">
              <Photo src={url} />
              <span className="photo-num">{i + 1}</span>
              <div className="photo-tools">
                <button onClick={() => movePhoto(i, -1)} aria-label="Avancer">‹</button>
                <button onClick={() => setRetouching(i)} aria-label="Retoucher">✎</button>
                {i > 0 && <button onClick={() => set({ photos: [url, ...photos.filter((u) => u !== url)] })} aria-label="Mettre en couverture" title="Mettre en couverture">★</button>}
                <button onClick={() => set({ photos: photos.filter((u) => u !== url) })} aria-label="Remettre dans À trier" title="Remettre dans « À trier »">×</button>
                <button onClick={() => movePhoto(i, 1)} aria-label="Reculer">›</button>
              </div>
            </figure>
          ))}
          <label className="photo-add">
            {uploading > 0 ? <span className="spinner" /> : <Icon name="image" size={26} />}
            <span>{uploading > 0 ? `${uploading} en cours…` : "Ajouter des photos"}</span>
            <small>Espace privé</small>
            <input type="file" accept="image/*" multiple hidden onChange={(e) => { addPhotos(e.target.files); e.target.value = ""; }} />
          </label>
        </div>

        {draft.slot_label && <p className="post-slot">{draft.slot_label}<small>numérotation automatique</small></p>}
        <label className="field"><span>Titre personnalisé (facultatif)</span>
          <input value={draft.title ?? ""} onChange={(e) => set({ title: e.target.value })} placeholder="Ex. Les toits de Gamla Stan" />
        </label>

        <label className="field"><span>Bloc</span>
          <select value={draft.bloc_id ? `b:${draft.bloc_id}` : draft.destination_id ? `d:${draft.destination_id}` : ""} onChange={async (e) => {
            const v = e.target.value;
            if (v.startsWith("b:")) {
              const bloc = blocs.find((b) => b.id === v.slice(2));
              set({ bloc_id: bloc?.id ?? null, destination_id: bloc?.destination_id ?? null });
            } else if (v.startsWith("d:")) {
              set({ bloc_id: null, destination_id: v.slice(2) });
            } else if (v.startsWith("new:") || v.startsWith("auto:")) {
              const destId = v.slice(v.indexOf(":") + 1);
              const d = destinations.find((x) => x.id === destId);
              const n = blocs.filter((b) => b.destination_id === destId).length + 1;
              const suggested = `${d?.name ?? "Bloc"} bloc ${String(n).padStart(2, "0")}`;
              const name = v.startsWith("auto:") ? suggested : prompt("Nom du nouveau bloc", suggested);
              if (!name?.trim()) return;
              const { data } = await supabase.from("blocs").insert({ name: name.trim(), destination_id: destId }).select("id").single();
              if (data) set({ bloc_id: data.id, destination_id: destId });
            } else {
              set({ bloc_id: null, destination_id: null });
            }
          }}>
            <option value="">Aucun</option>
            {destinations.map((d) => {
              const own = blocs.filter((b) => b.destination_id === d.id).sort((x, y) => x.position - y.position);
              if (own.length === 0) return <option key={d.id} value={`auto:${d.id}`}>{d.name}</option>;
              return (
                <optgroup key={d.id} label={d.name}>
                  {own.map((b) => <option key={b.id} value={`b:${b.id}`}>{b.name}</option>)}
                  <option value={`new:${d.id}`}>+ Ajouter un bloc {d.name}…</option>
                  {!draft.bloc_id && draft.destination_id === d.id && <option value={`d:${d.id}`}>{d.name} (à ranger dans un bloc)</option>}
                </optgroup>
              );
            })}
            {blocs.filter((b) => !b.destination_id).map((b) => <option key={b.id} value={`b:${b.id}`}>{b.name}</option>)}
          </select>
          {destinations.length === 0 && <small className="hint">Créez d'abord une destination (onglet Destinations) pour y ranger vos blocs.</small>}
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

        {photos.length > 0 && draft.status !== "publie" && (
          <PublishBox photos={photos} caption={draft.caption ?? ""} onPublished={() => save("publie")} />
        )}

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


/**
 * Publication semi-automatique : copie la légende puis ouvre le menu Partager de l'iPhone
 * avec les photos d'origine du post. Rien n'est envoyé en ligne : l'iPhone les passe directement à Instagram.
 */
/**
 * Copie prête pour Instagram : 1080 px de large (la taille qu'Instagram affiche), couleurs standard (sRGB),
 * JPEG haute qualité. Rien n'est recadré. Une photo déjà plus petite est envoyée telle quelle.
 * Réduction par paliers successifs : plus net qu'un seul redimensionnement.
 */
export async function forInstagram(file: File): Promise<File> {
  const W = 1080;
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
  if (bmp.width <= W) return file;
  let src: CanvasImageSource = bmp, w = bmp.width, h = bmp.height;
  const target = { w: W, h: Math.round((bmp.height * W) / bmp.width) };
  while (w / 2 >= target.w) {
    const c = document.createElement("canvas");
    c.width = Math.round(w / 2); c.height = Math.round(h / 2);
    const x = c.getContext("2d")!; x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
    x.drawImage(src, 0, 0, c.width, c.height);
    src = c; w = c.width; h = c.height;
  }
  const out = document.createElement("canvas");
  out.width = target.w; out.height = target.h;
  const ctx = out.getContext("2d", { colorSpace: "srgb" } as CanvasRenderingContext2DSettings)!;
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, target.w, target.h);
  const blob = await new Promise<Blob | null>((r) => out.toBlob(r, "image/jpeg", 0.95));
  if (!blob) return file;
  return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
}

function PublishBox({ photos, caption, onPublished }: { photos: string[]; caption: string; onPublished: () => void }) {
  const [files, setFiles] = useState<File[] | null>(null);
  const [missing, setMissing] = useState(0);
  const [step, setStep] = useState<"pret" | "partage" | "erreur">("pret");
  const [error, setError] = useState("");

  // Les fichiers sont préparés à l'avance : l'iPhone n'ouvre le menu Partager que juste après un toucher.
  useEffect(() => {
    let alive = true;
    setFiles(null);
    Promise.all(photos.map(async (p, i) => {
      const f = await photoFile(p, `photo-${String(i + 1).padStart(2, "0")}`);
      return f ? await forInstagram(f).catch(() => f) : null;
    })).then((list) => {
      if (!alive) return;
      setMissing(list.filter((f) => !f).length);
      setFiles(list.filter((f): f is File => !!f));
    });
    return () => { alive = false; };
  }, [photos.join("|")]);

  const canShare = !!files?.length && typeof navigator.share === "function" && (!navigator.canShare || navigator.canShare({ files }));

  async function publish() {
    if (!files?.length) return;
    if (caption) navigator.clipboard?.writeText(caption).catch(() => undefined);
    try {
      await navigator.share({ files });
      setStep("partage");
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return;
      setError((e as Error)?.message ?? String(e));
      setStep("erreur");
    }
  }

  return (
    <div className="publish-box">
      <b>Publier sur Instagram</b>
      {files === null ? <p className="hint">Préparation des photos…</p> : missing > 0 && files.length === 0 ? (
        <p className="hint">Les photos de ce post sont sur un autre appareil : publiez depuis celui où vous les avez ajoutées.</p>
      ) : !canShare ? (
        <p className="hint">Ce navigateur ne permet pas de partager des photos. Publiez depuis l'iPhone, avec l'appli ouverte depuis l'écran d'accueil.</p>
      ) : step === "partage" ? (
        <>
          <p className="hint">Dans Instagram, collez la légende (elle est copiée) puis publiez. C'est fait ?</p>
          <div className="actions">
            <button className="btn primary" onClick={onPublished}>Oui, marquer comme publié</button>
            <button className="btn ghost" onClick={() => setStep("pret")}>Pas encore</button>
          </div>
        </>
      ) : (
        <>
          <p className="hint">
            {files.length} photo{files.length > 1 ? "s" : ""} en qualité d'origine{missing > 0 ? ` (${missing} absente${missing > 1 ? "s" : ""} de cet appareil)` : ""}.
            {caption ? " La légende sera copiée : collez-la dans Instagram." : ""} Choisissez Instagram dans le menu qui s'ouvre.
          </p>
          <button className="btn primary wide" onClick={publish}><Icon name="share" size={18} /> Publier sur Instagram</button>
          {step === "erreur" && <p className="error">Le partage n'a pas abouti : {error}</p>}
        </>
      )}
    </div>
  );
}
