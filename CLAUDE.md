# Règles permanentes du projet « Une archi en voyage »

Maëlig (architecte d'intérieur, aucune connaissance en programmation) utilise l'appli au quotidien.
**ChatGPT gère l'appli au quotidien via le connecteur MCP ; Claude la développe.**
Tout ce que Maëlig peut faire dans l'interface, ChatGPT doit pouvoir le faire aussi, dès la mise en production.

## 1. Accès ChatGPT complet et automatique (règle MCP)

Le connecteur (`supabase/functions/bcp/`) est **générique et auto-découvrant** : il lit la base à chaque appel
(fonction SQL `mcp_schema()`) et expose toutes les tables qui ont une colonne `user_id`, avec les commandes
`decouvrir`, `lister`, `lire`, `creer`, `modifier`, `supprimer`, `corbeille`, `restaurer`, `reordonner`,
`exporter`, `importer`. Une nouvelle rubrique est donc visible par ChatGPT sans nouvelle commande ni nouvelle autorisation,
**à condition de respecter ces règles pour toute évolution** :

- **Toute donnée vit dans la base Supabase**, jamais seulement dans le navigateur (pas de `localStorage` pour des données
  ou des réglages : ChatGPT ne pourrait pas les voir). Un réglage d'affichage se range dans une colonne (ex. `destinations.day_titles._sections`).
- **Toute nouvelle table** : colonne `user_id uuid not null default auth.uid() references auth.users(id) on delete cascade`,
  RLS activée avec la politique « own … », `grant` à `authenticated`, clé primaire `id uuid` de préférence,
  clés étrangères déclarées (`references …`) pour que ChatGPT comprenne les liens, et `check (… in (…))` pour les valeurs possibles.
- **Toute nouvelle table ou colonne** a un `comment on table/column` en français qui explique son rôle à ChatGPT.
- **Les champs photo** s'appellent `photo`, `photos`, `cover_url`, `ref` ou `image(s)` (les photos privées ne sont jamais transmises).
- **Exception validée par Maëlig (14 décembre 2026)** : les commandes d'« espace de tri » (`voir_photos`, `voir_carrousels`, `doublons`) montrent à ChatGPT des **miniatures** (≈ 400 px, fichier `<id>_t.jpg` dans l'espace privé), jointes directement à la réponse, **sans lien**. Les originaux ne sont jamais transmis. Les commandes `placer_photos`, `retirer_du_carrousel`, `ordonner_carrousel` ne suppriment rien. Toute autre commande garde la règle ci-dessus.
- **Les champs secrets** (jetons, mots de passe, clés) contiennent `token`, `secret`, `password`, `api_key` dans leur nom
  ou leur table est ajoutée à `HIDDEN_TABLES` dans `generique.ts` : ils ne sont jamais exposés.
- **Une action de l'interface qui n'est pas une simple écriture** (ex. « J'y suis allée » qui copie une étape, « Demain → »)
  doit rester faisable avec les commandes génériques ; sinon, ajouter une commande dédiée dans `index.ts`
  et la mentionner dans `INSTRUCTIONS`.
- **Mettre à jour `INSTRUCTIONS`** (index.ts) quand une rubrique change de sens, pour guider ChatGPT.
- Ne jamais retirer une commande existante (ChatGPT s'en sert) : on ajoute, on ne casse pas.

## 2. Base de données : migrations automatiques

- Chaque changement de base = un **nouveau fichier** `supabase/migrations/AAAAMMJJHHMMSS_nom.sql`, **idempotent**
  (`if not exists`, `drop policy if exists`, `create or replace`…). Ne jamais modifier une migration déjà en ligne.
- Le workflow `.github/workflows/supabase.yml` applique les nouvelles migrations, met en ligne le connecteur,
  puis **vérifie que ChatGPT voit toutes les rubriques**. Ajouter toute nouvelle rubrique à la liste vérifiée dans ce workflow.
- Plus besoin de faire lancer `A_LANCER.sql` à Maëlig.
- Toute nouvelle table est ajoutée automatiquement à la synchronisation temps réel par la migration `mcp_generique`
  seulement au moment où elle tourne : **ajouter aussi la nouvelle table à `supabase_realtime`** dans sa propre migration.

## 3. Synchronisation immédiate

- L'appli écoute tous les changements (`useStudio` → évènement `studio-change`). Un nouvel écran qui charge une table
  doit appeler `useTableChange(["sa_table"], load)` pour se mettre à jour quand ChatGPT ou un autre appareil la modifie.

## 3 bis. Hors connexion

- Toutes les requêtes passent par `web/src/offline.ts` (fetch du client Supabase) : copie locale automatique, lectures
  hors ligne, modifications en file d'attente renvoyées sans doublon (identifiant créé sur l'appareil). Une nouvelle table
  en profite sans rien faire, **si elle a une colonne `id`** ; sinon l'ajouter à `NO_ID` dans `offline.ts`.
- Une nouvelle rubrique qui contient des photos ou des documents doit être ajoutée à « Télécharger ce voyage »
  (`studio/OfflineTrip.tsx`) pour être disponible sans réseau.
- Les documents privés (billets, PDF) se rangent dans un champ `documents` (liste `{ref, name, type}`) :
  seuls leurs noms sont transmis à ChatGPT.

## 4. Protection des données

- Le connecteur filtre toujours sur le compte de la clé (`user_id`). Ne jamais écrire de requête sans ce filtre.
- Suppressions : confirmation `SUPPRIMER` obligatoire, corbeille de 30 jours avec les éléments liés.
- Les photos originales de Maëlig restent privées ; aucun nouveau service externe ni coût sans son accord.

## 5. Style

- Interface en français, sobre et éditoriale (tons bordeaux, ivoire, Cormorant Garamond + Inter), pensée pour le téléphone.
- Maëlig préfère que Claude modifie directement l'appli plutôt que de produire des documents.
