import { useState } from "react";
import { supabase } from "../supabase";

export function Login() {
  const [mode, setMode] = useState<"password" | "link">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    if (mode === "password") {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setError("Adresse ou mot de passe incorrect.");
    } else {
      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: window.location.origin + window.location.pathname, shouldCreateUser: false },
      });
      if (error) setError("L'envoi a échoué. Réessayez dans une heure, ou connectez-vous avec votre mot de passe.");
      else setSent(true);
    }
    setBusy(false);
  }

  return (
    <main className="login">
      <div className="login-inner">
        <p className="eyebrow">Carnet de lieux</p>
        <h1>Une archi<br /><em>en voyage</em></h1>
        {sent ? (
          <p className="lead">
            Un lien de connexion vient d'être envoyé à <strong>{email}</strong>. Ouvrez-le sur cet appareil.
          </p>
        ) : (
          <form onSubmit={submit}>
            <label htmlFor="email">Adresse e-mail</label>
            <input id="email" type="email" required autoComplete="email" value={email}
              onChange={(e) => setEmail(e.target.value)} placeholder="vous@exemple.fr" />
            {mode === "password" && (
              <>
                <label htmlFor="password">Mot de passe</label>
                <input id="password" type="password" required autoComplete="current-password" value={password}
                  onChange={(e) => setPassword(e.target.value)} />
              </>
            )}
            <button className="btn primary" type="submit" disabled={busy}>
              {mode === "password" ? "Se connecter" : "Recevoir un lien de connexion"}
            </button>
            <button type="button" className="link-btn" onClick={() => { setMode(mode === "password" ? "link" : "password"); setError(null); }}>
              {mode === "password" ? "Mot de passe oublié ? Recevoir un lien par e-mail" : "Se connecter avec un mot de passe"}
            </button>
            {error && <p className="error">{error}</p>}
          </form>
        )}
      </div>
    </main>
  );
}
