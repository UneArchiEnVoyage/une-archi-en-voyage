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
