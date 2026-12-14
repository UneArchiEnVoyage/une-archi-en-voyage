import { useEffect, useRef, useState } from "react";

/**
 * Glisser-déposer au doigt (iPhone, iPad) comme à la souris : appui long (~0,4 s) sur un élément,
 * puis glisser jusqu'à une cible portant l'attribut data-drop="…", et relâcher.
 */
export function useLongPressDrag(onDrop: (id: string, target: string) => void, enabled = true, onHold?: (id: string) => void) {
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; over: string | null } | null>(null);
  const press = useRef<{ x: number; y: number; timer: number } | null>(null);
  const dropped = useRef(false);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const dropRef = useRef(onDrop);
  dropRef.current = onDrop;
  const holdRef = useRef(onHold);
  holdRef.current = onHold;

  const targetAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]")?.dataset.drop ?? null;

  useEffect(() => {
    if (!drag) return;
    let px = drag.x, py = drag.y, raf = 0;
    const move = (e: PointerEvent) => {
      px = e.clientX; py = e.clientY;
      const t = targetAt(e.clientX, e.clientY);
      setDrag((d) => (d ? { ...d, x: e.clientX, y: e.clientY, over: t } : d));
    };
    // Défilement automatique près des bords (page, et rangées qui défilent de côté), vitesse progressive
    const EDGE = 56;
    const speed = (dist: number) => Math.round(((EDGE - Math.max(0, dist)) / EDGE) ** 2 * 12) + 2;
    const tick = () => {
      let moved = false;
      // Rangée qui défile de côté à la hauteur du doigt (même si le doigt est tout au bord de l'écran)
      const row = Array.from(document.querySelectorAll<HTMLElement>("[data-hscroll]")).find((h) => { const r = h.getBoundingClientRect(); return py >= r.top && py <= r.bottom && h.scrollWidth > h.clientWidth; });
      if (row) {
        const r = row.getBoundingClientRect();
        if (px < r.left + EDGE && row.scrollLeft > 0) { row.scrollLeft -= speed(px - r.left); moved = true; }
        else if (px > r.right - EDGE && row.scrollLeft < row.scrollWidth - row.clientWidth) { row.scrollLeft += speed(r.right - px); moved = true; }
      }
      // En haut : la zone juste sous les en-têtes collants ; en bas : au-dessus de la barre d'onglets
      const top = Math.max(0, ...Array.from(document.querySelectorAll<HTMLElement>("[data-sticky]")).map((h) => h.getBoundingClientRect().bottom));
      const bottom = (document.querySelector<HTMLElement>(".tabbar, nav.bottom-bar")?.getBoundingClientRect().top ?? window.innerHeight);
      if (!row || !moved) {
        if (py > top && py < top + EDGE) { window.scrollBy(0, -speed(py - top)); moved = true; }
        else if (py > bottom - EDGE && py < bottom + 30) { window.scrollBy(0, speed(bottom - py)); moved = true; }
      }
      if (moved) { const t = targetAt(px, py); setDrag((d) => (d && d.over !== t ? { ...d, over: t } : d)); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const up = () => {
      const d = dragRef.current;
      setDrag(null);
      dropped.current = true;
      setTimeout(() => { dropped.current = false; }, 400);
      // Appui long sans déplacement du doigt : c'est une « sélection au doigt », pas un glisser
      const bouge = d ? Math.hypot(px - d.x, py - d.y) > 8 : true;
      // (la photo elle-même est une zone de dépôt : la survoler sans bouger ne compte pas comme un dépôt)
      if (d && !bouge && (!d.over || d.over === `photo:${d.id}`)) { holdRef.current?.(d.id); return; }
      if (d?.over) dropRef.current(d.id, d.over);
    };
    const block = (e: TouchEvent) => e.preventDefault();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    document.addEventListener("touchmove", block, { passive: false });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.removeEventListener("touchmove", block);
      cancelAnimationFrame(raf);
    };
  }, [!!drag]);

  const cancel = () => { if (press.current) { clearTimeout(press.current.timer); press.current = null; } };
  const handlers = (id: string) => (!enabled ? {} : {
    onPointerDown: (e: React.PointerEvent) => {
      const x = e.clientX, y = e.clientY;
      press.current = { x, y, timer: window.setTimeout(() => {
        press.current = null;
        try { navigator.vibrate?.(15); } catch { /* rien */ }
        setDrag({ id, x, y, over: null });
      }, 400) };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const p = press.current;
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });

  /** À appeler au début d'un onClick : vrai si ce clic suit un glisser (à ignorer). */
  const wasDrag = () => dropped.current || !!dragRef.current;
  return { drag, handlers, wasDrag };
}
