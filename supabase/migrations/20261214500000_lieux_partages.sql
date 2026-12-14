-- Lieux partagés entre rubriques : une étape du programme, une inspiration du mood board et une réservation
-- peuvent pointer vers le même lieu (rubrique lieux / carte). Le lieu fait foi : si son nom, son adresse ou sa
-- position changent, toutes les fiches liées se mettent à jour. Idempotent, aucune donnée supprimée.

create or replace function public.propagate_place() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.address is distinct from old.address or new.lat is distinct from old.lat or new.lng is distinct from old.lng then
    update public.itinerary_stops set address = new.address, lat = new.lat, lng = new.lng where place_id = new.id;
    update public.reservations    set address = new.address, lat = new.lat, lng = new.lng where place_id = new.id;
    update public.mood_photos     set address = new.address, lat = new.lat, lng = new.lng where place_id = new.id;
  end if;
  if new.name is distinct from old.name then
    update public.mood_photos set place_name = new.name where place_id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists places_propagate on public.places;
create trigger places_propagate after update of name, address, lat, lng on public.places
  for each row execute function public.propagate_place();

-- « J'y suis allée » : une étape vécue rend le lieu lié « Déjà visité » sur la carte
create or replace function public.place_visited() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.plan = 'reel' and new.place_id is not null then
    update public.places set status = 'visite' where id = new.place_id and status <> 'visite';
  end if;
  return null;
end $$;
drop trigger if exists stops_place_visited on public.itinerary_stops;
create trigger stops_place_visited after insert or update of plan, place_id on public.itinerary_stops
  for each row execute function public.place_visited();

comment on table public.places is 'Lieux de la carte, partagés entre rubriques : itineraire, mood_board et reservations s''y relient par place_id (adresse et position synchronisées depuis le lieu).';
