import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { PLACE_COLUMNS, type Place, type Share, type Suggestion } from "./model";

/** Charge lieux, propositions et partages, et les tient à jour en temps réel sur tous les appareils. */
export function useData(userId: string | undefined) {
  const [places, setPlaces] = useState<Place[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [shares, setShares] = useState<Share[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!userId) return;
    const [p, s, sh] = await Promise.all([
      supabase.from("places").select(PLACE_COLUMNS).order("created_at", { ascending: false }),
      supabase.from("suggestions").select("*").eq("status", "a_valider").order("created_at", { ascending: false }),
      supabase.from("shares").select("id,url,platform,status,caption,error,created_at").order("created_at", { ascending: false }).limit(30),
    ]);
    if (p.data) setPlaces(p.data as unknown as Place[]);
    if (s.data) setSuggestions(s.data as Suggestion[]);
    if (sh.data) setShares(sh.data as Share[]);
    setLoading(false);
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    reload();
    const channel = supabase
      .channel("archi-sync")
      // Ajouts et modifications : filtrés sur le compte. Suppressions : Supabase ne transmet que
      // l'identifiant, donc on écoute sans filtre et on recharge (la requête ne lit que nos lignes).
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "places", filter: `user_id=eq.${userId}` }, reload)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "places", filter: `user_id=eq.${userId}` }, reload)
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "places" }, reload)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "suggestions", filter: `user_id=eq.${userId}` }, reload)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "suggestions", filter: `user_id=eq.${userId}` }, reload)
      .on("postgres_changes", { event: "*", schema: "public", table: "shares", filter: `user_id=eq.${userId}` }, reload)
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "shares" }, reload)
      .subscribe();
    const onFocus = () => reload();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      supabase.removeChannel(channel);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [userId, reload]);

  return { places, suggestions, shares, loading, reload, setPlaces };
}
