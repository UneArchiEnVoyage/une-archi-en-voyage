import { isLocal, usePhoto } from "./localPhotos";

/** Affiche une photo de post (locale ou ancienne photo en ligne). Absente de cet appareil → emplacement neutre. */
export function Photo({ src, label, className }: { src: string | null | undefined; label?: string; className?: string }) {
  const url = usePhoto(src);
  if (url) return <img className={className} src={url} alt="" loading="lazy" draggable={false} />;
  if (!src) return label ? <span className="feed-empty">{label}</span> : null;
  return <span className="photo-elsewhere" title={isLocal(src) ? "Photo pas encore envoyée : ouvrez l'appli sur l'appareil où elle a été ajoutée" : undefined}>{label ?? ""}</span>;
}
