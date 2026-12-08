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
