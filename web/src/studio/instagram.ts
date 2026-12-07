import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabase";

export const INSTAGRAM_FUNCTION = "instagram";

export interface IgMedia {
  id: string;
  caption?: string;
  media_type: "IMAGE" | "VIDEO" | "CAROUSEL_ALBUM";
  media_product_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink: string;
  timestamp: string;
  like_count?: number;
  comments_count?: number;
}
export interface IgProfile { username: string; followers_count?: number; media_count?: number; profile_picture_url?: string }

export async function callInstagram<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(INSTAGRAM_FUNCTION, { body });
  if (error) {
    let msg = error.message;
    try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = j.error; } catch { /* rien */ }
    if (/not found|404/i.test(msg)) msg = "La fonction « instagram » n'est pas encore installée dans Supabase.";
    throw new Error(msg);
  }
  return data as T;
}

const CACHE = "archi-ig-feed";

/** Vrai feed Instagram (posts déjà publiés), mis en cache sur l'appareil pour s'afficher tout de suite. */
export function useInstagramFeed(enabled: boolean) {
  const [state, setState] = useState<{ linked: boolean; profile?: IgProfile; media: IgMedia[]; error?: string }>(() => {
    try { return JSON.parse(localStorage.getItem(CACHE) ?? "") ; } catch { return { linked: false, media: [] }; }
  });
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await callInstagram<{ linked: boolean; profile?: IgProfile; media: IgMedia[] }>({ action: "feed" });
      setState(r);
      try { localStorage.setItem(CACHE, JSON.stringify(r)); } catch { /* plein */ }
    } catch (e) {
      setState((s) => ({ ...s, error: (e as Error).message }));
    }
    setLoading(false);
  }, []);

  useEffect(() => { if (enabled) load(); }, [enabled, load]);
  return { ...state, loading, reload: load };
}

export const clearInstagramCache = () => { try { localStorage.removeItem(CACHE); } catch { /* rien */ } };
