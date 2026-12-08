-- Inspirations Instagram / TikTok : une photo (couverture) pour chaque idée.
-- Ajoute seulement une colonne ; ne modifie aucune donnée.
alter table public.ideas add column if not exists photo text;
