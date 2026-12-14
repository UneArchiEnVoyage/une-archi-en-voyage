export type PostStatus = "idee" | "a_preparer" | "en_creation" | "pret" | "programme" | "publie";
export type PostFormat = "photo" | "carrousel" | "reel" | "story";

export interface Destination {
  id: string;
  name: string;
  country: string | null;
  kind: "voyage" | "escapade" | "bretagne";
  status: "a_venir" | "en_cours" | "termine";
  cover_url: string | null;
  maps_list_url: string | null;
  notes: string | null;
  created_at: string;
  department: Department | null;
  start_date: string | null;
  end_date: string | null;
  hemisphere: "nord" | "sud" | null;
  day_titles?: Record<string, string> | null;
  travelers?: number | null;
  rates?: Record<string, number> | null;
}

export interface Bloc {
  id: string;
  destination_id: string | null;
  name: string;
  position: number;
  created_at: string;
  notes?: string | null;
}

export interface Post {
  id: string;
  destination_id: string | null;
  bloc_id: string | null;
  canva_url: string | null;
  title: string | null;
  /** Numérotation automatique « Bloc N – Post M », calculée par la base (lecture seule). */
  slot_label?: string | null;
  caption: string | null;
  rubrique: string | null;
  format: PostFormat;
  status: PostStatus;
  scheduled_at: string | null;
  position: number;
  photos: string[];
  created_at: string;
}

export interface Idea {
  id: string;
  destination_id: string | null;
  text: string;
  detail: string | null;
  rubrique: string | null;
  format: string | null;
  source_url: string | null;
  photo?: string | null;
  created_at: string;
}

export interface Collab {
  id: string;
  destination_id: string | null;
  partner: string;
  kind: "hotel" | "restaurant" | "activite" | "autre";
  date: string | null;
  deliverable: string | null;
  status: "en_discussion" | "confirme" | "livre";
  notes: string | null;
}

export const POST_STATUSES: { id: PostStatus; label: string }[] = [
  { id: "idee", label: "Idée" },
  { id: "a_preparer", label: "À créer" },
  { id: "en_creation", label: "En cours" },
  { id: "pret", label: "Prêt" },
  { id: "programme", label: "Programmé" },
  { id: "publie", label: "Publié" },
];

export const FORMATS: { id: PostFormat; label: string }[] = [
  { id: "photo", label: "Photo" },
  { id: "carrousel", label: "Carrousel" },
  { id: "reel", label: "Reel" },
  { id: "story", label: "Story" },
];

export const RUBRIQUES = ["Observation archi", "Carnet de voyage", "Illustration", "Bonnes adresses", "Un autre regard"];

export const DEST_KINDS = [
  { id: "voyage", label: "Voyages" },
  { id: "escapade", label: "Escapades & découvertes" },
  { id: "bretagne", label: "Bretagne secrète" },
] as const;

export const DEPARTMENTS = ["Ille-et-Vilaine", "Côtes-d’Armor", "Finistère", "Morbihan"] as const;
export type Department = (typeof DEPARTMENTS)[number];

export const DEST_STATUSES = [
  { id: "a_venir", label: "À venir" },
  { id: "en_cours", label: "En cours" },
  { id: "termine", label: "Terminé" },
] as const;

export const SEASONS = ["Printemps", "Été", "Automne", "Hiver"] as const;
export type Season = (typeof SEASONS)[number];

// Pays et territoires de l'hémisphère sud (les autres sont considérés au nord).
const SOUTH = [
  "afrique du sud", "argentine", "australie", "bolivie", "botswana", "brésil", "bresil", "chili", "fidji", "lesotho",
  "madagascar", "malawi", "maurice", "mozambique", "namibie", "nouvelle-zélande", "nouvelle-zelande", "paraguay", "pérou", "perou",
  "polynésie", "polynesie", "réunion", "reunion", "mayotte", "nouvelle-calédonie", "nouvelle-caledonie", "samoa", "tonga",
  "uruguay", "zambie", "zimbabwe", "eswatini", "angola", "tanzanie", "seychelles", "vanuatu", "indonésie", "indonesie",
];

export function hemisphereOf(d: Pick<Destination, "hemisphere" | "country" | "name">): "nord" | "sud" {
  if (d.hemisphere) return d.hemisphere;
  const hay = `${d.country ?? ""} ${d.name}`.toLowerCase();
  return SOUTH.some((c) => hay.includes(c)) ? "sud" : "nord";
}

/** Saison au milieu du voyage, inversée dans l'hémisphère sud. */
export function seasonOf(d: Pick<Destination, "hemisphere" | "country" | "name" | "start_date" | "end_date">): Season | null {
  if (!d.start_date) return null;
  const a = new Date(d.start_date + "T12:00:00").getTime();
  const b = d.end_date ? new Date(d.end_date + "T12:00:00").getTime() : a;
  const m = new Date((a + b) / 2).getMonth(); // 0 = janvier
  const north: Season = m <= 1 || m === 11 ? "Hiver" : m <= 4 ? "Printemps" : m <= 7 ? "Été" : "Automne";
  if (hemisphereOf(d) === "nord") return north;
  return ({ Hiver: "Été", Printemps: "Automne", "Été": "Hiver", Automne: "Printemps" } as const)[north];
}

/** Durée en jours, jours de départ et de retour compris. */
export function durationOf(d: Pick<Destination, "start_date" | "end_date">): number | null {
  if (!d.start_date || !d.end_date) return null;
  return Math.round((new Date(d.end_date).getTime() - new Date(d.start_date).getTime()) / 86400000) + 1;
}

const MONTHS_SHORT = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
export function tripDates(d: Pick<Destination, "start_date" | "end_date">): string | null {
  if (!d.start_date) return null;
  const f = (iso: string, withYear: boolean) => { const x = new Date(iso + "T12:00:00"); return `${x.getDate()} ${MONTHS_SHORT[x.getMonth()]}${withYear ? ` ${x.getFullYear()}` : ""}`; };
  if (!d.end_date || d.end_date === d.start_date) return f(d.start_date, true);
  const sameYear = d.start_date.slice(0, 4) === d.end_date.slice(0, 4);
  return `${f(d.start_date, !sameYear)} → ${f(d.end_date, true)}`;
}

export const statusLabel = (s: PostStatus) => POST_STATUSES.find((x) => x.id === s)?.label ?? s;

const DAYS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

export function shortDate(iso: string | null, withTime = false): string {
  if (!iso) return "";
  const d = new Date(iso);
  const base = `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return withTime ? `${base} · ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : base;
}

/** Pour <input type="datetime-local"> */
export function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Nom affiché d'une publication : numérotation automatique, puis titre personnalisé s'il y en a un. */
export function postName(p: Partial<Post>, fallback = "Post"): string {
  return [p.slot_label, p.title].filter(Boolean).join(" · ") || fallback;
}
