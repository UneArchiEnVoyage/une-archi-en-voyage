-- Blocs de 9 publications, 6 statuts, lien Canva.
-- Ne supprime ni ne modifie aucune donnée existante : ajoute seulement des colonnes et une table.

create table if not exists public.blocs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  destination_id uuid references public.destinations(id) on delete set null,
  name           text not null,
  position       double precision not null default extract(epoch from now()),
  created_at     timestamptz not null default now()
);

alter table public.blocs enable row level security;
drop policy if exists "own blocs" on public.blocs;
create policy "own blocs" on public.blocs for all using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.blocs to authenticated;
do $$ begin
  alter publication supabase_realtime add table public.blocs;
exception when duplicate_object then null; end $$;

alter table public.posts add column if not exists bloc_id uuid references public.blocs(id) on delete set null;
alter table public.posts add column if not exists canva_url text;

-- 6 statuts : idée, à créer, en cours, prêt, programmé, publié (les anciens restent valables)
alter table public.posts drop constraint if exists posts_status_check;
alter table public.posts add constraint posts_status_check
  check (status in ('idee', 'a_preparer', 'en_creation', 'pret', 'programme', 'publie'));
