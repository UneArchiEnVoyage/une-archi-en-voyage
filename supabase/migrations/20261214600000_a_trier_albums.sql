-- « À trier » : pré-tri par albums (un album par bloc, ex. Bloc 1 Jour, Bloc 2 Nuit) et ordre choisi à la main.
-- Idempotent ; aucune photo n'est modifiée.
alter table public.vrac_photos add column if not exists bloc_id  uuid references public.blocs(id) on delete set null;
alter table public.vrac_photos add column if not exists position double precision;
comment on column public.vrac_photos.bloc_id is 'Album de pré-tri : bloc auquel la photo est destinée (vide = non classée).';
comment on column public.vrac_photos.position is 'Ordre choisi à la main dans « À trier » (photos d''un même lieu côte à côte).';
create index if not exists vrac_photos_order on public.vrac_photos (destination_id, position);
