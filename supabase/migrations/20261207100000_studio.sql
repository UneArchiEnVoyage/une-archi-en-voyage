-- Une archi en voyage — studio Instagram : destinations, posts, idées, collaborations

create table if not exists public.destinations (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name          text not null,
  country       text,
  kind          text not null default 'voyage' check (kind in ('voyage', 'escapade', 'bretagne')),
  status        text not null default 'a_venir' check (status in ('a_venir', 'en_cours', 'termine')),
  cover_url     text,
  maps_list_url text,
  notes         text,
  created_at    timestamptz not null default now()
);

create table if not exists public.posts (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  destination_id uuid references public.destinations(id) on delete set null,
  title          text,
  caption        text,
  rubrique       text,
  format         text not null default 'carrousel' check (format in ('photo', 'carrousel', 'reel', 'story')),
  status         text not null default 'a_preparer' check (status in ('a_preparer', 'en_creation', 'pret', 'publie')),
  scheduled_at   timestamptz,
  position       double precision not null default extract(epoch from now()),
  photos         jsonb not null default '[]'::jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table if not exists public.ideas (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  destination_id uuid references public.destinations(id) on delete set null,
  text           text not null,
  detail         text,
  rubrique       text,
  format         text,
  source_url     text,
  created_at     timestamptz not null default now()
);

create table if not exists public.collabs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  destination_id uuid references public.destinations(id) on delete set null,
  partner        text not null,
  kind           text not null default 'hotel' check (kind in ('hotel', 'restaurant', 'activite', 'autre')),
  date           date,
  deliverable    text,
  status         text not null default 'en_discussion' check (status in ('en_discussion', 'confirme', 'livre')),
  notes          text,
  created_at     timestamptz not null default now()
);

create trigger posts_touch before update on public.posts
  for each row execute function public.touch_updated_at();

do $$
declare t text;
begin
  foreach t in array array['destinations', 'posts', 'ideas', 'collabs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "own %s" on public.%I for all using (user_id = auth.uid()) with check (user_id = auth.uid())', t, t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('alter publication supabase_realtime add table public.%I', t);
  end loop;
end $$;

-- Lieux : rattachement possible à une destination
alter table public.places add column if not exists destination_id uuid references public.destinations(id) on delete set null;

-- Droits complets sur les tables existantes (suppression comprise)
grant select, insert, update, delete on public.places, public.shares, public.suggestions, public.share_tokens to authenticated;
