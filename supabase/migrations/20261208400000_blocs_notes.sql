-- Notes / description de chaque bloc (l'idée, l'ambiance, le fil conducteur). Ajoute seulement une colonne.
alter table public.blocs add column if not exists notes text;
