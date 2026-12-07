import { useEffect, useState } from "react";
import { shareEndpoint, supabase } from "../supabase";
import { Icon } from "./Icon";

/** Envoie un lien à analyser (collé à la main, ou reçu par le menu Partager d'Android). */
export async function sendLink(text: string): Promise<{ ok: boolean; message: string }> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, message: "Connectez-vous d'abord." };
  try {
    const r = await fetch(shareEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
      },
      body: JSON.stringify({ url: text }),
    });
    const body = await r.json().catch(() => ({}));
    return { ok: r.ok, message: body.message ?? body.error ?? (r.ok ? "Envoyé" : "Échec de l'envoi") };
  } catch {
    return { ok: false, message: "Pas de connexion Internet." };
  }
}

export function AddLink({ onClose, initial }: { onClose: () => void; initial?: string }) {
  const [text, setText] = useState(initial ?? "");
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [sending, setSending] = useState(false);

  async function submit(value = text) {
    if (!value.trim()) return;
    setSending(true);
    setResult(await sendLink(value));
    setSending(false);
  }

  useEffect(() => {
    if (initial) submit(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn sheet-close" onClick={onClose} aria-label="Fermer"><Icon name="close" /></button>
        <h2>Ajouter un lien</h2>
        <p className="muted">TikTok, Instagram ou Google Maps. Les lieux trouvés arriveront dans « À valider ».</p>
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Collez le lien ici" autoFocus />
        <button className="btn primary" disabled={sending || !text.trim()} onClick={() => submit()}>
          {sending ? "Envoi…" : "Analyser"}
        </button>
        {result && <p className={result.ok ? "success" : "error"}>{result.message}</p>}
      </div>
    </div>
  );
}
