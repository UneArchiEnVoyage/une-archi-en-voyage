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
  paysFait: "#6D2932",   // bordeaux
  paysAVenir: "#B98088", // bordeaux nettement plus clair que les pays faits
  lieuFait: "#2E0A0F",   // bordeaux très foncé
  lieuAVenir: "rgba(0,0,0,0)", // les lieux à venir ne sont pas dessinés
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
const ZONES_KEY = "archi-zones-v7"; // v5 : lieu précis seulement (département, île ou région nommée)
type Zone = { region: GeoJSON.Geometry | null; lieu: GeoJSON.Geometry | null };
type ZoneCache = Record<string, Zone | null>;
const readZones = (): ZoneCache => { try { return JSON.parse(localStorage.getItem(ZONES_KEY) ?? "{}"); } catch { return {}; } };
const writeZones = (z: ZoneCache) => { try { localStorage.setItem(ZONES_KEY, JSON.stringify(z)); } catch { /* plein */ } };
const zoneKey = (d: Destination) => `${d.name}|${d.country ?? ""}`;

/**
 * Deux zones par destination :
 *  - lieu   : la destination elle-même si c'est une île ou une région (Lanzarote, Corse), sinon son département (Bordeaux → Gironde)
 *  (les archipels comme les Canaries sont déjà dans la forme de leur pays)
 */
async function fetchZone(d: Destination): Promise<Zone | null> {
  const parts = d.name.split(/\s+[-–&]\s+|\s+et\s+/).map((x) => x.trim()).filter(Boolean);
  const lieux: GeoJSON.Geometry[] = [];
  const seen = new Set<string>();
  const wait = () => new Promise((res) => setTimeout(res, 1100));
  const reverse = async (lat: string, lon: string, zoom: number) => {
    const r = new URL("https://nominatim.openstreetmap.org/reverse");
    r.searchParams.set("lat", lat); r.searchParams.set("lon", lon); r.searchParams.set("zoom", String(zoom));
    r.searchParams.set("format", "jsonv2"); r.searchParams.set("polygon_geojson", "1");
    r.searchParams.set("polygon_threshold", "0.002"); r.searchParams.set("accept-language", "fr");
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
    u.searchParams.set("polygon_geojson", "1"); u.searchParams.set("polygon_threshold", "0.002");
    u.searchParams.set("accept-language", "fr");
    const hit = (await fetch(u).then((x) => (x.ok ? x.json() : [])).catch(() => []))[0];
    await wait();
    if (!hit) continue;
    const big = ["island", "archipelago", "state", "region", "county", "province", "state_district"].includes(hit.addresstype) || (hit.place_rank ?? 30) <= 12;
    if (!(big && add(lieux, hit))) {
      // Département (ou équivalent). S'il est minuscule (Paris, Prague, Copenhague…), on prend la zone au-dessus.
      let zone = await reverse(hit.lat, hit.lon, 8);
      if (!zone?.geojson || zone.geojson.type === "Point" || areaKm2(zone.geojson) < 1500) {
        for (const z of [6, 5]) {
          const up = await reverse(hit.lat, hit.lon, z);
          const a = up?.geojson && up.geojson.type !== "Point" ? areaKm2(up.geojson) : 0;
          if (a >= 1500 && a <= 150000) { zone = up; break; }
        }
      }
      if (!add(lieux, zone) && !add(lieux, hit)) lieux.push(circle([Number(hit.lon), Number(hit.lat)], 15));
    }
  }
  if (!lieux.length) return null;
  const merge = (l: GeoJSON.Geometry[]): GeoJSON.Geometry | null => (l.length === 0 ? null : l.length === 1 ? l[0] : { type: "GeometryCollection", geometries: l });
  return { lieu: merge(lieux), region: null };
}

