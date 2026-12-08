import { useEffect, useState } from "react";
import { mcpEndpoint, shareEndpoint, supabase } from "../supabase";
import type { Place } from "../model";
import { callInstagram, clearInstagramCache } from "../studio/instagram";
import { lastPhotoError, localPhotoStatus, syncLocalPhotos } from "../studio/localPhotos";

function download(name: string, content: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

export function Settings({ places, email }: { places: Place[]; email?: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const { data } = await supabase.from("share_tokens").select("token").maybeSingle();
      if (data?.token) setToken(data.token);
      else {
        const { data: t } = await supabase.rpc("regenerate_share_token");
        setToken(t as string);
      }
    })();
  }, []);

  const copy = async (label: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopied(label);
    setTimeout(() => setCopied(null), 1800);
  };

  const today = new Date().toISOString().slice(0, 10);
  const exportGeoJSON = () =>
    download(`une-archi-en-voyage-${today}.geojson`, JSON.stringify({
      type: "FeatureCollection",
      features: places.filter((p) => p.lat != null).map(({ lat, lng, ...props }) => ({
        type: "Feature", geometry: { type: "Point", coordinates: [lng, lat] }, properties: props,
      })),
    }, null, 2), "application/geo+json");
  const exportCSV = () => {
    const cols = ["name", "category", "status", "address", "city", "region", "country", "continent", "destination", "lat", "lng", "notes", "source_url", "photo_url", "created_at"] as const;
    const rows = [cols.join(";"), ...places.map((p) => cols.map((c) => csvCell(p[c])).join(";"))];
    download(`une-archi-en-voyage-${today}.csv`, "﻿" + rows.join("\n"), "text/csv");
  };
  const exportJSON = () => download(`une-archi-en-voyage-${today}.json`, JSON.stringify(places, null, 2), "application/json");

  const body = token ? `{"token": "${token}", "url": "Entrée du raccourci"}` : "…";

  return (
    <section className="page">
      <header className="page-head"><h1>Réglages</h1><p className="muted">{email}</p></header>

      <PhotoSync />

      <InstagramLink />

      <h2 className="section-title">Brancher ChatGPT ou Claude</h2>
      <p>Cette adresse donne à ChatGPT ou à Claude l'accès à votre studio (lecture, ajouts et modifications, jamais de suppression) : posts, blocs, destinations, idées, collaborations et lieux. Jamais vos photos. Collez-la comme <strong>serveur MCP personnalisé</strong>, sans authentification.</p>
      <div className="copy-row">
        <span>Adresse</span><code>{token ? `${mcpEndpoint}?cle=${token.slice(0, 6)}…` : "…"}</code>
        <button className="btn ghost" disabled={!token} onClick={() => token && copy("mcp", `${mcpEndpoint}?cle=${token}`)}>{copied === "mcp" ? "Copié" : "Copier"}</button>
      </div>
      <p className="hint">Elle contient votre clé personnelle : ne la partagez avec personne. « Générer un nouveau jeton » plus bas coupe l'accès (il faudra recoller la nouvelle adresse).</p>

      <h2 className="section-title">Raccourci « Ajouter à Une archi en voyage »</h2>
      <p>Il fait apparaître l'application dans le menu Partager de l'iPhone, de l'iPad et du Mac. À créer une seule fois dans l'app Raccourcis :</p>
      <ol className="steps">
        <li>Nouveau raccourci, nommé <strong>Ajouter à Une archi en voyage</strong>. Dans ses détails (ⓘ), activez <strong>Afficher dans la feuille de partage</strong>, types acceptés : <strong>URL</strong> et <strong>Texte</strong>.</li>
        <li>Action <strong>Obtenir le contenu de l'URL</strong> avec l'adresse ci-dessous, méthode <strong>POST</strong>, corps de requête <strong>JSON</strong> avec deux champs texte : <code>token</code> = votre jeton, <code>url</code> = la variable <em>Entrée du raccourci</em>.</li>
        <li>Action <strong>Obtenir la valeur du dictionnaire</strong> pour la clé <code>message</code>.</li>
        <li>Action <strong>Afficher la notification</strong> avec cette valeur.</li>
      </ol>
      <div className="copy-row">
        <span>Adresse</span><code>{shareEndpoint}</code>
        <button className="btn ghost" onClick={() => copy("adresse", shareEndpoint)}>{copied === "adresse" ? "Copié" : "Copier"}</button>
      </div>
      <div className="copy-row">
        <span>Jeton</span><code>{token ? token.slice(0, 8) + "…" : "…"}</code>
        <button className="btn ghost" disabled={!token} onClick={() => token && copy("jeton", token)}>{copied === "jeton" ? "Copié" : "Copier"}</button>
      </div>
      <p className="hint">Corps attendu : <code>{body}</code>. Le jeton donne le droit d'ajouter des liens à votre compte : ne le partagez pas.</p>
      <button className="link-btn" onClick={async () => { const { data } = await supabase.rpc("regenerate_share_token"); setToken(data as string); }}>
        Générer un nouveau jeton (l'ancien Raccourci cessera de fonctionner)
      </button>

      <h2 className="section-title">Sur Android (Samsung)</h2>
      <p>Ouvrez cette page dans Chrome, menu ⋮ → <strong>Ajouter à l'écran d'accueil</strong>. L'application apparaît alors dans le menu Partager.</p>

      <h2 className="section-title">Exporter mes lieux</h2>
      <p className="muted">{places.length} lieux. Formats standards, lisibles sans l'application.</p>
      <div className="actions">
        <button className="btn" onClick={exportCSV}>Tableur (CSV)</button>
        <button className="btn" onClick={exportGeoJSON}>Carte (GeoJSON)</button>
        <button className="btn" onClick={exportJSON}>Lieux (JSON)</button>
      </div>

      <Backup />

      <h2 className="section-title">Compte</h2>
      <PasswordForm />
      <button className="btn ghost" onClick={() => supabase.auth.signOut()}>Se déconnecter de cet appareil</button>
    </section>
  );
}

