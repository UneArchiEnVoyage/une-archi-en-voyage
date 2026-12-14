import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePhotoFull } from "./localPhotos";

export type ViewerItem = { id: string; ref: string; caption?: string };

/**
 * Plein écran façon Photos Apple : glisser à gauche / à droite pour passer d'une photo à l'autre (dans l'ordre
 * de la galerie), pincer ou toucher deux fois pour zoomer, glisser vers le bas pour fermer.
 * Sur ordinateur : flèches du clavier, molette + Ctrl (ou pincement du pavé) pour zoomer, Échap pour fermer.
 */
export function PhotoViewer({ items, start, onClose, actions }: {
  items: ViewerItem[]; start: number;
  onClose: (index: number) => void;
  actions?: (item: ViewerItem, index: number) => React.ReactNode;
}) {
  const [i, setI] = useState(() => Math.min(Math.max(0, start), items.length - 1));
  const [dx, setDx] = useState(0);
  const [dy, setDy] = useState(0);
  const [anim, setAnim] = useState(false);
  const [z, setZ] = useState({ s: 1, x: 0, y: 0 });
  const [chrome, setChrome] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const g = useRef<{ mode: "swipe" | "pan" | "pinch" | null; x0: number; y0: number; z0: typeof z; d0: number; mx: number; my: number; t0: number; moved: boolean }>({ mode: null, x0: 0, y0: 0, z0: z, d0: 0, mx: 0, my: 0, t0: 0, moved: false });
  const lastTap = useRef(0);
  const iRef = useRef(i); iRef.current = i;
  const close = () => onClose(iRef.current);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "ArrowRight") go(1);
      if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", key);
    return () => { document.body.style.overflow = prev; window.removeEventListener("keydown", key); };
  }, []);
  useEffect(() => { if (i >= items.length) setI(Math.max(0, items.length - 1)); }, [items.length]);

  const W = () => box.current?.clientWidth ?? window.innerWidth;
  function go(dir: -1 | 1) {
    const n = iRef.current + dir;
    if (n < 0 || n >= items.length) { setAnim(true); setDx(0); return; }
    setAnim(true); setDx(-dir * W());
    window.setTimeout(() => { setAnim(false); setDx(0); setI(n); setZ({ s: 1, x: 0, y: 0 }); }, 220);
  }
  const clampZ = (s: number, x: number, y: number) => {
    s = Math.min(5, Math.max(1, s));
    const el = box.current; if (!el || s === 1) return { s: 1, x: 0, y: 0 };
    const mx = (el.clientWidth * (s - 1)) / 2, my = (el.clientHeight * (s - 1)) / 2;
    return { s, x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) };
  };
  // Zoom autour d'un point (coordonnées écran)
  const zoomAt = (s: number, cx: number, cy: number, base = z) => {
    const r = box.current!.getBoundingClientRect();
    const px = cx - r.left - r.width / 2, py = cy - r.top - r.height / 2;
    const k = s / base.s;
    return clampZ(s, px - (px - base.x) * k, py - (py - base.y) * k);
  };

  const down = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...ptrs.current.values()];
    const st = g.current;
    st.z0 = z; st.moved = false;
    if (pts.length === 2) {
      st.mode = "pinch";
      st.d0 = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      st.mx = (pts[0].x + pts[1].x) / 2; st.my = (pts[0].y + pts[1].y) / 2;
      setDx(0); setDy(0);
    } else {
      st.mode = z.s > 1 ? "pan" : "swipe";
      st.x0 = e.clientX; st.y0 = e.clientY; st.t0 = Date.now();
    }
    setAnim(false);
  };
  const move = (e: React.PointerEvent) => {
    if (!ptrs.current.has(e.pointerId)) return;
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const st = g.current, pts = [...ptrs.current.values()];
    if (st.mode === "pinch" && pts.length >= 2) {
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      setZ(zoomAt(st.z0.s * (d / st.d0), st.mx, st.my, st.z0));
      st.moved = true;
      return;
    }
    const mx = e.clientX - st.x0, my = e.clientY - st.y0;
    if (Math.hypot(mx, my) > 6) st.moved = true;
    if (st.mode === "pan") setZ(clampZ(st.z0.s, st.z0.x + mx, st.z0.y + my));
    if (st.mode === "swipe") {
      if (Math.abs(my) > Math.abs(mx) && my > 0) { setDy(my); setDx(0); }
      else { setDx(mx); setDy(0); }
    }
  };
  const up = (e: React.PointerEvent) => {
    ptrs.current.delete(e.pointerId);
    const st = g.current;
    if (st.mode === "pinch") {
      if (ptrs.current.size === 0) { st.mode = null; if (z.s < 1.05) setZ({ s: 1, x: 0, y: 0 }); }
      else { const p = [...ptrs.current.values()][0]; st.mode = "pan"; st.x0 = p.x; st.y0 = p.y; st.z0 = z; }
      return;
    }
    if (ptrs.current.size) return;
    const mode = st.mode; st.mode = null;
    if (!st.moved) {
      // Toucher : afficher / masquer les boutons ; deux touchers rapides : zoom
      const now = Date.now();
      if (now - lastTap.current < 300) { lastTap.current = 0; setAnim(true); setZ(z.s > 1 ? { s: 1, x: 0, y: 0 } : zoomAt(2.5, e.clientX, e.clientY)); }
      else { lastTap.current = now; window.setTimeout(() => { if (lastTap.current === now) setChrome((c) => !c); }, 300); }
      return;
    }
    if (mode === "swipe") {
      const fast = Date.now() - st.t0 < 250;
      if (dy > 110) { close(); return; }
      if (dx < -W() * 0.2 || (fast && dx < -40)) go(1);
      else if (dx > W() * 0.2 || (fast && dx > 40)) go(-1);
      else { setAnim(true); setDx(0); setDy(0); }
    }
  };
  const wheel = (e: React.WheelEvent) => {
    if (e.ctrlKey) { setZ(zoomAt(z.s * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY)); return; }
    if (z.s > 1) setZ(clampZ(z.s, z.x - e.deltaX, z.y - e.deltaY));
  };

  const cur = items[i];
  if (!cur) return null;
  const fade = Math.max(0.35, 1 - dy / 400);
  return createPortal(
    <div className="pv" style={{ background: `rgba(20, 8, 10, ${fade})` }}>
      <div ref={box} className="pv-stage" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel}>
        {[-1, 0, 1].map((k) => {
          const it = items[i + k];
          if (!it) return null;
          const tx = k * W() + dx;
          const t = k === 0 ? `translate(${tx + z.x}px, ${dy + z.y}px) scale(${z.s * (dy ? Math.max(0.7, 1 - dy / 900) : 1)})` : `translate(${tx}px, 0)`;
          return <Slide key={it.id} refId={it.ref} full={k === 0} style={{ transform: t, transition: anim ? "transform .22s ease-out" : "none" }} />;
        })}
      </div>
      <div className={`pv-top ${chrome ? "" : "hide"}`}>
        <button className="pv-x" onClick={close} aria-label="Fermer">✕</button>
        <span className="pv-count">{i + 1} / {items.length}</span>
        <span className="pv-cap">{cur.caption ?? ""}</span>
      </div>
      {items.length > 1 && <>
        <button className={`pv-nav l ${chrome ? "" : "hide"}`} disabled={i === 0} onClick={() => go(-1)} aria-label="Photo précédente">‹</button>
        <button className={`pv-nav r ${chrome ? "" : "hide"}`} disabled={i === items.length - 1} onClick={() => go(1)} aria-label="Photo suivante">›</button>
      </>}
      {actions && <div className={`pv-bar ${chrome ? "" : "hide"}`}>{actions(cur, i)}</div>}
    </div>,
    document.body,
  );
}

function Slide({ refId, full, style }: { refId: string; full: boolean; style: React.CSSProperties }) {
  const url = usePhotoFull(refId, full);
  return <div className="pv-slide" style={style}>{url ? <img src={url} alt="" draggable={false} /> : <span className="spinner" />}</div>;
}
