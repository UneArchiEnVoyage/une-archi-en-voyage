-- Une archi en voyage — schéma initial (prototype)
-- Toutes les tables sont privées : chaque ligne appartient à un utilisateur (user_id)
-- et les règles RLS empêchent tout accès aux lignes d'un autre compte.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Lieux enregistrés
-- ---------------------------------------------------------------------------
create table public.places (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name            text not null,
  category        text not null default 'autre',
  status          text not null default 'a_decouvrir'
                  check (status in ('a_decouvrir', 'a_visiter', 'visite')),
  lat             double precision,
  lng             double precision,
  address         text,
  city            text,
  region          text,          -- région / état
  department      text,          -- département / comté
  country         text,
  country_code    text,
  continent       text,
  destination     text,          -- regroupement libre (ex. « Lisbonne », « Bretagne secrète »)
  photo_url       text,
  photo_credit    text,
  notes           text,
  source_url      text,          -- lien de la publication d'origine
  source_platform text,          -- tiktok | instagram | google_maps | manuel | autre
  osm_id          text,
  website         text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index places_user_idx on public.places (user_id);

-- ---------------------------------------------------------------------------
-- Liens partagés (une ligne par partage depuis le Raccourci, Android ou l'appli)
-- ---------------------------------------------------------------------------
create table public.shares (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  url         text not null,
  platform    text,
  status      text not null default 'en_attente'
              check (status in ('en_attente', 'en_cours', 'termine', 'erreur')),
  caption     text,
  error       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index shares_user_idx on public.shares (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Lieux proposés par l'IA, en attente de validation
-- ---------------------------------------------------------------------------
create table public.suggestions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  share_id      uuid references public.shares(id) on delete cascade,
  name          text not null,
  category      text not null default 'autre',
  lat           double precision,
  lng           double precision,
  address       text,
  city          text,
  region        text,
  department    text,
  country       text,
  country_code  text,
  continent     text,
  photo_url     text,
  photo_credit  text,
  osm_id        text,
  website       text,
  evidence      text,          -- pourquoi l'IA pense que ce lieu est dans la vidéo
  precision     text,          -- exact | ville | inconnu
  duplicate_of  uuid references public.places(id) on delete set null,
  status        text not null default 'a_valider'
                check (status in ('a_valider', 'accepte', 'refuse')),
  created_at    timestamptz not null default now()
);
create index suggestions_user_idx on public.suggestions (user_id, status);

-- ---------------------------------------------------------------------------
-- Jeton personnel utilisé par le Raccourci Apple (un par compte)
-- ---------------------------------------------------------------------------
create table public.share_tokens (
  user_id    uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  token      text not null unique default encode(extensions.gen_random_bytes(24), 'hex'),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Mise à jour automatique de updated_at
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

create trigger places_touch before update on public.places
  for each row execute function public.touch_updated_at();
create trigger shares_touch before update on public.shares
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Sécurité : chaque utilisateur ne voit et ne modifie que ses lignes
-- ---------------------------------------------------------------------------
alter table public.places       enable row level security;
alter table public.shares       enable row level security;
alter table public.suggestions  enable row level security;
alter table public.share_tokens enable row level security;

create policy "own places" on public.places
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own shares" on public.shares
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own suggestions select" on public.suggestions
  for select using (user_id = auth.uid());
create policy "own suggestions update" on public.suggestions
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own suggestions delete" on public.suggestions
  for delete using (user_id = auth.uid());
create policy "own token" on public.share_tokens
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Régénérer son jeton (si le Raccourci a été partagé par erreur)
create or replace function public.regenerate_share_token() returns text
language plpgsql security definer set search_path = public as $$
declare t text;
begin
  insert into share_tokens (user_id) values (auth.uid())
  on conflict (user_id) do update set token = encode(extensions.gen_random_bytes(24), 'hex')
  returning token into t;
  return t;
end $$;
revoke all on function public.regenerate_share_token() from public, anon;
grant execute on function public.regenerate_share_token() to authenticated;

-- ---------------------------------------------------------------------------
-- Synchronisation en temps réel entre appareils
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table public.places;
alter publication supabase_realtime add table public.shares;
alter publication supabase_realtime add table public.suggestions;

-- ---------------------------------------------------------------------------
-- Photos : lecture publique (adresses imprévisibles), écriture dans son dossier
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('photos', 'photos', true)
on conflict (id) do nothing;

create policy "upload own photos" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "update own photos" on storage.objects
  for update to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "delete own photos" on storage.objects
  for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
