import { supabase } from "../supabase";
import { layoutBloc } from "./Feed";
import type { Post } from "./model";

/*
 * Accord entre les dates de publication et l'ordre du feed.
 * Dans un bloc, la place n°1 (haut gauche) est publiée en dernier : plus la date est tardive, plus le post est haut.
 * Quand une date change, les posts DATÉS du bloc se répartissent leurs places actuelles par ordre de date ;
 * les posts sans date ne bougent pas.
 */

type Update = { id: string; patch: Partial<Post> };

/** Nouvelles positions pour que les posts datés d'un groupe (bloc ou « à ranger ») suivent leurs dates. */
export function orderByDate(all: Post[], blocId: string | null): Update[] {
  const group = all.filter((p) => p.status !== "publie" && (p.bloc_id ?? null) === blocId);
  if (blocId) {
    const { num } = layoutBloc(group);
    const dated = group.filter((p) => p.scheduled_at && (num.get(p.id) ?? 0) > 0);
    const slots = dated.map((p) => num.get(p.id)!).sort((a, b) => a - b); // 1 = publié en premier
    const byDate = [...dated].sort((a, b) => a.scheduled_at!.localeCompare(b.scheduled_at!));
    const out: Update[] = [];
    // on fige aussi la place des autres posts du bloc pour que rien ne glisse
    for (const p of group) if (!dated.includes(p) && (num.get(p.id) ?? 0) > 0 && p.position !== num.get(p.id)) out.push({ id: p.id, patch: { position: num.get(p.id)! } });
    byDate.forEach((p, i) => { if (p.position !== slots[i]) out.push({ id: p.id, patch: { position: slots[i] } }); });
    return out;
  }
  const dated = group.filter((p) => p.scheduled_at);
  const positions = dated.map((p) => p.position).sort((a, b) => a - b);
  const byDate = [...dated].sort((a, b) => a.scheduled_at!.localeCompare(b.scheduled_at!));
  return byDate.flatMap((p, i) => (p.position !== positions[i] ? [{ id: p.id, patch: { position: positions[i] } }] : []));
}

export async function saveUpdates(updates: Update[]) {
  await Promise.all(updates.map((u) => supabase.from("posts").update(u.patch).eq("id", u.id)));
}

/** Change la date d'un post (en gardant l'heure si demandé) et remet le feed dans l'ordre des dates. */
export async function moveToDate(all: Post[], id: string, newIso: string | null): Promise<Update[]> {
  const p = all.find((x) => x.id === id);
  if (!p) return [];
  const next = all.map((x) => (x.id === id ? { ...x, scheduled_at: newIso } : x));
  const updates: Update[] = [{ id, patch: { scheduled_at: newIso } }, ...orderByDate(next, p.bloc_id ?? null)];
  // fusionne les changements d'un même post
  const merged = new Map<string, Partial<Post>>();
  for (const u of updates) merged.set(u.id, { ...(merged.get(u.id) ?? {}), ...u.patch });
  const out = [...merged].map(([uid, patch]) => ({ id: uid, patch }));
  await saveUpdates(out);
  return out;
}

/** Même jour, autre date : garde l'heure (et les minutes) d'origine. */
export function sameTimeOn(dayIso: string, previous: string | null): string {
  const d = new Date(`${dayIso}T18:00:00`);
  if (previous) { const o = new Date(previous); d.setHours(o.getHours(), o.getMinutes(), 0, 0); }
  return d.toISOString();
}

/** Ordre d'affichage du feed (haut → bas) : un post est incohérent si un post plus haut est prévu plus tôt que lui. */
export function incoherence(ordered: Post[], id: string): { before?: Post; after?: Post } | null {
  const i = ordered.findIndex((p) => p.id === id);
  const me = ordered[i];
  if (!me?.scheduled_at) return null;
  const above = ordered.slice(0, i).filter((p) => p.scheduled_at);
  const below = ordered.slice(i + 1).filter((p) => p.scheduled_at);
  const before = above.find((p) => p.scheduled_at! < me.scheduled_at!); // plus haut mais publié avant
  const after = below.find((p) => p.scheduled_at! > me.scheduled_at!); // plus bas mais publié après
  return before || after ? { before, after } : null;
}

/**
 * Après le déplacement d'un bloc, redistribue les dates des deux blocs concernés :
 * celui qui est plus bas dans le feed reçoit les dates les plus tôt. Les heures sont conservées.
 */
export function swapBlocDates(all: Post[], lowerBlocId: string, upperBlocId: string): Update[] {
  const lower = all.filter((p) => p.bloc_id === lowerBlocId && p.scheduled_at && p.status !== "publie");
  const upper = all.filter((p) => p.bloc_id === upperBlocId && p.scheduled_at && p.status !== "publie");
  const dates = [...lower, ...upper].map((p) => p.scheduled_at!).sort();
  const sortIn = (list: Post[]) => [...list].sort((a, b) => a.scheduled_at!.localeCompare(b.scheduled_at!));
  const out: Update[] = [];
  sortIn(lower).forEach((p, i) => { if (p.scheduled_at !== dates[i]) out.push({ id: p.id, patch: { scheduled_at: dates[i] } }); });
  sortIn(upper).forEach((p, i) => { const d = dates[lower.length + i]; if (p.scheduled_at !== d) out.push({ id: p.id, patch: { scheduled_at: d } }); });
  return out;
}
