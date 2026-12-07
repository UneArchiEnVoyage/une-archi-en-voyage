import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabase";
import type { Collab, Destination, Idea, Post } from "./model";

/** Destinations, posts, idées et collaborations, synchronisés en temps réel sur tous les appareils. */
export function useStudio(userId: string | undefined) {
  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [collabs, setCollabs] = useState<Collab[]>([]);
  const [ready, setReady] = useState(false);
  const [missingTables, setMissingTables] = useState(false);

  const reload = useCallback(async () => {
    if (!userId) return;
    const [d, p, i, c] = await Promise.all([
      supabase.from("destinations").select("*").order("created_at", { ascending: false }),
      supabase.from("posts").select("*").order("position", { ascending: false }),
      supabase.from("ideas").select("*").order("created_at", { ascending: false }),
      supabase.from("collabs").select("*").order("date", { ascending: true }),
    ]);
    setMissingTables(Boolean(d.error && /does not exist|schema cache/i.test(d.error.message)));
    if (d.data) setDestinations(d.data as Destination[]);
    if (p.data) setPosts(p.data as Post[]);
    if (i.data) setIdeas(i.data as Idea[]);
    if (c.data) setCollabs(c.data as Collab[]);
    setReady(true);
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    reload();
    const ch = supabase.channel("studio-sync");
    for (const table of ["destinations", "posts", "ideas", "collabs"]) {
      ch.on("postgres_changes", { event: "INSERT", schema: "public", table, filter: `user_id=eq.${userId}` }, reload)
        .on("postgres_changes", { event: "UPDATE", schema: "public", table, filter: `user_id=eq.${userId}` }, reload)
        .on("postgres_changes", { event: "DELETE", schema: "public", table }, reload);
    }
    ch.subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [userId, reload]);

  return { destinations, posts, ideas, collabs, ready, missingTables, reload, setPosts };
}

/** Réduit une photo (1600 px max, JPEG) puis l'envoie dans le stockage ; renvoie son adresse. */
export async function uploadPhoto(file: File, folder: string): Promise<string | null> {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return null;
  const blob = await shrink(file).catch(() => file);
  const path = `${u.user.id}/${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const { error } = await supabase.storage.from("photos").upload(path, blob, { contentType: "image/jpeg" });
  if (error) return null;
  return supabase.storage.from("photos").getPublicUrl(path).data.publicUrl;
}

async function shrink(file: File, max = 1600): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("jpeg"))), "image/jpeg", 0.84));
}
