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
