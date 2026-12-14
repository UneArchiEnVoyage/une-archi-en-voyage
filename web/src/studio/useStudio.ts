import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../supabase";
import type { Bloc, Collab, Destination, Idea, Post } from "./model";

/** Destinations, posts, idées et collaborations, synchronisés en temps réel sur tous les appareils. */
export function useStudio(userId: string | undefined) {
  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [collabs, setCollabs] = useState<Collab[]>([]);
  const [blocs, setBlocs] = useState<Bloc[]>([]);
  const [ready, setReady] = useState(false);
  const [missingTables, setMissingTables] = useState(false);
  const [missingBlocs, setMissingBlocs] = useState(false);

  const creatingBlocs = useRef(false);
  const reload = useCallback(async () => {
    if (!userId) return;
    const [d, p, i, c, b] = await Promise.all([
      supabase.from("destinations").select("*").order("created_at", { ascending: false }),
      supabase.from("posts").select("*").order("position", { ascending: false }),
      supabase.from("ideas").select("*").order("created_at", { ascending: false }),
      supabase.from("collabs").select("*").order("date", { ascending: true }),
      supabase.from("blocs").select("*").order("position", { ascending: false }),
    ]);
    setMissingTables(Boolean(d.error && /does not exist|schema cache/i.test(d.error.message)));
    if (d.data) setDestinations(d.data as Destination[]);
    if (p.data) setPosts(p.data as Post[]);
    if (i.data) setIdeas(i.data as Idea[]);
    if (c.data) setCollabs(c.data as Collab[]);
    if (b.data) {
      // Blocs vides restés sans destination (destination supprimée) : on les retire.
      const orphans = (b.data as Bloc[]).filter((x) => !x.destination_id && !(p.data ?? []).some((y) => (y as Post).bloc_id === x.id));
      if (orphans.length) supabase.from("blocs").delete().in("id", orphans.map((x) => x.id)).then(() => undefined);
      setBlocs((b.data as Bloc[]).filter((x) => !orphans.includes(x)));
    }
    setMissingBlocs(Boolean(b.error));
    setReady(true);

    // Une destination = au moins un bloc : on crée « <Destination> bloc 01 » là où il manque.
    if (d.data && b.data && !creatingBlocs.current) {
      // (on laisse 20 s aux destinations toutes neuves : l'écran ou ChatGPT créent leur bloc eux-mêmes)
      const missing = (d.data as Destination[]).filter((x) =>
        !(x.kind === "bretagne" && x.name === x.department) &&
        !(b.data as Bloc[]).some((y) => y.destination_id === x.id) && Date.now() - new Date(x.created_at).getTime() > 20_000);
      if (missing.length) {
        creatingBlocs.current = true;
        // Positions basses : ces blocs vides se rangent en bas, sans bouleverser l'ordre du feed.
        const low = Math.min(0, ...(b.data as Bloc[]).map((y) => y.position)) - 1000;
        const rows = missing.map((x, k) => ({ name: `${x.name} bloc 01`, destination_id: x.id, position: low - k }));
        await supabase.from("blocs").insert(rows);
        creatingBlocs.current = false;
      }
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    reload();
    const ch = supabase.channel("studio-sync");
    for (const table of ["destinations", "posts", "ideas", "collabs", "blocs"]) {
      ch.on("postgres_changes", { event: "INSERT", schema: "public", table, filter: `user_id=eq.${userId}` }, reload)
        .on("postgres_changes", { event: "UPDATE", schema: "public", table, filter: `user_id=eq.${userId}` }, reload)
        .on("postgres_changes", { event: "DELETE", schema: "public", table }, reload);
    }
    // Toutes les autres rubriques (itinéraire, à trier, mood board… et celles ajoutées plus tard) :
    // chaque changement, fait ici, sur un autre appareil ou par ChatGPT, est signalé aux écrans ouverts.
    ch.on("postgres_changes", { event: "*", schema: "public" }, (p) => {
      window.dispatchEvent(new CustomEvent("studio-change", { detail: (p as { table?: string }).table }));
    });
    ch.subscribe();
    // Retour du réseau : les modifications faites hors connexion viennent d'être envoyées → tout recharger
    const resync = () => { reload(); for (const t of ["itinerary_stops", "mood_photos", "mood_categories", "vrac_photos", "reservations", "budget_lines", "budget_categories"]) window.dispatchEvent(new CustomEvent("studio-change", { detail: t })); };
    window.addEventListener("studio-resync", resync);
    return () => { supabase.removeChannel(ch); window.removeEventListener("studio-resync", resync); };
  }, [userId, reload]);

  return { destinations, posts, ideas, collabs, blocs, ready, missingTables, missingBlocs, reload, setPosts, setBlocs };
}


/** Recharge un écran quand une de ses tables change (sur n'importe quel appareil ou via ChatGPT). */
export function useTableChange(tables: string[], cb: () => void) {
  const key = tables.join(",");
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const h = (e: Event) => {
      if (!key.split(",").includes(String((e as CustomEvent).detail))) return;
      clearTimeout(t); t = setTimeout(cb, 300);
    };
    window.addEventListener("studio-change", h);
    return () => { clearTimeout(t); window.removeEventListener("studio-change", h); };
  }, [key, cb]);
}
