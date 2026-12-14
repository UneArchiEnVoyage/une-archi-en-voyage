-- Programme : scénario météo d'une activité, choisi à la main si besoin (sinon déduit automatiquement).
alter table public.itinerary_stops add column if not exists meteo text check (meteo in ('beau', 'pluie', 'tous'));
comment on column public.itinerary_stops.meteo is 'Scénario de l''activité dans la vue « Tout » : beau (seulement s''il fait beau), pluie (alternative en cas de pluie), tous (quel que soit le temps). Vide = automatique : une activité n''est « beau temps » ou « alternative pluie » que si l''autre programme prévoit autre chose au même horaire ; sinon « tous temps ».';
