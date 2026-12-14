-- Numérotation automatique des publications : « Bloc 1 – Post 1 », « Bloc 1 – Post 2 »…
-- Calculée par la base, donc toujours juste, que le déplacement vienne de l'appli, d'un autre appareil ou de ChatGPT.
-- Même règle que la grille de l'appli : bloc n = n-ième bloc de la destination (ordre de création) ;
-- post m = case de la grille dans le sens de lecture (1 en haut à gauche … 9 en bas à droite), comme les numéros
-- affichés sur les cases vides ; la case m correspond à la position 10 − m (le post 9 est publié en premier).
-- Le titre personnalisé (posts.title) reste un champ distinct, jamais écrasé.

alter table public.posts add column if not exists slot_label text;
comment on column public.posts.slot_label is 'Numérotation automatique « Bloc N – Post M », calculée par la base selon la position réelle dans le feed (lecture seule).';
comment on column public.posts.title is 'Titre personnalisé facultatif (distinct de la numérotation automatique slot_label).';

create or replace function public.renumber_destination(dest uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  b record; p record; n int := 0; taken bool[]; placed uuid[]; slot int; d int; lbl text;
begin
  for b in select id from public.blocs where destination_id = dest order by created_at, id loop
    n := n + 1;
    taken := array_fill(false, array[9]);
    placed := '{}';
    -- 1. Posts placés sur une case précise (1 à 9) ; en cas de doublon, le premier garde la case
    for p in select id, position from public.posts where bloc_id = b.id order by position desc, created_at, id loop
      if p.position = trunc(p.position) and p.position between 1 and 9 and not taken[p.position::int] then
        taken[p.position::int] := true;
        placed := placed || p.id;
        lbl := format('Bloc %s – Post %s', n, 10 - p.position::int);
        update public.posts set slot_label = lbl where id = p.id and slot_label is distinct from lbl;
      end if;
    end loop;
    -- 2. Les autres prennent les cases libres, de 9 vers 1 (comme la grille de l'appli)
    for p in select id from public.posts where bloc_id = b.id and not (id = any (placed)) order by position desc, created_at, id loop
      slot := null;
      for d in reverse 9..1 loop
        if not taken[d] then slot := d; exit; end if;
      end loop;
      if slot is null then lbl := format('Bloc %s – hors grille', n);
      else taken[slot] := true; lbl := format('Bloc %s – Post %s', n, 10 - slot);
      end if;
      update public.posts set slot_label = lbl where id = p.id and slot_label is distinct from lbl;
    end loop;
  end loop;
  -- Posts sans bloc : pas de numéro
  update public.posts set slot_label = null
  where destination_id = dest and slot_label is not null and (bloc_id is null or not exists (select 1 from public.blocs where id = posts.bloc_id));
end $$;

create or replace function public.trg_renumber_posts() returns trigger
language plpgsql security definer set search_path = public as $$
declare dests uuid[] := '{}';
begin
  if tg_table_name = 'posts' then
    if tg_op in ('INSERT', 'UPDATE') then
      dests := dests || new.destination_id || (select destination_id from public.blocs where id = new.bloc_id);
    end if;
    if tg_op in ('UPDATE', 'DELETE') then
      dests := dests || old.destination_id || (select destination_id from public.blocs where id = old.bloc_id);
    end if;
  else
    if tg_op in ('INSERT', 'UPDATE') then dests := dests || new.destination_id; end if;
    if tg_op in ('UPDATE', 'DELETE') then dests := dests || old.destination_id; end if;
  end if;
  perform public.renumber_destination(x) from (select distinct unnest(dests) as x) s where x is not null;
  return null;
end $$;

drop trigger if exists posts_renumber on public.posts;
create trigger posts_renumber after insert or delete or update of position, bloc_id, destination_id on public.posts
  for each row execute function public.trg_renumber_posts();
drop trigger if exists blocs_renumber on public.blocs;
create trigger blocs_renumber after insert or delete or update of destination_id, created_at on public.blocs
  for each row execute function public.trg_renumber_posts();

-- Anciens titres qui n'étaient qu'une numérotation manuelle (« Post 3 », « Bloc 1 – Post 3 ») : la numérotation automatique les remplace
update public.posts set title = null
where title ~* '^\s*(bloc\s*\d+\s*[-–—·:,]?\s*)?(post|publication)\s*(n°\s*)?\d+\s*$';

-- Numérotation de toutes les publications existantes
select public.renumber_destination(id) from public.destinations;
