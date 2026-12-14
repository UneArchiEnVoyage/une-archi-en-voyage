import { useEffect, useState } from "react";
import { onOfflineChange, pendingCount } from "../offline";

/** Bandeau discret : hors connexion, et modifications en attente d'envoi. */
export function OfflineBanner() {
  const [online, setOnline] = useState(navigator.onLine);
  const [pending, setPending] = useState(0);
  useEffect(() => {
    const up = async () => { setOnline(navigator.onLine); setPending(await pendingCount()); };
    up();
    const off = onOfflineChange(up);
    const t = setInterval(up, 15_000);
    return () => { off(); clearInterval(t); };
  }, []);
  if (online && !pending) return null;
  return (
    <div className={`offline-banner ${online ? "sync" : ""}`}>
      {online ? `Envoi de ${pending} modification${pending > 1 ? "s" : ""} faite${pending > 1 ? "s" : ""} hors connexion…`
        : `Hors connexion · vos voyages téléchargés restent consultables${pending ? ` · ${pending} modification${pending > 1 ? "s" : ""} en attente` : ""}`}
    </div>
  );
}
