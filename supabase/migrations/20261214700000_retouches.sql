-- Retouche non destructive : l'original est toujours conservé, les réglages sont mémorisés (on peut rouvrir,
-- ajuster, ou restaurer l'original), et des presets personnels peuvent être appliqués à plusieurs photos.
-- Idempotent ; aucune photo existante n'est modifiée.

create table if not exists public.photo_edits (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  original_ref text not null,
  current_ref  text not null,
  settings     jsonb not null default '{}'::jsonb,
  updated_at   timestamptz not null default now(),
  created_at   timestamptz not null default now()
);
create unique index if not exists photo_edits_current on public.photo_edits (user_id, current_ref);
comment on table public.photo_edits is 'Retouches : pour chaque photo retouchée, la photo d''origine (original_ref, toujours conservée), la version affichée (current_ref) et les réglages appliqués.';
comment on column public.photo_edits.settings is 'Réglages : exposure, brightness, contrast, highlights, shadows, whites, blacks, saturation, vibrance, temperature, tint, sharpness, vertical, horizontal, rotate, rot90, format, crop {x,y,w,h} (−100 à 100 sauf crop en 0–1).';

create table if not exists public.photo_presets (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name       text not null,
  settings   jsonb not null default '{}'::jsonb,
  position   double precision not null default 0,
  created_at timestamptz not null default now()
);
comment on table public.photo_presets is 'Presets de retouche personnels (réglages favoris réutilisables sur plusieurs photos).';

do $$
declare t text;
begin
  foreach t in array array['photo_edits', 'photo_presets'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own %s" on public.%I', t, t);
    execute format('create policy "own %s" on public.%I for all using (user_id = auth.uid()) with check (user_id = auth.uid())', t, t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    begin execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; when undefined_object then null; end;
  end loop;
end $$;