function PasswordForm() {
  const [pwd, setPwd] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const { error } = await supabase.auth.updateUser({ password: pwd });
    setMsg(error ? { ok: false, text: "Mot de passe refusé (8 caractères minimum)." } : { ok: true, text: "Mot de passe enregistré." });
    if (!error) setPwd("");
  }
  return (
    <form className="field" onSubmit={save}>
      <span>Changer mon mot de passe</span>
      <div style={{ display: "flex", gap: 8 }}>
        <input type="password" minLength={8} required autoComplete="new-password" value={pwd} onChange={(e) => setPwd(e.target.value)} placeholder="Nouveau mot de passe" />
        <button className="btn" type="submit">Enregistrer</button>
      </div>
      {msg && <p className={msg.ok ? "success" : "error"}>{msg.text}</p>}
    </form>
  );
}


const BACKUP_TABLES = ["destinations", "blocs", "posts", "ideas", "collabs", "places"] as const;

/** Sauvegarde complète de toutes les données (sans les photos, qui restent sur vos appareils) et restauration. */
function Backup() {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const out: Record<string, unknown> = { app: "une-archi-en-voyage", version: 1, date: new Date().toISOString() };
    for (const t of BACKUP_TABLES) {
      const { data, error } = await supabase.from(t).select("*");
      out[t] = error ? [] : data;
    }
    const stamp = new Date().toISOString().slice(0, 10);
    download(`sauvegarde-une-archi-en-voyage-${stamp}.json`, JSON.stringify(out, null, 2), "application/json");
    setBusy(false);
    setMsg("Sauvegarde téléchargée. Rangez-la dans Fichiers > iCloud Drive.");
  }

  async function restore(file: File) {
    setMsg(null);
    let data: Record<string, unknown>;
    try { data = JSON.parse(await file.text()); } catch { return setMsg("Ce fichier n'est pas une sauvegarde lisible."); }
    if (data.app !== "une-archi-en-voyage") return setMsg("Ce fichier n'est pas une sauvegarde de l'application.");
    const counts = BACKUP_TABLES.map((t) => `${(data[t] as unknown[] | undefined)?.length ?? 0} ${t}`).join(", ");
    if (!confirm(`Restaurer la sauvegarde du ${String(data.date).slice(0, 10)} (${counts}) ?\n\nLes éléments absents de l'appli sont recréés et ceux qui existent reprennent leur version sauvegardée. Rien n'est supprimé.`)) return;
    setBusy(true);
    const { data: u } = await supabase.auth.getUser();
    const errors: string[] = [];
    for (const t of BACKUP_TABLES) {
      const rows = ((data[t] as Record<string, unknown>[] | undefined) ?? []).map((r) => ({ ...r, user_id: u.user?.id }));
      for (let i = 0; i < rows.length; i += 200) {
        const { error } = await supabase.from(t).upsert(rows.slice(i, i + 200));
        if (error) { errors.push(`${t} : ${error.message}`); break; }
      }
    }
    setBusy(false);
    setMsg(errors.length ? `Restauration partielle — ${errors.join(" ; ")}` : "Restauration terminée.");
  }

  return (
    <>
      <h2 className="section-title">Sauvegarde de toutes mes données</h2>
      <p className="muted">Destinations, blocs, posts, idées, collaborations et lieux. Les photos n'y sont pas : elles restent sur vos appareils et dans iCloud.</p>
      <div className="actions">
        <button className="btn primary" disabled={busy} onClick={save}>Télécharger une sauvegarde</button>
        <label className="btn ghost">
          Restaurer une sauvegarde
          <input type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) restore(f); e.target.value = ""; }} />
        </label>
      </div>
      {msg && <p className="hint">{msg}</p>}
    </>
  );
}


