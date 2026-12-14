-- Mood board : plusieurs catégories par inspiration, mosaïque personnalisable, idées vidéo / reel, lieux associés.
-- Idempotent ; les catégories déjà renseignées (category_id) sont reprises dans category_ids, rien n'est perdu.

alter table public.mood_photos add column if not exists category_ids uuid[] not null default '{}';
update public.mood_photos set category_ids = array[category_id]
  where category_id is not null and (category_ids is null or category_ids = '{}');
alter table public.mood_photos add column if not exists tile_size    text check (tile_size in ('s', 'm', 'l', 'xl'));
alter table public.mood_photos add column if not exists frame        text check (frame in ('carre', 'portrait', 'paysage'));
alter table public.mood_photos add column if not exists focal_x      real not null default 0.5;
alter table public.mood_photos add column if not exists focal_y      real not null default 0.5;
alter table public.mood_photos add column if not exists framing      text;
alter table public.mood_photos add column if not exists video_idea   text;
alter table public.mood_photos add column if not exists movement     text;
alter table public.mood_photos add column if not exists reel_concept text;
alter table public.mood_photos add column if not exists lieux        jsonb not null default '[]'::jsonb;
alter table public.mood_photos add column if not exists notes        text;

comment on column public.mood_photos.category_ids is 'Catégories de l''inspiration (plusieurs possibles) : identifiants de categories_mood_board. category_id garde la première, pour compatibilité.';
comment on column public.mood_photos.tile_size is 'Taille de la vignette dans la mosaïque : s petite, m moyenne, l grande, xl pleine largeur ; vide = automatique.';
comment on column public.mood_photos.frame is 'Cadre de la vignette dans la mosaïque (carre, portrait, paysage), indépendant du format de la photo ; vide = automatique. La photo entière reste visible dans la fiche.';
comment on column public.mood_photos.focal_x is 'Point focal horizontal du recadrage de la vignette (0 = gauche, 1 = droite).';
comment on column public.mood_photos.focal_y is 'Point focal vertical du recadrage de la vignette (0 = haut, 1 = bas).';
comment on column public.mood_photos.framing is 'Indications de cadrage pour la photo.';
comment on column public.mood_photos.video_idea is 'Idée de plan vidéo.';
comment on column public.mood_photos.movement is 'Indications de mouvement de caméra.';
comment on column public.mood_photos.reel_concept is 'Concept de reel éventuel (peut regrouper plusieurs lieux, listés dans lieux).';
comment on column public.mood_photos.lieux is 'Lieux associés, liste de noms (ex. plusieurs stations de métro pour un même reel).';
comment on column public.mood_photos.notes is 'Notes complémentaires.';
comment on column public.mood_photos.position is 'Ordre dans la mosaïque (plus petit = en premier) ; vide = les plus récentes d''abord.';
