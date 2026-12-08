import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { feature } from "topojson-client";
import countries from "i18n-iso-countries";
import fr from "i18n-iso-countries/langs/fr.json";
import { STYLE, warmStyle } from "../components/MapView";
import { Icon } from "../components/Icon";
import type { Destination } from "./model";

countries.registerLocale(fr);

/** Couleurs de la carte de voyages */
const COLORS = {
  paysFait: "#8A4148",
  paysAVenir: "#E6C3BF",
  regionFait: "#5E1F28",
  regionAVenir: "#CC9894",
  lieuFait: "#2E0A0F",
  lieuAVenir: "#A05A61",
};

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[’']/g, " ").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();

// Noms courants que la liste officielle écrit autrement
const ALIASES: Record<string, string> = {
  "etats unis": "US", usa: "US", amerique: "US", tchequie: "CZ", "republique tcheque": "CZ", angleterre: "GB", ecosse: "GB",
  "pays de galles": "GB", "irlande du nord": "GB", hollande: "NL", russie: "RU", "coree du sud": "KR", "vatican": "VA",
  "emirats arabes unis": "AE", dubai: "AE", birmanie: "MM", "cap vert": "CV", macedoine: "MK", bosnie: "BA",
};

let lookup: Map<string, string> | null = null;
/** Code numérique ISO (celui des frontières) d'un nom de pays écrit en français. */
export function countryCode(name: string | null): string | null {
  if (!name) return null;
  if (!lookup) {
    lookup = new Map();
    const all = countries.getNames("fr", { select: "all" }) as Record<string, string[]>;
    for (const [a2, names] of Object.entries(all)) for (const n of names) lookup.set(norm(n), a2);
  }
  const k = norm(name);
  const a2 = ALIASES[k] ?? lookup.get(k) ?? [...lookup.entries()].find(([n]) => n.startsWith(k + " ") || k.startsWith(n + " "))?.[1];
  const num = a2 ? countries.alpha2ToNumeric(a2) : undefined;
  return num ? String(num).padStart(3, "0") : null;
}

/* ───── Zone exacte de chaque destination (contour de la ville, île ou région), via OpenStreetMap ───── */
const ZONES_KEY = "archi-zones-v4"; // v4 : { region, lieu }
type Zone = { region: GeoJSON.Geometry | null; lieu: GeoJSON.Geometry | null };
type ZoneCache = Record<string, Zone | null>;
const readZones = (): ZoneCache => { try { return JSON.parse(localStorage.getItem(ZONES_KEY) ?? "{}"); } catch { return {}; } };
const writeZones = (z: ZoneCache) => { try { localStorage.setItem(ZONES_KEY, JSON.stringify(z)); } catch { /* plein */ } };
const zoneKey = (d: Destination) => `${d.name}|${d.country ?? ""}`;

/**
 * Deux zones par destination :
 *  - lieu   : la destination elle-même si c'est une île ou une région (Lanzarote, Corse), sinon son département (Bordeaux → Gironde)
 *  - region : la grande région qui la contient (Lanzarote → Canaries, Bordeaux → Nouvelle-Aquitaine)
 */
async function fetchZone(d: Destination): Promise<Zone | null> {
  const parts = d.name.split(/\s+[-–&]\s+|\s+et\s+/).map((x) => x.trim()).filter(Boolean);
  const lieux: GeoJSON.Geometry[] = [];
  const regions: GeoJSON.Geometry[] = [];
  const seen = new Set<string>();
  const wait = () => new Promise((res) => setTimeout(res, 1100));
  const reverse = async (lat: string, lon: string, zoom: number) => {
    const r = new URL("https://nominatim.openstreetmap.org/reverse");
    r.searchParams.set("lat", lat); r.searchParams.set("lon", lon); r.searchParams.set("zoom", String(zoom));
    r.searchParams.set("format", "jsonv2"); r.searchParams.set("polygon_geojson", "1");
    r.searchParams.set("polygon_threshold", "0.005"); r.searchParams.set("accept-language", "fr");
    const res = await fetch(r).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    await wait();
    return res;
  };
  const add = (list: GeoJSON.Geometry[], res: { osm_id?: number; geojson?: GeoJSON.Geometry } | null) => {
    const g = res?.geojson;
    const id = String(res?.osm_id ?? "");
    if (g && g.type !== "Point" && !seen.has(id)) { seen.add(id); list.push(g); return true; }
    return false;
  };
  for (const part of parts) {
    const u = new URL("https://nominatim.openstreetmap.org/search");
    u.searchParams.set("q", d.country ? `${part}, ${d.country}` : part);
    u.searchParams.set("format", "jsonv2"); u.searchParams.set("limit", "1");
    u.searchParams.set("polygon_geojson", "1"); u.searchParams.set("polygon_threshold", "0.005");
    u.searchParams.set("accept-language", "fr");
    const hit = (await fetch(u).then((x) => (x.ok ? x.json() : [])).catch(() => []))[0];
    await wait();
    if (!hit) continue;
    const big = ["island", "archipelago", "state", "region", "county", "province", "state_district"].includes(hit.addresstype) || (hit.place_rank ?? 30) <= 12;
    if (!(big && add(lieux, hit))) {
      if (!add(lieux, await reverse(hit.lat, hit.lon, 8)) && !add(lieux, hit)) lieux.push(circle([Number(hit.lon), Number(hit.lat)], 15));
    }
    add(regions, await reverse(hit.lat, hit.lon, 5));
  }
  if (!lieux.length && !regions.length) return null;
  const merge = (l: GeoJSON.Geometry[]): GeoJSON.Geometry | null => (l.length === 0 ? null : l.length === 1 ? l[0] : { type: "GeometryCollection", geometries: l });
  return { lieu: merge(lieux), region: merge(regions) };
}

/** Petit disque (rayon en km) pour un lieu sans contour connu. */
function circle([lng, lat]: [number, number], km: number): GeoJSON.Polygon {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 32; i++) {
    const a = (i / 32) * 2 * Math.PI;
    pts.push([lng + (km / (111.32 * Math.cos((lat * Math.PI) / 180))) * Math.cos(a), lat + (km / 110.57) * Math.sin(a)]);
  }
  return { type: "Polygon", coordinates: [pts] };
}