/** Relier le compte Instagram (lecture du vrai feed). Le jeton est envoyé au serveur et n'est plus jamais affiché. */
function InstagramLink() {
  const [status, setStatus] = useState<{ linked: boolean; username: string | null; expires_at: string | null } | null>(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const refresh = () => callInstagram<{ linked: boolean; username: string | null; expires_at: string | null }>({ action: "status" })
    .then(setStatus).catch((e) => setMsg({ ok: false, text: (e as Error).message }));
  useEffect(() => { refresh(); }, []);

  async function connect() {
    setBusy(true); setMsg(null);
    try {
      const r = await callInstagram<{ username: string; account_type?: string }>({ action: "connect", token });
      setToken("");
      clearInstagramCache();
      setMsg({ ok: true, text: `Compte @${r.username} relié${r.account_type ? ` (${r.account_type === "MEDIA_CREATOR" ? "créateur" : r.account_type === "BUSINESS" ? "professionnel" : r.account_type})` : ""}. Votre vrai feed apparaît dans l'onglet Feed.` });
      refresh();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setBusy(false);
  }

  async function disconnect() {
    if (!confirm("Délier le compte Instagram ? Le jeton est effacé du serveur.")) return;
    await callInstagram({ action: "disconnect" }).catch(() => undefined);
    clearInstagramCache();
    refresh();
  }

  return (
    <>
      <h2 className="section-title">Mon compte Instagram</h2>
      {status?.linked ? (
        <>
          <p>Relié à <strong>@{status.username}</strong>. L'appli lit votre feed publié (lecture seule : elle ne publie rien et n'envoie aucune photo).</p>
          {status.expires_at && <p className="hint">L'accès se prolonge tout seul quand vous ouvrez l'appli. Sans ouverture pendant 60 jours, il faudra recoller un jeton.</p>}
          <button className="btn ghost" onClick={disconnect}>Délier Instagram</button>
        </>
      ) : (
        <>
          <p>Pour afficher votre vrai feed, collez ici le jeton d'accès créé dans votre app Meta (Instagram → Configuration de l'API avec la connexion professionnelle Instagram → Générer un jeton).</p>
          <div className="inline-add">
            <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Jeton d'accès Instagram" />
            <button className="btn small primary" disabled={busy || token.trim().length < 20} onClick={connect}>Relier</button>
          </div>
          <p className="hint">Ne collez ce jeton nulle part ailleurs, ni dans une conversation.</p>
        </>
      )}
      {msg && <p className={msg.ok ? "hint" : "error"}>{msg.text}</p>}
    </>
  );
}


/** État de l'envoi des photos vers l'espace privé, avec message d'erreur exact. */
function PhotoSync() {
  const [st, setSt] = useState<{ total: number; here: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const refresh = () => localPhotoStatus().then(setSt).catch((e) => setMsg(String(e)));
  useEffect(() => { refresh(); }, []);

  async function send() {
    setBusy(true); setMsg(null);
    try {
      const n = await syncLocalPhotos();
      setMsg(lastPhotoError ? `Erreur : ${lastPhotoError}` : n ? `${n} photo${n > 1 ? "s" : ""} envoyée${n > 1 ? "s" : ""}.` : "Rien à envoyer depuis cet appareil.");
    } catch (e) { setMsg(`Erreur : ${(e as Error).message}`); }
    await refresh();
    setBusy(false);
  }

  return (
    <>
      <h2 className="section-title">Photos</h2>
      {st === null ? <p className="hint">Vérification…</p> : st.total === 0 ? (
        <p>Toutes vos photos sont dans votre espace privé et visibles sur tous vos appareils.</p>
      ) : (
        <p>{st.total} photo{st.total > 1 ? "s" : ""} pas encore envoyée{st.total > 1 ? "s" : ""}, dont <strong>{st.here} sur cet appareil</strong>.{st.here < st.total ? " Les autres sont sur un autre appareil (ou dans Safari si vous les avez ajoutées hors de l'icône de l'écran d'accueil) : ouvrez l'appli là-bas." : ""}</p>
      )}
      <button className="btn" disabled={busy} onClick={send}>{busy ? "Envoi en cours…" : "Envoyer maintenant"}</button>
      {msg && <p className={msg.startsWith("Erreur") ? "error" : "hint"}>{msg}</p>}
    </>
  );
}
