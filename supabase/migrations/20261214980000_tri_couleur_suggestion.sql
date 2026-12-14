-- Tri des photos « Non classées » : point couleur, commentaire et carrousel suggéré (idempotent)

alter table public.vrac_photos add column if not exists couleur_tri text
  check (couleur_tri in ('vert', 'orange', 'rouge'));
comment on column public.vrac_photos.couleur_tri is 'Point de tri de la photo : vert = à conserver, orange = à revoir, rouge = à écarter (vide = pas encore analysée). Aucune suppression automatique.';

alter table public.vrac_photos add column if not exists commentaire_tri text;
comment on column public.vrac_photos.commentaire_tri is 'Commentaire facultatif de tri sur la photo (ex. « plutôt pour la fin du carrousel »).';

alter table public.vrac_photos add column if not exists post_suggere_id uuid references public.posts(id) on delete set null;
comment on column public.vrac_photos.post_suggere_id is 'Carrousel (post) suggéré pour cette photo. Une suggestion validée place la photo dans ce carrousel (post_id) ; elle n''est jamais appliquée automatiquement.';
