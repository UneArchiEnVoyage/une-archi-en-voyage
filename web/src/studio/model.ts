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
}

export interface Bloc {
  id: string;
  destination_id: string | null;
  name: string;
  position: number;
  created_at: string;
}

export interface Post {
  id: string;
  destination_id: string | null;
  bloc_id: string | null;
  canva_url: string | null;
  title: string | null;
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
  { id: "voyage", label: "Voyage" },
  { id: "escapade", label: "Escapade" },
  { id: "bretagne", label: "Bretagne secrète" },
] as const;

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
