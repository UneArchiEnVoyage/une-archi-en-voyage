import { supabase } from "../supabase";

/**
 * Remplace une photo par une autre PARTOUT où elle est utilisée (« À trier », pré-tri, couvertures et carrousels
 * des posts, mood board, programme, couvertures des destinations), sans toucher au classement ni aux associations.
 */
export async function replaceRefEverywhere(oldRef: string, newRef: string): Promise<void> {
  if (!oldRef || oldRef === newRef) return;
  const swap = (arr: unknown) => (Array.isArray(arr) ? arr.map((r) => (r === oldRef ? newRef : r)) : arr);
  await supabase.from("vrac_photos").update({ ref: newRef }).eq("ref", oldRef);
  await supabase.from("mood_photos").update({ ref: newRef }).eq("ref", oldRef);
  await supabase.from("itinerary_stops").update({ photo: newRef }).eq("photo", oldRef);
  await supabase.from("destinations").update({ cover_url: newRef }).eq("cover_url", oldRef);
  for (const [table, col] of [["posts", "photos"], ["mood_photos", "photos"], ["itinerary_stops", "photos"]] as const) {
    const { data } = await supabase.from(table).select(`id,${col}`).filter(col, "cs", JSON.stringify([oldRef]));
    for (const row of (data ?? []) as unknown as Record<string, unknown>[]) {
      await supabase.from(table).update({ [col]: swap(row[col]) }).eq("id", row.id as string);
    }
  }
  window.dispatchEvent(new Event("studio-resync"));
}

export type EditRow = { id: string; original_ref: string; current_ref: string; settings: Record<string, unknown> };

/** Retouche déjà faite sur cette photo (pour rouvrir l'original avec les réglages mémorisés). */
export async function editOf(ref: string): Promise<EditRow | null> {
  const { data } = await supabase.from("photo_edits").select("id,original_ref,current_ref,settings").eq("current_ref", ref).maybeSingle();
  return (data as EditRow) ?? null;
}
