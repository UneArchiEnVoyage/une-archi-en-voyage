-- Préparation complète des voyages : mood board par catégories, programme enrichi, budget, réservations et documents,
-- lieux partagés entre rubriques. Idempotent ; aucune donnée existante n'est modifiée ni supprimée.

-- ═════ 1. Mood board ═════
create table if not exists public.mood_categories (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name       text not null,
  position   double precision not null default 0,
  created_at timestamptz not null default now()
);
comment on table public.mood_categories is 'Catégories du mood board (communes à toutes les destinations), dans l''ordre d''affichage.';

-- Catégories proposées, créées une fois pour chaque compte qui n'en a pas encore
insert into public.mood_categories (user_id, name, position)
select u.user_id, c.name, c.pos
from (select distinct user_id from public.destinations) u
cross join (values ('Architecture', 1), ('Points de vue et panoramas', 2), ('Photos de couple', 3),
                   ('Ambiances et détails', 4), ('Vidéos et reels', 5), ('Illustrations et dessins', 6)) as c(name, pos)
where not exists (select 1 from public.mood_categories m where m.user_id = u.user_id);

alter table public.mood_photos add column if not exists title       text;
alter table public.mood_photos add column if not exists category_id uuid references public.mood_categories(id) on delete set null;
alter table public.mood_photos add column if not exists photos      jsonb not null default '[]'::jsonb;
alter table public.mood_photos add column if not exists place_name  text;
alter table public.mood_photos add column if not exists address     text;
alter table public.mood_photos add column if not exists lat         double precision;
alter table public.mood_photos add column if not exists lng         double precision;
alter table public.mood_photos add column if not exists source_url  text;
alter table public.mood_photos add column if not exists credit      text;
alter table public.mood_photos add column if not exists shot        text;
alter table public.mood_photos add column if not exists angle       text;
alter table public.mood_photos add column if not exists best_time   text;
alter table public.mood_photos add column if not exists weather     text;
alter table public.mood_photos add column if not exists stop_id     uuid references public.itinerary_stops(id) on delete set null;
alter table public.mood_photos add column if not exists place_id    uuid references public.places(id) on delete set null;
alter table public.mood_photos add column if not exists position    double precision;
comment on column public.mood_photos.ref is 'Photo principale de l''inspiration.';
comment on column public.mood_photos.photos is 'Photos de référence supplémentaires (adresses https acceptées).';
comment on column public.mood_photos.caption is 'Description libre.';
comment on column public.mood_photos.shot is 'Idée de prise de vue.';
comment on column public.mood_photos.angle is 'Angle et composition photographique.';
comment on column public.mood_photos.best_time is 'Moment idéal de la journée.';
comment on column public.mood_photos.weather is 'Conditions météo idéales.';
comment on column public.mood_photos.credit is 'Crédit photographique.';
comment on column public.mood_photos.source_url is 'Lien vers la source originale.';
comment on column public.mood_photos.stop_id is 'Étape du programme de voyage liée.';
comment on column public.mood_photos.place_id is 'Lieu partagé lié (rubrique lieux).';

-- ═════ 4. Réservations (avant le programme et le budget qui y font référence) ═════
create table if not exists public.reservations (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  destination_id uuid not null references public.destinations(id) on delete cascade,
  type           text not null default 'autre' check (type in ('vol', 'hebergement', 'train', 'voiture', 'activite', 'restaurant', 'autre')),
  name           text not null,
  start_at       timestamptz,
  end_at         timestamptz,
  address        text,
  lat            double precision,
  lng            double precision,
  reference      text,
  amount         numeric,
  currency       text not null default 'EUR',
  status         text not null default 'a_reserver' check (status in ('a_reserver', 'reservee', 'annulee')),
  payment        text not null default 'a_payer' check (payment in ('a_payer', 'acompte', 'paye')),
  url            text,
  documents      jsonb not null default '[]'::jsonb,
  note           text,
  place_id       uuid references public.places(id) on delete set null,
  created_at     timestamptz not null default now()
);
create index if not exists reservations_dest on public.reservations (destination_id, start_at);
comment on table public.reservations is 'Réservations d''un voyage (vols, hébergements, trains, voiture, activités, restaurants…).';
comment on column public.reservations.type is 'vol, hebergement, train, voiture, activite, restaurant ou autre.';
comment on column public.reservations.reference is 'Numéro de réservation.';
comment on column public.reservations.status is 'a_reserver, reservee ou annulee.';
comment on column public.reservations.payment is 'Paiement : a_payer, acompte ou paye.';
comment on column public.reservations.documents is 'Billets, PDF, QR codes : fichiers privés, jamais transmis (seuls leurs noms le sont).';
comment on column public.reservations.amount is 'Montant total dans la devise indiquée. Pour le compter dans le budget, créer une ligne de budget liée (reservation_id).';

-- ═════ 2. Programme enrichi ═════
alter table public.itinerary_stops add column if not exists photos         jsonb not null default '[]'::jsonb;
alter table public.itinerary_stops add column if not exists category       text;
alter table public.itinerary_stops add column if not exists duration       text;
alter table public.itinerary_stops add column if not exists price          numeric;
alter table public.itinerary_stops add column if not exists currency       text not null default 'EUR';
alter table public.itinerary_stops add column if not exists opening_hours  text;
alter table public.itinerary_stops add column if not exists website        text;
alter table public.itinerary_stops add column if not exists booking_url    text;
alter table public.itinerary_stops add column if not exists booking_status text;
alter table public.itinerary_stops add column if not exists travel         text;
alter table public.itinerary_stops add column if not exists reservation_id uuid references public.reservations(id) on delete set null;
alter table public.itinerary_stops add column if not exists place_id       uuid references public.places(id) on delete set null;
do $$ begin
  alter table public.itinerary_stops add constraint itinerary_stops_booking_status_check check (booking_status in ('a_reserver', 'reservee', 'annulee', 'inutile'));