/** Surface approximative (km²) d'une forme. */
function areaKm2(g: GeoJSON.Geometry): number {
  const ring = (r: number[][]) => {
    let a = 0;
    for (let i = 0; i < r.length - 1; i++) {
      const [x1, y1] = r[i], [x2, y2] = r[i + 1];
      a += (x1 * Math.cos((y1 * Math.PI) / 180)) * y2 - (x2 * Math.cos((y2 * Math.PI) / 180)) * y1;
    }
    return Math.abs(a / 2) * 111.32 * 110.57;
  };
  if (g.type === "Polygon") return ring(g.coordinates[0]);
  if (g.type === "MultiPolygon") return g.coordinates.reduce((s, p) => s + ring(p[0]), 0);
  if (g.type === "GeometryCollection") return g.geometries.reduce((s, x) => s + areaKm2(x), 0);
  return 0;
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

const hdCache = new Map<string, GeoJSON.Feature>();

const DEP_CODE: Record<string, string> = { "Côtes-d’Armor": "22", "Finistère": "29", "Ille-et-Vilaine": "35", "Morbihan": "56" };
type St = "fait" | "a_venir";
const statusOf = (list: Destination[]): St | null =>
  list.some((d) => d.status === "termine") ? "fait" : list.length ? "a_venir" : null;

export function TravelMap({ destinations, onBack, onOpen, onMenu }: { destinations: Destination[]; onBack: () => void; onOpen: (id: string) => void; onMenu?: () => void }) {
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
      // Forme simple de tous les pays : invisible, sert seulement à savoir quel pays on touche.
      m.addLayer({ id: "pays-fill", type: "fill", source: "pays", paint: { "fill-color": "rgba(0,0,0,0)" } }, firstSymbol);
      // Contour blanc très fin de tous les pays (les pays colorés ont leur contour détaillé ci-dessous)
      m.addLayer({ id: "pays-line", type: "line", source: "pays", paint: { "line-color": "#FFFBF8", "line-width": 0.6 } }, firstSymbol);
      // Contours détaillés (1:10 000 000), chargés seulement pour les pays colorés.
      m.addSource("pays-hd", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "pays-hd-fill", type: "fill", source: "pays-hd", paint: {
        "fill-color": ["case", ["==", ["get", "status"], "fait"], COLORS.paysFait, COLORS.paysAVenir], "fill-opacity": 0.9 } }, firstSymbol);
      m.addLayer({ id: "pays-hd-line", type: "line", source: "pays-hd", paint: {
        "line-color": "#FFFBF8", "line-width": 0.6 } }, firstSymbol);
      m.addLayer({ id: "bzh-fill", type: "fill", source: "bzh", paint: { "fill-color": "rgba(0,0,0,0)", "fill-opacity": 0.92 } }, firstSymbol);
      m.addLayer({ id: "bzh-line", type: "line", source: "bzh", filter: ["in", ["get", "code"], ["literal", []]], paint: { "line-color": "#4A1820", "line-width": 0.8 } }, firstSymbol);
      m.addSource("zones", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "zones-fill", type: "fill", source: "zones", paint: {
        "fill-color": ["case", ["==", ["get", "status"], "fait"], COLORS.lieuFait, COLORS.lieuAVenir], "fill-opacity": 0.9 } }, firstSymbol);
      m.addLayer({ id: "zones-line", type: "line", source: "zones", paint: { "line-color": "#4A1820", "line-width": 0.8 } }, firstSymbol);
      m.on("click", (e) => {
        const z = m.queryRenderedFeatures(e.point, { layers: ["zones-fill"] })[0];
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
    let cancelled = false;
    (async () => {
      const feats: GeoJSON.Feature[] = [];
      for (const [code, list] of byCountry) {
        let f = hdCache.get(code);
        if (!f) {
          f = await fetch(`${import.meta.env.BASE_URL}geo/c/${code}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
          if (f) hdCache.set(code, f);
        }
        if (f) feats.push({ ...f, properties: { code, status: statusOf(list) } });
      }
      if (cancelled) return;
      (m.getSource("pays-hd") as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: feats });
      m.setFilter("pays-line", ["!", ["in", ["get", "code"], ["literal", [...byCountry.keys()]]]]);
    })();
    const dFait = [...byDep].filter(([, l]) => statusOf(l) === "fait").map(([c]) => c);
    m.setFilter("bzh-line", ["in", ["get", "code"], ["literal", dFait]]);
    m.setPaintProperty("bzh-fill", "fill-color", ["case",
      ["in", ["get", "code"], ["literal", dFait]], COLORS.lieuFait,
      "rgba(0,0,0,0)"]);
    return () => { cancelled = true; };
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
    for (const [k, list] of groups) {
      const z = zones[k]!;
      const props = { status: statusOf(list), ids: list.map((x) => x.id).join(",") };
      if (z.lieu && props.status === "fait") features.push({ type: "Feature", geometry: z.lieu, properties: props });
    }
    (m.getSource("zones") as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features });
  }, [ready, zones, destinations, byDep]);

  return (
    <div className="travel-map">
      <div ref={box} className="map" />
      <div className="floating-top">
        <div className="travel-head">
          {onMenu ? <button className="round-btn map-menu" onClick={onMenu} aria-label="Ouvrir le menu"><span /><span /></button>
            : <button className="round-btn" onClick={onBack} aria-label="Retour"><Icon name="back" /></button>}
          <div>
            <b>Ma carte de voyages</b>
            <small>{done} pays visité{done > 1 ? "s" : ""} · {next} à venir{locating ? ` · repérage des lieux ${locating.done}/${locating.total}` : ""}</small>
          </div>
        </div>
      </div>
      <div className="travel-legend">
        <span><i style={{ background: COLORS.paysFait }} />Pays fait</span>
        <span><i style={{ background: COLORS.lieuFait }} />Lieu fait</span>
        <span><i style={{ background: COLORS.paysAVenir }} />Pays à venir</span>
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
