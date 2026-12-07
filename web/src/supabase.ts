import { createClient } from "@supabase/supabase-js";

// Ces deux valeurs sont publiques par conception : la sécurité repose sur les règles
// de la base (chaque compte ne voit que ses lignes), pas sur leur secret.
const url = (import.meta.env.VITE_SUPABASE_URL as string) || "https://gqvlkkwcdnzqqhhnznnx.supabase.co";
export const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string) || "sb_publishable_mRFMLKD7zIFJC8hyrVNoWw_gZTVu-wp";

export const configured = Boolean(url && anonKey);

export const supabase = createClient(url || "https://example.supabase.co", anonKey || "public-anon-key", {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

export const shareEndpoint = `${url}/functions/v1/share`;
export const mcpEndpoint = `${url}/functions/v1/mcp`;