exception when duplicate_object then null; end $$;
comment on column public.itinerary_stops.photos is 'Photos du lieu (adresses https acceptées) ; la photo principale est « photo ».';
comment on column public.itinerary_stops.category is 'Catégorie de l''activité (Musée, Balade, Café, Restaurant, Point de vue, Shopping, Transport…).';
comment on column public.itinerary_stops.duration is 'Durée estimée de la visite (ex. 1h30).';
comment on column public.itinerary_stops.price is 'Tarif par personne, dans la devise indiquée.';
comment on column public.itinerary_stops.opening_hours is 'Horaires d''ouverture.';
comment on column public.itinerary_stops.website is 'Site officiel.';
comment on column public.itinerary_stops.booking_url is 'Lien de réservation.';
comment on column public.itinerary_stops.booking_status is 'a_reserver, reservee, annulee ou inutile (pas de réservation nécessaire).';
comment on column public.itinerary_stops.travel is 'Temps et moyen de déplacement vers l''étape suivante (ex. 10 min à pied).';
comment on column public.itinerary_stops.reservation_id is 'Réservation liée.';
comment on column public.itinerary_stops.place_id is 'Lieu partagé lié (rubrique lieux).';

alter table public.reservations add column if not exists stop_id uuid references public.itinerary_stops(id) on delete set null;
comment on column public.reservations.stop_id is 'Étape du programme liée.';

-- ═════ 3. Budget ═════
create table if not exists public.budget_categories (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name       text not null,
  position   double precision not null default 0,
  created_at timestamptz not null default now()
);
comment on table public.budget_categories is 'Catégories de dépenses (communes à tous les voyages), dans l''ordre d''affichage.';
insert into public.budget_categories (user_id, name, position)
select u.user_id, c.name, c.pos
from (select distinct user_id from public.destinations) u
cross join (values ('Vols', 1), ('Hébergement', 2), ('Transports', 3), ('Restaurants et cafés', 4),
                   ('Activités et visites', 5), ('Shopping', 6), ('Autres dépenses', 7)) as c(name, pos)
where not exists (select 1 from public.budget_categories b where b.user_id = u.user_id);

create table if not exists public.budget_lines (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  destination_id uuid not null references public.destinations(id) on delete cascade,
  category_id    uuid references public.budget_categories(id) on delete set null,
  label          text not null,
  kind           text not null default 'prevu' check (kind in ('prevu', 'reel')),
  amount         numeric not null default 0,
  currency       text not null default 'EUR',
  rate           numeric not null default 1,
  shared         boolean not null default true,
  person         text,
  date           date,
  reservation_id uuid references public.reservations(id) on delete set null,
  stop_id        uuid references public.itinerary_stops(id) on delete set null,
  note           text,
  created_at     timestamptz not null default now()
);
create index if not exists budget_lines_dest on public.budget_lines (destination_id, kind);
-- Pas de double comptage : une réservation ou une étape ne compte qu'une fois par colonne (prévu / réel)
create unique index if not exists budget_lines_resa_once on public.budget_lines (reservation_id, kind) where reservation_id is not null;
create unique index if not exists budget_lines_stop_once on public.budget_lines (stop_id, kind) where stop_id is not null;
comment on table public.budget_lines is 'Lignes du budget d''un voyage : prévisionnel (prevu) ou dépense réelle (reel).';
comment on column public.budget_lines.amount is 'Montant total dans la devise de la ligne.';
comment on column public.budget_lines.rate is 'Taux de conversion vers l''euro (1 pour EUR ; ex. 0.087 pour SEK). Montant en euros = amount × rate.';
comment on column public.budget_lines.shared is 'true : dépense commune partagée entre les voyageurs ; false : dépense individuelle de « person ».';
comment on column public.budget_lines.person is 'Voyageur concerné par une dépense individuelle.';
comment on column public.budget_lines.reservation_id is 'Réservation liée (une seule ligne par réservation et par colonne, pour éviter les doublons).';
comment on column public.budget_lines.stop_id is 'Étape du programme liée (une seule ligne par étape et par colonne).';

alter table public.destinations add column if not exists travelers int not null default 2;
alter table public.destinations add column if not exists rates jsonb not null default '{}'::jsonb;
comment on column public.destinations.travelers is 'Nombre de voyageurs (pour le budget par personne).';
comment on column public.destinations.rates is 'Taux de conversion vers l''euro par devise pour ce voyage, ex. {"SEK": 0.087}.';

-- ═════ Accès, sécurité, synchronisation ═════
do $$
declare t text;
begin
  foreach t in array array['mood_categories', 'reservations', 'budget_categories', 'budget_lines'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own %s" on public.%I', t, t);
    execute format('create policy "own %s" on public.%I for all using (user_id = auth.uid()) with check (user_id = auth.uid())', t, t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null; when undefined_object then null;
    end;
  end loop;
end $$;
