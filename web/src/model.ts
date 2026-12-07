export type Status = "a_decouvrir" | "a_visiter" | "visite";

export interface Place {
  id: string;
  name: string;
  category: string;
  status: Status;
  lat: number | null;
  lng: number | null;
  address: string | null;
  city: string | null;
  region: string | null;
  department: string | null;
  country: string | null;
  country_code: string | null;
  continent: string | null;
  destination: string | null;
  photo_url: string | null;
  photo_credit: string | null;
  notes: string | null;
  source_url: string | null;
  source_platform: string | null;
  osm_id: string | null;
  website: string | null;
  created_at: string;
  updated_at: string;
}

export interface Suggestion extends Omit<Place, "status" | "destination" | "notes" | "source_url" | "source_platform" | "updated_at"> {
  share_id: string | null;
  evidence: string | null;
  precision: "exact" | "ville" | "inconnu" | null;
  duplicate_of: string | null;
  status: "a_valider" | "accepte" | "refuse";
}

export interface Share {
  id: string;
  url: string;
  platform: string | null;
  status: "en_attente" | "en_cours" | "termine" | "erreur";
  caption: string | null;
  error: string | null;
  created_at: string;
}

export const STATUSES: { id: Status; label: string }[] = [
  { id: "a_decouvrir", label: "À découvrir" },
  { id: "a_visiter", label: "À visiter" },
  { id: "visite", label: "Déjà visité" },
];

export interface Category {
  id: string;
  label: string;
  color: string;
  /** Tracé SVG (24×24, trait) */
  icon: string;
}

export const CATEGORIES: Category[] = [
  { id: "architecture", label: "Architecture", color: "#3B302A", icon: "M4 20V10l8-6 8 6v10M9 20v-6h6v6" },
  { id: "hotel", label: "Hôtels", color: "#8B7465", icon: "M3 18V8M3 14h18v4M21 14v-3a3 3 0 0 0-3-3h-7v6M7 11.5a1.5 1.5 0 1 0 0-.01" },
  { id: "cafe", label: "Cafés", color: "#A27B5C", icon: "M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M11 3v3" },
  { id: "restaurant", label: "Restaurants", color: "#B5863F", icon: "M7 3v8a2 2 0 0 0 2 2v8M11 3v8M7 7h4M17 21V3c-2 1.5-3 4-3 7h3" },
  { id: "bar", label: "Bars", color: "#8C5E54", icon: "M5 4h14l-7 8zM12 12v8M8 20h8" },
  { id: "musee", label: "Musées", color: "#6E6A5E", icon: "M3 9l9-5 9 5M5 9v9M9.5 9v9M14.5 9v9M19 9v9M3 20h18" },
  { id: "nature", label: "Nature", color: "#5E6B4A", icon: "M12 3l6 9h-3l4 6H5l4-6H6zM12 18v3" },
  { id: "plage", label: "Plages", color: "#7D9590", icon: "M3 18c2 0 2-1.5 4.5-1.5S10 18 12 18s2.5-1.5 4.5-1.5S19 18 21 18M12 14V5M12 5c-4 0-7 2-7 5h14c0-3-3-5-7-5" },
  { id: "point_de_vue", label: "Points de vue", color: "#B09A6A", icon: "M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5" },
  { id: "boutique", label: "Boutiques", color: "#7B6A5D", icon: "M5 8h14l-1 12H6zM9 8a3 3 0 0 1 6 0" },
  { id: "activite", label: "Activités", color: "#86786A", icon: "M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5 6.7 19.4l1.2-6L3.4 9.3l6-.7z" },
  { id: "autre", label: "Autres", color: "#A39586", icon: "M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5" },
];

export const categoryOf = (id: string | null | undefined): Category =>
  CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[CATEGORIES.length - 1];

export const googleMapsUrl = (p: { name: string; lat: number | null; lng: number | null; address?: string | null; city?: string | null }) => {
  const q = [p.name, p.address ?? p.city].filter(Boolean).join(", ");
  const base = "https://www.google.com/maps/search/?api=1&query=";
  return base + encodeURIComponent(q || `${p.lat},${p.lng}`);
};

export const platformLabel = (p: string | null) =>
  ({ tiktok: "TikTok", instagram: "Instagram", google_maps: "Google Maps", youtube: "YouTube", manuel: "Ajout manuel" } as Record<string, string>)[p ?? ""] ?? "Lien";

export const PLACE_COLUMNS =
  "id,name,category,status,lat,lng,address,city,region,department,country,country_code,continent,destination,photo_url,photo_credit,notes,source_url,source_platform,osm_id,website,created_at,updated_at";

/** Carte Google intégrée (même principe que « Partager › Intégrer une carte » de Google Maps : sans clé). */
export const googleEmbedUrl = (p: { name: string; lat: number | null; lng: number | null; address?: string | null; city?: string | null }) => {
  const q = [p.name, p.address ?? p.city].filter(Boolean).join(", ") || `${p.lat},${p.lng}`;
  const center = p.lat != null && p.lng != null ? `&ll=${p.lat},${p.lng}` : "";
  return `https://www.google.com/maps?q=${encodeURIComponent(q)}${center}&z=16&hl=fr&output=embed`;
};
