-- À LANCER EN UNE FOIS dans Supabase > SQL Editor (Copy raw file, puis Run).
-- Regroupe les derniers fichiers. Sans danger si une partie a déjà été lancée : rien n'est supprimé ni modifié.

-- ═════ 1. Photos privées + mood board (20261208100000_photos_privees.sql) ═════
-- Photos privées (accord de Maëlig du 8 décembre 2026) : un espace de stockage NON public.
-- Chaque photo n'est lisible qu'avec la connexion de son propriétaire (liens signés temporaires).
-- Ne supprime ni ne modifie aucune donnée existante.

insert into storage.buckets (id, name, public)
values ('prive', 'prive', false)
on conflict (id) do update set public = false;

drop policy if exists "prive lecture" on storage.objects;
drop policy if exists "prive ajout" on storage.objects;
drop policy if exists "prive modification" on storage.objects;
drop policy if exists "prive suppression" on storage.objects;
create policy "prive lecture" on storage.objects for select to authenticated
  using (bucket_id = 'prive' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "prive ajout" on storage.objects for insert to authenticated
  with check (bucket_id = 'prive' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "prive modification" on storage.objects for update to authenticated
  using (bucket_id = 'prive' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "prive suppression" on storage.objects for delete to authenticated
  using (bucket_id = 'prive' and (storage.foldername(name))[1] = auth.uid()::text);

-- Mood board des destinations (synchronisé entre appareils)
create table if not exists public.mood_photos (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  destination_id uuid not null references public.destinations(id) on delete cascade,
  ref            text not null,
  created_at     timestamptz not null default now()
);
alter table public.mood_photos enable row level security;
drop policy if exists "own mood_photos" on public.mood_photos;
create policy "own mood_photos" on public.mood_photos for all using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.mood_photos to authenticated;
do $$ begin
  alter publication supabase_realtime add table public.mood_photos;
exception when duplicate_object then null; end $$;

-- ═════ 2. Photo des inspirations (20261208200000_inspirations.sql) ═════
-- Inspirations Instagram / TikTok : une photo (couverture) pour chaque idée.
-- Ajoute seulement une colonne ; ne modifie aucune donnée.
alter table public.ideas add column if not exists photo text;

-- ═════ 3. Fiches départements de Bretagne secrète (20261208300000_departements.sql) ═════
-- Fiches des 4 départements de Bretagne secrète (photo de couverture).
-- Les destinations ne changent pas : elles restent rattachées à leur département par leur champ « department ».
create table if not exists public.departements (
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name       text not null check (name in ('Ille-et-Vilaine', 'Côtes-d’Armor', 'Finistère', 'Morbihan')),
  cover_url  text,
  notes      text,
  primary key (user_id, name)
);
alter table public.departements enable row level security;
drop policy if exists "own departements" on public.departements;
create policy "own departements" on public.departements for all using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.departements to authenticated;

-- ═════ 4. Notes des blocs (20261208400000_blocs_notes.sql) ═════
-- Notes / description de chaque bloc (l'idée, l'ambiance, le fil conducteur). Ajoute seulement une colonne.
alter table public.blocs add column if not exists notes text;

-- Mood board : légende sur chaque photo
alter table public.mood_photos add column if not exists caption text;

-- ═════ 6. Vrac des destinations (20261213100000_vrac.sql) ═════
-- Vrac des destinations : photos à trier avant de les glisser derrière la couverture des posts.
-- Ajoute seulement une table : aucune donnée existante n'est touchée.
create table if not exists public.vrac_photos (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  destination_id uuid not null references public.destinations(id) on delete cascade,
  ref            text not null,
  created_at     timestamptz not null default now()
);
alter table public.vrac_photos enable row level security;
drop policy if exists "own vrac_photos" on public.vrac_photos;
create policy "own vrac_photos" on public.vrac_photos for all using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.vrac_photos to authenticated;
do $$ begin
  alter publication supabase_realtime add table public.vrac_photos;
exception when duplicate_object then null; end $$;

-- ═════ 7. Itinéraire des destinations (20261214100000_itineraire.sql) ═════
-- Itinéraire des destinations : itinéraire possible (beau temps / pluie) et vrai itinéraire, jour par jour.
-- Ajoute une table et une colonne : aucune donnée existante n'est touchée.
create table if not exists public.itinerary_stops (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  destination_id uuid not null references public.destinations(id) on delete cascade,
  plan           text not null default 'beau' check (plan in ('beau', 'pluie', 'reel')),
  day            int  not null default 1,
  position       double precision not null default 0,
  time           text,
  title          text not null,
  note           text,
  shot           text,
  address        text,
  lat            double precision,
  lng            double precision,
  photo          text,
  done           boolean not null default false,
  source_id      uuid,
  created_at     timestamptz not null default now()
);
create index if not exists itinerary_stops_dest on public.itinerary_stops (destination_id, plan, day, position);
alter table public.itinerary_stops enable row level security;
drop policy if exists "own itinerary_stops" on public.itinerary_stops;
create policy "own itinerary_stops" on public.itinerary_stops for all using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.itinerary_stops to authenticated;

-- Titre de chaque journée (ex. { "2": "Vieille ville et illuminations" })
alter table public.destinations add column if not exists day_titles jsonb not null default '{}'::jsonb;

-- Stockholm : le programme de ChatGPT rangé dans l'itinéraire (une seule fois, si l'itinéraire est encore vide)
do $$
declare uid uuid;
begin
  select user_id into uid from public.destinations where id = '0366bfdf-a8d6-424c-bc9e-4fe27dc89853';
  if uid is not null and not exists (select 1 from public.itinerary_stops where destination_id = '0366bfdf-a8d6-424c-bc9e-4fe27dc89853') then
    insert into public.itinerary_stops (user_id, destination_id, plan, day, position, time, title, note, shot, address, lat, lng)
    select uid, '0366bfdf-a8d6-424c-bc9e-4fe27dc89853', v.* from (values
  ('beau', 1, 1, 'Soirée', 'Arrivée à l’hôtel Hobo', 'Installation, petit-déjeuner inclus. Norrmalm.', null, 'Brunkebergstorg 4, Stockholm', 59.3323, 18.066),
  ('beau', 2, 1, '9h30', 'Gamla Stan', 'Les extérieurs le matin : lumière naturelle de 8h45 à 14h45 environ.', 'Façades colorées et ruelles de la vieille ville', null, 59.3251, 18.0711),
  ('beau', 2, 2, '10h30', 'Riddarholmen', null, 'Quais et perspectives sur l’eau', null, 59.3248, 18.0646),
  ('beau', 2, 3, '11h30', 'Marché de Noël de Stortorget', 'Déjeuner suédois vers 12h30.', 'Façades colorées de la place, stands illuminés', null, 59.325, 18.0706),
  ('beau', 2, 4, '13h30', 'Palais royal et Skeppsholmen', 'Palais vu de l’extérieur, puis balade sur l’île.', 'Quais et perspectives de Skeppsholmen', null, 59.3268, 18.0717),
  ('beau', 2, 5, '15h', 'Fika chez Vete-Katten', 'Fika traditionnel.', null, 'Kungsgatan 55, Stockholm', 59.3347, 18.0601),
  ('beau', 2, 6, '16h', 'Métro artistique', 'T-Centralen, Kungsträdgården, Solna Centrum, Stadion.', 'Reel : T-Centralen bleu et blanc, Solna Centrum rouge, Stadion arc-en-ciel', null, 59.3313, 18.0598),
  ('beau', 2, 7, '17h30', 'Illuminations de Norrmalm', 'Soirée libre : dîner cosy ou rooftop TAK.', null, null, 59.3326, 18.0649),
  ('pluie', 2, 1, null, 'Palais royal (intérieur)', 'Profiter d’une éclaircie pour Stortorget.', null, null, 59.3268, 18.0717),
  ('pluie', 2, 2, null, 'Musée Hallwyl', null, 'Intérieurs historiques', 'Hamngatan 4, Stockholm', 59.3329, 18.0742),
  ('pluie', 2, 3, null, 'Métro artistique', 'T-Centralen, Kungsträdgården, Solna Centrum, Stadion.', 'Reel : enchaînement des stations', null, 59.3313, 18.0598),
  ('pluie', 2, 4, null, 'Bibliothèque municipale d’Asplund', 'Ouverture à vérifier.', 'La rotonde', 'Sveavägen 73, Stockholm', 59.3434, 18.0547),
  ('pluie', 2, 5, null, 'Fika chez Vete-Katten', null, null, 'Kungsgatan 55, Stockholm', 59.3347, 18.0601),
  ('beau', 3, 1, '9h30', 'Djurgården', null, null, null, 59.326, 18.1),
  ('beau', 3, 2, '10h', 'Skansen et son marché de Noël', 'Jusqu’à 13h, déjeuner sur place. À placer sur la journée la plus sèche ; vérifier horaires et billets.', 'Noël scandinave traditionnel', null, 59.3268, 18.1036),
  ('beau', 3, 3, '13h30', 'Strandvägen', 'Retour vers le centre à pied.', 'Quais et façades', null, 59.3337, 18.085),
  ('beau', 3, 4, '15h', 'Spa The Nest', '15h–17h15, réservation à confirmer (disponibilité et tarif).', null, null, null, null),
  ('beau', 3, 5, 'Soirée', 'Rooftop et dîner', null, 'TAK : rooftop et architecture intérieure', 'Brunkebergstorg 4, Stockholm', 59.3322, 18.0657),
  ('pluie', 3, 1, null, 'Musée Vasa', null, 'Mise en scène du navire', null, 59.328, 18.0914),
  ('pluie', 3, 2, null, 'Nordiska museet', null, 'Le grand hall', null, 59.3292, 18.0938),
  ('pluie', 3, 3, null, 'Svenskt Tenn', null, 'Design et décoration suédoise', 'Strandvägen 5, Stockholm', 59.333, 18.08),
  ('pluie', 3, 4, '15h', 'Spa The Nest', 'On le garde même s’il pleut.', null, null, null, null),
  ('beau', 4, 1, '9h15', 'Södermalm et Mariaberget', 'Check-out après le petit-déjeuner.', 'Maisons historiques de Mariaberget', null, 59.3206, 18.059),
  ('beau', 4, 2, '10h', 'Monteliusvägen', null, 'Panorama sur Gamla Stan et l’eau', null, 59.3215, 18.0612),
  ('beau', 4, 3, '11h', 'Croisière hivernale', 'Environ 1h15, horaire à vérifier.', null, 'Strömkajen, Stockholm', 59.329, 18.076),
  ('beau', 4, 4, 'Après-midi', 'Fotografiska', 'Ou dernière balade au centre si le temps le permet.', 'Photographie et vues sur l’eau', null, 59.3178, 18.0855),
  ('beau', 4, 5, 'Fin d’après-midi', 'Bagages et aéroport', 'Vol retour envisagé vers 18h30 : vérifier aéroport, trajet et heure réelle avant de fixer l’après-midi.', null, null, 0, 0),
  ('pluie', 4, 1, null, 'Croisière à l’intérieur chauffé', null, null, 'Strömkajen, Stockholm', 59.329, 18.076),
  ('pluie', 4, 2, null, 'Fotografiska', null, 'Photographie et vues sur l’eau', null, 59.3178, 18.0855),
  ('pluie', 4, 3, null, 'Östermalms Saluhall', null, 'Architecture des halles', null, 59.336, 18.079)
    ) as v(plan, day, position, time, title, note, shot, address, lat, lng);
    update public.destinations set day_titles = '{"1": "Arrivée", "2": "Vieille ville et illuminations", "3": "Noël traditionnel et détente", "4": "Panoramas et bateau"}'::jsonb, notes = 'Dates du voyage : 2026-12-17 au 2026-12-20

Hôtel Hobo, Norrmalm, petit-déjeuner inclus. Lumière naturelle de 8h45 à 14h45 environ : les extérieurs le matin.

À réserver ou vérifier : The Nest (samedi 15h) · Skansen (jour le plus sec) · croisière (horaires et météo) · musées, bibliothèque et rooftop · météo chaque matin. Rien n’est réservé, Icebar exclu.

Idées de contenu : reel du métro artistique, carnet de voyage Noël scandinave, façades et détails architecturaux.' where id = '0366bfdf-a8d6-424c-bc9e-4fe27dc89853';
  end if;
end $$;
