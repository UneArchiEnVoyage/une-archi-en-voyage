# Une archi en voyage

Application personnelle pour centraliser mes repérages de voyage : je partage une vidéo TikTok,
une publication Instagram ou un lieu Google Maps, l'application trouve les lieux et les place sur ma carte.

## Comment c'est construit

| Partie | Rôle | Où |
| --- | --- | --- |
| `web/` | L'application (carte, fiches, « À valider », réglages) | GitHub Pages |
| `supabase/migrations/` | La base de données : lieux, partages, propositions, règles d'accès | Supabase |
| `supabase/functions/share/` | Reçoit les liens partagés (Raccourci Apple, Android, appli) | Supabase |
| `worker/` | Analyse un partage : vidéo → Gemini → Photon (OpenStreetMap) → photo | GitHub Actions |
| `.github/workflows/` | Mise en ligne, analyse des partages, maintien de Supabase éveillé | GitHub Actions |

Tout fonctionne sur des offres gratuites, sans carte bancaire.

## Réglages à renseigner (une seule fois)

**GitHub → Settings → Secrets and variables → Actions**

- Variables : `SUPABASE_URL`, `SUPABASE_ANON_KEY` (publiques par conception)
- Secrets : `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`
- Secrets pour la mise en ligne automatique de la base et du connecteur ChatGPT : `SUPABASE_DB_URL` (Supabase → Connect → Session pooler, avec le mot de passe de la base), `SUPABASE_ACCESS_TOKEN` (supabase.com → Account → Access Tokens)

**Supabase → Edge Functions → share → Secrets**

- `GH_REPO` = `UneArchiEnVoyage/une-archi-en-voyage`
- `GH_DISPATCH_TOKEN` = jeton GitHub limité à ce dépôt (permission « Contents : read and write »)

## Confidentialité

Le code est public ; les lieux, photos, notes et clés restent privés (Supabase et secrets GitHub).
Les vidéos analysées ne sont jamais conservées.
