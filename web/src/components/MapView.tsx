import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { categoryOf, type Place } from "../model";

export const STYLE = "https://tiles.openfreemap.org/styles/positron";

/** Palette « papier » : fonds beiges chauds au lieu du gris d'origine. */
const PAPER = {
  land: "#F3E9E3",
  landAlt: "#ECDFD7",
  green: "#E6DDD3",
  water: "#E2D3CB",
  road: "#FFFBF8",
  roadCasing: "#E4D5CB",
  border: "#C7B7A3",
  text: "#8A5F52",
  halo: "#F3E9E3",
};

export function warmStyle(m: maplibregl.Map) {
  for (const layer of m.getStyle().layers ?? []) {
    const id = layer.id.toLowerCase();
    try {
      if (layer.type === "background") m.setPaintProperty(layer.id, "background-color", PAPER.land);
      else if (layer.type === "fill") {
        const color = id.includes("water") ? PAPER.water
          : /park|wood|grass|landcover|forest|green/.test(id) ? PAPER.green
          : id.includes("building") ? PAPER.landAlt
          : PAPER.land;
        m.setPaintProperty(layer.id, "fill-color", color);
      } else if (layer.type === "line") {
        const color = id.includes("water") || id.includes("river") ? PAPER.water
          : id.includes("boundary") || id.includes("admin") ? PAPER.border
          : id.includes("casing") ? PAPER.roadCasing
          : PAPER.road;
        m.setPaintProperty(layer.id, "line-color", color);
      } else if (layer.type === "symbol" && layer.layout && "text-field" in layer.layout) {
        m.setPaintProperty(layer.id, "text-color", PAPER.text);
        m.setPaintProperty(layer.id, "text-halo-color", PAPER.halo);
      }
    } catch {
      /* couche sans cette propriété : on l'ignore */
    }
  }
}

function markerEl(p: Place, onClick: () => void) {
  const c = categoryOf(p.category);
  const el = document.createElement("button");
  el.className = `pin pin-${p.status}`;
  el.setAttribute("aria-label", p.name);
  el.style.setProperty("--pin", "#6D2932");
  el.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${c.icon}"/></svg>`;
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return el;
}

export function MapView({ places, onSelect, focus }: {
  places: Place[];
  onSelect: (p: Place) => void;
  focus: Place | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);
  const fitted = useRef(false);

  useEffect(() => {
    if (!box.current) return;
    map.current = new maplibregl.Map({
      container: box.current,
      style: STYLE,
      center: [2.5, 46.5],
      zoom: 2.2,
      attributionControl: { compact: true },
    });
    map.current.on("style.load", () => map.current && warmStyle(map.current));
    map.current.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.current.addControl(
      new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: false }, showUserLocation: true }),
      "top-right",
    );
    return () => map.current?.remove();
  }, []);

  // Points
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    markers.current.forEach((mk) => mk.remove());
    const located = places.filter((p) => p.lat != null && p.lng != null);
    markers.current = located.map((p) =>
      new maplibregl.Marker({ element: markerEl(p, () => onSelect(p)) }).setLngLat([p.lng!, p.lat!]).addTo(m),
    );
    if (!fitted.current && located.length) {
      const b = new maplibregl.LngLatBounds();
      located.forEach((p) => b.extend([p.lng!, p.lat!]));
      m.fitBounds(b, { padding: 70, maxZoom: 12, duration: 0 });
      fitted.current = true;
    }
  }, [places, onSelect]);

  useEffect(() => {
    if (focus?.lat != null && focus.lng != null) {
      map.current?.flyTo({ center: [focus.lng, focus.lat], zoom: Math.max(map.current.getZoom(), 13), speed: 1.4 });
    }
  }, [focus]);

  return <div ref={box} className="map" />;
}
