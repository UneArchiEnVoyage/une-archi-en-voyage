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
