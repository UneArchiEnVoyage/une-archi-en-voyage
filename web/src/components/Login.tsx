import { useState } from "react";
import { supabase } from "../supabase";

export function Login() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin + window.location.pathname },
    });
    if (error) setError("L'envoi a échoué. Vérifiez l'adresse et réessayez.");
    else setSent(true);
  }

  return (
    <main className="login">
      <div className="login-inner">
        <p className="eyebrow">Carnet de lieux</p>
        <h1>Une archi<br /><em>en voyage</em></h1>
        {sent ? (
          <p className="lead">
            Un lien de connexion vient d'être envoyé à <strong>{email}</strong>.
            Ouvrez-le sur cet appareil pour entrer.
          </p>
        ) : (
          <form onSubmit={submit}>
            <label htmlFor="email">Votre adresse e-mail</label>
            <input id="email" type="email" required autoComplete="email" value={email}
              onChange={(e) => setEmail(e.target.value)} placeholder="vous@exemple.fr" />
            <button className="btn primary" type="submit">Recevoir mon lien de connexion</button>
            <p className="hint">Pas de mot de passe : un lien suffit, sur chacun de vos appareils.</p>
            {error && <p className="error">{error}</p>}
          </form>
        )}
      </div>
    </main>
  );
}
