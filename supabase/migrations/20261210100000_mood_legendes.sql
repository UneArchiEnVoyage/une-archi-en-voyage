-- Légende libre sur chaque photo du mood board (lieu, idée…). Ajout seul : aucune donnée touchée.
alter table public.mood_photos add column if not exists caption text;
