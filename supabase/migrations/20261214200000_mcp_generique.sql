-- Connecteur MCP générique : ChatGPT découvre lui-même tout ce que contient l'appli.
-- Idempotent : peut être relancé sans danger. Aucune donnée existante n'est modifiée.

-- 1. Description de la base, lue par le connecteur à chaque appel.
--    Toute table qui a une colonne user_id est automatiquement accessible (sauf les tables techniques).
create or replace function public.mcp_schema() returns jsonb
language sql stable security definer set search_path = public, pg_catalog as $$
  select coalesce(jsonb_agg(t order by t->>'table'), '[]'::jsonb) from (
    select jsonb_build_object(
      'table', c.relname,
      'comment', obj_description(c.oid, 'pg_class'),
      'columns', (
        select jsonb_agg(jsonb_build_object(
          'name', a.attname,
          'type', format_type(a.atttypid, a.atttypmod),
          'nullable', not a.attnotnull,
          'has_default', a.atthasdef,
          'comment', col_description(c.oid, a.attnum)
        ) order by a.attnum)
        from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      ),
      'primary_key', (
        select jsonb_agg(a.attname order by a.attnum)
        from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any (k.conkey)
        where k.conrelid = c.oid and k.contype = 'p'
      ),
      'foreign_keys', (
        select jsonb_agg(jsonb_build_object(
          'column', (select attname from pg_attribute where attrelid = k.conrelid and attnum = k.conkey[1]),
          'table', (select relname from pg_class where oid = k.confrelid),
          'on_delete', k.confdeltype
        ))
        from pg_constraint k where k.conrelid = c.oid and k.contype = 'f' and array_length(k.conkey, 1) = 1
      ),
      'checks', (
        select jsonb_agg(pg_get_constraintdef(k.oid))
        from pg_constraint k where k.conrelid = c.oid and k.contype = 'c'
      )
    ) as t
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'user_id' and not a.attisdropped)
  ) s;
$$;
revoke all on function public.mcp_schema() from public, anon, authenticated;
grant execute on function public.mcp_schema() to service_role;

-- 2. Corbeille : tout ce que ChatGPT supprime y est gardé 30 jours et peut être restauré.
create table if not exists public.mcp_trash (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  lot         uuid not null,
  table_name  text not null,
  rang        int  not null default 0,
  data        jsonb not null,
  deleted_at  timestamptz not null default now()
);
create index if not exists mcp_trash_user on public.mcp_trash (user_id, deleted_at desc);
alter table public.mcp_trash enable row level security;
drop policy if exists "own mcp_trash" on public.mcp_trash;
create policy "own mcp_trash" on public.mcp_trash for select using (user_id = auth.uid());

-- 3. Synchronisation immédiate : toutes les tables de l'appli diffusent leurs changements aux appareils.
do $$
declare r record;
begin
  for r in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'user_id' and not a.attisdropped)
      and c.relname not in ('share_tokens', 'instagram_link', 'mcp_trash')
      and not exists (select 1 from pg_publication_tables p where p.pubname = 'supabase_realtime' and p.schemaname = 'public' and p.tablename = c.relname)
  loop
    execute format('alter publication supabase_realtime add table public.%I', r.relname);
  end loop;
exception when undefined_object then null;
end $$;

-- 4. Descriptions lues par ChatGPT (une nouvelle colonne sans description reste utilisable, mais moins claire).
comment on table public.destinations is 'Destinations de voyage (voyage, escapade, Bretagne secrète).';
comment on column public.destinations.kind is 'Catégorie : voyage, escapade (Escapades & découvertes), bretagne (Bretagne secrète).';
comment on column public.destinations.status is 'a_venir, en_cours ou termine.';
comment on column public.destinations.notes is 'Infos pratiques. Un paragraphe par sujet, « Titre : élément · élément ». Les lignes « Dates du voyage : » et « Département : » sont masquées dans l''appli.';
comment on column public.destinations.day_titles is 'Réglages de la destination : titres des jours de l''itinéraire ({"1": "Arrivée", …}) et ordre des rubriques sous la clé _sections (infos, itin, feed, trier, mood, idees, collabs).';
comment on column public.destinations.cover_url is 'Photo de couverture (adresse https d''une image, ou photo privée de l''appli).';
comment on column public.destinations.maps_list_url is 'Lien vers la liste Google Maps de la destination.';
comment on table public.posts is 'Posts Instagram (grille de 9 par bloc).';
comment on column public.posts.status is 'Avancement : idee, a_preparer, en_creation, pret, programme, publie.';
comment on column public.posts.position is 'Place dans le bloc de 9 (1 à 9).';
comment on column public.posts.photos is 'Photos du carrousel, dans l''ordre (la première est la couverture). Adresses https acceptées.';
comment on table public.blocs is 'Blocs de 9 posts du feed. Un bloc appartient à une destination.';
comment on table public.ideas is 'Idées et inspirations de contenu.';
comment on table public.collabs is 'Collaborations (hôtels, restaurants, offices de tourisme…).';
comment on table public.places is 'Lieux de la carte.';
comment on table public.mood_photos is 'Mood board d''une destination (ambiances, matières, couleurs).';
comment on table public.vrac_photos is 'Rubrique « À trier » d''une destination : photos à glisser ensuite derrière la couverture d''un post.';
comment on table public.itinerary_stops is 'Étapes de l''itinéraire d''une destination, jour par jour.';
comment on column public.itinerary_stops.plan is 'beau (itinéraire possible par beau temps), pluie (plan B) ou reel (ce qui a vraiment été fait).';
comment on column public.itinerary_stops.day is 'Numéro du jour (1 = premier jour du voyage).';
comment on column public.itinerary_stops.position is 'Ordre dans la journée.';
comment on column public.itinerary_stops.time is 'Heure ou moment (ex. 9h30, Soirée).';
comment on column public.itinerary_stops.shot is 'Idée de prise de vue.';
comment on column public.itinerary_stops.done is 'Étape faite (pour beau et pluie).';
comment on column public.itinerary_stops.source_id is 'Pour une étape « reel » : l''étape d''origine.';
comment on column public.itinerary_stops.lat is 'Latitude (laisser vide : l''appli la trouve seule à partir du lieu ou de l''adresse).';