/** Centre approximatif d'une forme (milieu de son cadre). */
function center(g: GeoJSON.Geometry): [number, number] {
  let x0 = 180, y0 = 90, x1 = -180, y1 = -90;
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === "number") {
      const [x, y] = c as number[];
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    } else if (Array.isArray(c)) c.forEach(walk);
  };
  if (g.type === "GeometryCollection") g.geometries.forEach((x) => walk((x as GeoJSON.Polygon).coordinates));
  else walk((g as GeoJSON.Polygon).coordinates);
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}
const DEP_CENTER: Record<string, [number, number]> = { "22": [-2.86, 48.44], "29": [-4.1, 48.25], "35": [-1.65, 48.15], "56": [-2.85, 47.85] };

const DEP_CODE: Record<string, string> = { "Côtes-d’Armor": "22", "Finistère": "29", "Ille-et-Vilaine": "35", "Morbihan": "56" };
type St = "fait" | "a_venir";
const statusOf = (list: Destination[]): St | null =>
  list.some((d) => d.status === "termine") ? "fait" : list.length ? "a_venir" : null;

export function TravelMap({ destinations, onBack, onOpen }: { destinations: Destination[]; onBack: () => void; onOpen: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [picked, setPicked] = useState<{ title: string; list: Destination[] } | null>(null);
  const [zones, setZones] = useState<ZoneCache>(readZones);
  const [locating, setLocating] = useState<{ done: number; total: number } | null>(null);

  // Statut par pays et par département breton
  const { byCountry, byDep, unknown } = useMemo(() => {
    const byCountry = new Map<string, Destination[]>();
    const byDep = new Map<string, Destination[]>();
    const unknown: string[] = [];
    for (const d of destinations) {
      const code = countryCode(d.country) ?? (d.kind === "bretagne" ? "250" : null);
      if (code) byCountry.set(code, [...(byCountry.get(code) ?? []), d]);
      else if (d.country) unknown.push(d.country);
      const dep = d.department ? DEP_CODE[d.department] : null;
      if (dep) byDep.set(dep, [...(byDep.get(dep) ?? []), d]);
    }
    return { byCountry, byDep, unknown };
  }, [destinations]);

  const done = [...byCountry.values()].filter((l) => statusOf(l) === "fait").length;
  const next = [...byCountry.values()].filter((l) => statusOf(l) === "a_venir").length;

  useEffect(() => {
    if (!box.current) return;
    const m = new maplibregl.Map({ container: box.current, style: STYLE, center: [10, 40], zoom: 1.6, attributionControl: { compact: true } });
    map.current = m;
    m.on("load", async () => {
      warmStyle(m);
      // Masque les noms de rues et de lieux pour une carte épurée ; garde les noms de pays.
      for (const l of m.getStyle().layers ?? []) {
        if (l.type === "symbol" && !/country|continent/.test(l.id)) m.setLayoutProperty(l.id, "visibility", "none");
      }
      const base = import.meta.env.BASE_URL;
      const [topo, bzh] = await Promise.all([
        fetch(`${base}geo/countries-50m.json`).then((r) => r.json()),
        fetch(`${base}geo/bretagne.geojson`).then((r) => r.json()),
      ]);
      const world = feature(topo, topo.objects.countries) as unknown as GeoJSON.FeatureCollection;
      world.features.forEach((f) => { (f.properties ??= {}).code = String(f.id).padStart(3, "0"); });
      // La France des frontières inclut l'outre-mer (Guyane, Antilles, Réunion, Mayotte) : on ne garde que la métropole et la Corse.
      const france = world.features.find((f) => f.properties?.code === "250");
      if (france?.geometry.type === "MultiPolygon") {
        france.geometry.coordinates = france.geometry.coordinates.filter((poly) => {
          const [lng, lat] = poly[0][0];
          return lng > -6 && lng < 11 && lat > 41 && lat < 52;
        });
      }
      const firstSymbol = m.getStyle().layers?.find((l) => l.type === "symbol")?.id;
      m.addSource("pays", { type: "geojson", data: world });
      m.addSource("bzh", { type: "geojson", data: bzh });
      m.addLayer({ id: "pays-fill", type: "fill", source: "pays", paint: { "fill-color": "rgba(0,0,0,0)", "fill-opacity": 0.85 } }, firstSymbol);
      m.addLayer({ id: "pays-line", type: "line", source: "pays", paint: { "line-color": "#FFFBF8", "line-width": 0.6 } }, firstSymbol);
      m.addSource("regions", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "regions-fill", type: "fill", source: "regions", paint: {
        "fill-color": ["case", ["==", ["get", "status"], "fait"], COLORS.regionFait, COLORS.regionAVenir], "fill-opacity": 0.85 } }, firstSymbol);
      m.addLayer({ id: "regions-line", type: "line", source: "regions", paint: { "line-color": "#FFFBF8", "line-width": 0.6 } }, firstSymbol);
      m.addLayer({ id: "bzh-fill", type: "fill", source: "bzh", paint: { "fill-color": "rgba(0,0,0,0)", "fill-opacity": 0.92 } }, firstSymbol);
      m.addLayer({ id: "bzh-line", type: "line", source: "bzh", paint: { "line-color": "#FFFBF8", "line-width": 1 } }, firstSymbol);
      m.addSource("zones", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "zones-fill", type: "fill", source: "zones", paint: {
        "fill-color": ["case", ["==", ["get", "status"], "fait"], COLORS.lieuFait, COLORS.lieuAVenir], "fill-opacity": 0.9 } }, firstSymbol);
      m.addSource("points", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "points", type: "circle", source: "points", maxzoom: 6, paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 1, 5, 5, 7],
        "circle-color": ["case", ["==", ["get", "status"], "fait"], COLORS.lieuFait, COLORS.lieuAVenir],
        "circle-stroke-color": "#FFFBF8", "circle-stroke-width": 1.5 } });
      m.addLayer({ id: "zones-line", type: "line", source: "zones", paint: {
        "line-color": ["case", ["==", ["get", "status"], "fait"], COLORS.lieuFait, COLORS.lieuAVenir], "line-width": 1.2 } }, firstSymbol);
      m.on("click", (e) => {
        const z = m.queryRenderedFeatures([[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]], { layers: ["points"] })[0]
          ?? m.queryRenderedFeatures(e.point, { layers: ["zones-fill"] })[0];
        if (z) {
          const ids = String((z.properties as { ids: string }).ids).split(",");
          const list = destRef.current.filter((x) => ids.includes(x.id));
          if (list.length) return setPicked({ title: list[0].name, list });
        }
        const dep = m.queryRenderedFeatures(e.point, { layers: ["bzh-fill"] })[0];
        const depList = dep ? byDepRef.current.get((dep.properties as { code: string }).code) ?? [] : [];
        if (dep && depList.length) return setPicked({ title: (dep.properties as { nom: string }).nom, list: depList });
        const c = m.queryRenderedFeatures(e.point, { layers: ["pays-fill"] })[0];
        const code = c ? (c.properties as { code: string }).code : null;
        const list = code ? byCountryRef.current.get(code) ?? [] : [];
        const title = code ? countries.getName(countries.numericToAlpha2(code) ?? "", "fr") ?? "" : "";
        setPicked(title ? { title, list } : null);
      });
      setReady(true);
    });
    return () => m.remove();
  }, []);

  const destRef = useRef(destinations);
  destRef.current = destinations;
  const byCountryRef = useRef(byCountry);
  const byDepRef = useRef(byDep);
  byCountryRef.current = byCountry;
  byDepRef.current = byDep;

  // Couleurs selon le statut (se mettent à jour dès qu'une destination passe en « Terminé »)
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const fait = [...byCountry].filter(([, l]) => statusOf(l) === "fait").map(([c]) => c);
    const avenir = [...byCountry].filter(([, l]) => statusOf(l) === "a_venir").map(([c]) => c);
    m.setPaintProperty("pays-fill", "fill-color", ["case",
      ["in", ["get", "code"], ["literal", fait]], COLORS.paysFait,
      ["in", ["get", "code"], ["literal", avenir]], COLORS.paysAVenir,
      "rgba(0,0,0,0)"]);
    const dFait = [...byDep].filter(([, l]) => statusOf(l) === "fait").map(([c]) => c);
    const dAvenir = [...byDep].filter(([, l]) => statusOf(l) === "a_venir").map(([c]) => c);
    m.setPaintProperty("bzh-fill", "fill-color", ["case",
      ["in", ["get", "code"], ["literal", dFait]], COLORS.lieuFait,
      ["in", ["get", "code"], ["literal", dAvenir]], COLORS.lieuAVenir,
      "rgba(0,0,0,0)"]);
  }, [ready, byCountry, byDep]);

  // Recherche des contours manquants (1 par seconde, règle d'OpenStreetMap), gardés sur l'appareil.
  useEffect(() => {
    const todo = destinations.filter((d) => d.kind !== "bretagne" && !(zoneKey(d) in zones));
    if (!todo.length) return;
    let stop = false;
    (async () => {
      const cache = { ...zones };
      setLocating({ done: 0, total: todo.length });
      for (let i = 0; i < todo.length && !stop; i++) {
        cache[zoneKey(todo[i])] = await fetchZone(todo[i]).catch(() => null);
        writeZones(cache);
        setZones({ ...cache });
        setLocating({ done: i + 1, total: todo.length });
        await new Promise((r) => setTimeout(r, 1100));
      }
      setLocating(null);
    })();
    return () => { stop = true; };
  }, [destinations.map((d) => zoneKey(d)).join(";")]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const groups = new Map<string, Destination[]>();
    for (const d of destinations) {
      if (d.kind === "bretagne") continue;
      const k = zoneKey(d);
      if (zones[k]) groups.set(k, [...(groups.get(k) ?? []), d]);
    }
    const features: GeoJSON.Feature[] = [];
    const regionFeatures: GeoJSON.Feature[] = [];
    for (const [k, list] of groups) {
      const z = zones[k]!;
      const props = { status: statusOf(list), ids: list.map((x) => x.id).join(",") };
      if (z.lieu) features.push({ type: "Feature", geometry: z.lieu, properties: props });
      if (z.region) regionFeatures.push({ type: "Feature", geometry: z.region, properties: props });
    }
    (m.getSource("zones") as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features });
    (m.getSource("regions") as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: regionFeatures });
    // Repère visible même en vue monde : un point au centre de chaque zone
    const points: GeoJSON.Feature[] = features.map((f) => ({ type: "Feature", geometry: { type: "Point", coordinates: center(f.geometry) }, properties: f.properties }));
    for (const [code, list] of byDep) points.push({ type: "Feature", geometry: { type: "Point", coordinates: DEP_CENTER[code] }, properties: { status: statusOf(list), ids: list.map((x) => x.id).join(",") } });
    (m.getSource("points") as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: points });
  }, [ready, zones, destinations, byDep]);

  return (
    <div className="travel-map">
      <div ref={box} className="map" />
      <div className="floating-top">
        <div className="travel-head">
          <button className="round-btn" onClick={onBack} aria-label="Retour"><Icon name="back" /></button>
          <div>
            <b>Ma carte de voyages</b>
            <small>{done} pays visité{done > 1 ? "s" : ""} · {next} à venir{locating ? ` · repérage des lieux ${locating.done}/${locating.total}` : ""}</small>
          </div>
        </div>
      </div>
      <div className="travel-legend">
        <span className="lg-title">Fait</span>
        <span><i style={{ background: COLORS.paysFait }} />Pays</span>
        <span><i style={{ background: COLORS.regionFait }} />Région</span>
        <span><i style={{ background: COLORS.lieuFait }} />Lieu</span>
        <span className="lg-title">À venir</span>
        <span><i style={{ background: COLORS.paysAVenir }} />Pays</span>
        <span><i style={{ background: COLORS.regionAVenir }} />Région</span>
        <span><i style={{ background: COLORS.lieuAVenir }} />Lieu</span>
      </div>
      {picked && (
        <div className="travel-card">
          <button className="icon-btn" onClick={() => setPicked(null)} aria-label="Fermer"><Icon name="close" /></button>
          <b>{picked.title}</b>
          {picked.list.length === 0 ? <p className="hint">Aucune destination ici.</p> : (
            <ul>
              {[...picked.list].sort((a, b) => (b.start_date ?? "").localeCompare(a.start_date ?? "")).map((d) => (
                <li key={d.id}>
                  <button onClick={() => onOpen(d.id)}>
                    <span>{d.name}</span>
                    <small>{d.status === "termine" ? "Fait" : d.status === "en_cours" ? "En cours" : "À venir"} ›</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {unknown.length > 0 && <p className="travel-unknown">Pays non reconnu : {[...new Set(unknown)].join(", ")}</p>}
    </div>
  );
}
