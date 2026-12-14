-- Atelier « À trier » : une photo envoyée dans un post n'est plus effacée d'« À trier », elle y est seulement
-- masquée (post_id). Si on la retire du post, elle revient exactement à sa place (même section, mêmes voisines).
-- Idempotent ; aucune donnée existante n'est modifiée.

alter table public.vrac_photos add column if not exists post_id uuid references public.posts(id) on delete set null;
alter table public.vrac_photos add column if not exists taken_at timestamptz;
create index if not exists vrac_photos_post on public.vrac_photos (post_id);
comment on column public.vrac_photos.post_id is 'Post dans lequel la photo a été placée (couverture ou carrousel). Tant qu''il est rempli, la photo est masquée dans « À trier » mais garde sa section (bloc_id) et sa place (position) : la retirer du post (post_id vide) la remet exactement où elle était. Si le post est supprimé, la photo réapparaît d''elle-même.';
comment on column public.vrac_photos.taken_at is 'Date de prise de vue lue dans la photo (EXIF) : sert à rappeler jusqu''où l''importation était arrivée dans la photothèque.';

alter table public.destinations add column if not exists trier_fermees jsonb not null default '[]'::jsonb;
comment on column public.destinations.trier_fermees is 'Sections d''« À trier » repliées pour cette destination : liste d''identifiants de blocs, et "none" pour « Non classées ».';
