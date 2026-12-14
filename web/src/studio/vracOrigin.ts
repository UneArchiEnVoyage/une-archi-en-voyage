import { supabase } from "../supabase";

/**
 * Remet dans « À trier » des photos retirées d'un post, exactement à leur ancienne place (même section,
 * mêmes voisines). Une photo ajoutée directement dans le post (sans passer par « À trier ») y entre à la fin
 * de la section du bloc du post. Jamais de doublon, jamais de suppression.
 */
export async function returnToTrier(postId: string, refs: string[], destId: string | null | undefined, blocId: string | null | undefined) {
  for (const ref of refs) {
    const { data } = await supabase.from("vrac_photos").update({ post_id: null }).eq("ref", ref).eq("post_id", postId).select("id");
    if (data && data.length) continue;
    if (!destId) continue;
    const { data: already } = await supabase.from("vrac_photos").select("id").eq("ref", ref).eq("destination_id", destId).is("post_id", null);
    if (already && already.length) continue;
    await supabase.from("vrac_photos").insert({ destination_id: destId, ref, bloc_id: blocId ?? null, position: Date.now() / 1000 });
  }
}
