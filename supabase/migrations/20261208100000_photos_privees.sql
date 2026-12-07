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
