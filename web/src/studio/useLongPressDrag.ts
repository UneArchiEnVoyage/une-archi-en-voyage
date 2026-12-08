import { useEffect, useRef, useState } from "react";

/**
 * Glisser-déposer au doigt (iPhone, iPad) comme à la souris : appui long (~0,4 s) sur un élément,
 * puis glisser jusqu'à une cible portant l'attribut data-drop="…", et relâcher.
 */
export function useLongPressDrag(onDrop: (id: string, target: string) => void, enabled = true) {
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; over: string | null } | null>(null);
  const press = useRef<{ x: number; y: number; timer: number } | null>(null);
  const dropped = useRef(false);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const dropRef = useRef(onDrop);
  dropRef.current = onDrop;

  const targetAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]")?.dataset.drop ?? null;

  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const t = targetAt(e.clientX, e.clientY);
      setDrag((d) => (d ? { ...d, x: e.clientX, y: e.clientY, over: t } : d));
    };
    const up = () => {
      const d = dragRef.current;
      setDrag(null);
      dropped.current = true;
      setTimeout(() => { dropped.current = false; }, 400);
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
