import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { categoryOf, type Place } from "../model";

const STYLE = "https://tiles.openfreemap.org/styles/positron";

function markerEl(p: Place, onClick: () => void) {
  const c = categoryOf(p.category);
  const el = document.createElement("button");
  el.className = `pin pin-${p.status}`;
  el.setAttribute("aria-label", p.name);
  el.style.setProperty("--pin", c.color);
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
