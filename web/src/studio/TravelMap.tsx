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
  paysFait: "#6D2932",
  paysAVenir: "#DDB0AC",
  depFait: "#3F1116",
  depAVenir: "#A8646B",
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

const DEP_CODE: Record<string, string> = { "Côtes-d’Armor": "22", "Finistère": "29", "Ille-et-Vilaine": "35", "Morbihan": "56" };
type St = "fait" | "a_venir";
const statusOf = (list: Destination[]): St | null =>
  list.some((d) => d.status === "termine") ? "fait" : list.length ? "a_venir" : null;

export function TravelMap({ destinations, onBack }: { destinations: Destination[]; onBack: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [picked, setPicked] = useState<{ title: string; list: Destination[] } | null>(null);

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
      const firstSymbol = m.getStyle().layers?.find((l) => l.type === "symbol")?.id;
      m.addSource("pays", { type: "geojson", data: world });
      m.addSource("bzh", { type: "geojson", data: bzh });
      m.addLayer({ id: "pays-fill", type: "fill", source: "pays", paint: { "fill-color": "rgba(0,0,0,0)", "fill-opacity": 0.85 } }, firstSymbol);
      m.addLayer({ id: "pays-line", type: "line", source: "pays", paint: { "line-color": "#FFFBF8", "line-width": 0.6 } }, firstSymbol);
      m.addLayer({ id: "bzh-fill", type: "fill", source: "bzh", paint: { "fill-color": "rgba(0,0,0,0)", "fill-opacity": 0.92 } }, firstSymbol);
      m.addLayer({ id: "bzh-line", type: "line", source: "bzh", paint: { "line-color": "#FFFBF8", "line-width": 1 } }, firstSymbol);
      m.on("click", (e) => {
        const dep = m.queryRenderedFeatures(e.point, { layers: ["bzh-fill"] })[0];
        const depList = dep ? byDepRef.current.get((dep.properties as { code: string }).code) ?? [] : [];
        if (dep && depList.length) return setPicked({ title: (dep.properties as { nom: string }).nom, list: depList });
        const c = m.queryRenderedFeatures(e.point, { layers: ["pays-fill"] })[0];
        const code = c ? (c.properties as { code: string }).code : null;
        const list = code ? byCountryRef.current.get(code) ?? [] : [];
        setPicked(code && list.length ? { title: countries.getName(countries.numericToAlpha2(code) ?? "", "fr") ?? "", list } : null);
      });
      setReady(true);
    });
    return () => m.remove();
  }, []);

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
      ["in", ["get", "code"], ["literal", dFait]], COLORS.depFait,
      ["in", ["get", "code"], ["literal", dAvenir]], COLORS.depAVenir,
      "rgba(0,0,0,0)"]);
  }, [ready, byCountry, byDep]);

  return (
    <div className="travel-map">
      <div ref={box} className="map" />
      <div className="floating-top">
        <div className="travel-head">
          <button className="round-btn" onClick={onBack} aria-label="Retour"><Icon name="back" /></button>
          <div>
            <b>Ma carte de voyages</b>
            <small>{done} pays visité{done > 1 ? "s" : ""} · {next} à venir</small>
          </div>
        </div>
      </div>
      <div className="travel-legend">
        <span><i style={{ background: COLORS.paysFait }} />Fait</span>
        <span><i style={{ background: COLORS.paysAVenir }} />À venir</span>
        <span><i style={{ background: COLORS.depFait }} />Bretagne fait</span>
        <span><i style={{ background: COLORS.depAVenir }} />Bretagne à venir</span>
      </div>
      {picked && (
        <div className="travel-card">
          <button className="icon-btn" onClick={() => setPicked(null)} aria-label="Fermer"><Icon name="close" /></button>
          <b>{picked.title}</b>
          <ul>
            {[...picked.list].sort((a, b) => (b.start_date ?? "").localeCompare(a.start_date ?? "")).map((d) => (
              <li key={d.id}><span>{d.name}</span><small>{d.status === "termine" ? "Fait" : d.status === "en_cours" ? "En cours" : "À venir"}</small></li>
            ))}
          </ul>
        </div>
      )}
      {unknown.length > 0 && <p className="travel-unknown">Pays non reconnu : {[...new Set(unknown)].join(", ")}</p>}
    </div>
  );
}
