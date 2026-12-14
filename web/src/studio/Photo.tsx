import { useEffect, useRef, useState } from "react";
import { isLocal, usePhoto, usePhotoThumb } from "./localPhotos";

/**
 * Affiche une photo (locale ou en ligne). Absente de cet appareil → emplacement neutre.
 * `thumb` : miniature légère, chargée seulement quand elle approche de l'écran (galeries de centaines de photos).
 */
export function Photo({ src, label, className, thumb }: { src: string | null | undefined; label?: string; className?: string; thumb?: boolean }) {
  if (thumb) return <Thumb src={src} className={className} />;
  return <Full src={src} label={label} className={className} />;
}
function Full({ src, label, className }: { src: string | null | undefined; label?: string; className?: string }) {
  const url = usePhoto(src);
  if (url) return <img className={className} src={url} alt="" loading="lazy" draggable={false} />;
  if (!src) return label ? <span className="feed-empty">{label}</span> : null;
  return <span className="photo-elsewhere" title={isLocal(src) ? "Photo pas encore envoyée : ouvrez l'appli sur l'appareil où elle a été ajoutée" : undefined}>{label ?? ""}</span>;
}
function Thumb({ src, className }: { src: string | null | undefined; className?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = box.current; if (!el || seen) return;
    if (!("IntersectionObserver" in window)) { setSeen(true); return; }
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { setSeen(true); io.disconnect(); } }, { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  const url = usePhotoThumb(src, seen);
  if (url) return <img className={className} src={url} alt="" decoding="async" draggable={false} />;
  return <span ref={box} className="photo-wait" />;
}
