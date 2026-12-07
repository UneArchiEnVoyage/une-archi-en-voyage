-- Destinations : département (Bretagne), dates du voyage, hémisphère (facultatif).
-- Ajoute des colonnes et les remplit à partir des notes existantes.
-- Ne supprime rien et ne modifie ni les notes, ni les posts, ni les blocs.

alter table public.destinations add column if not exists department text;
alter table public.destinations add column if not exists start_date date;
alter table public.destinations add column if not exists end_date date;
alter table public.destinations add column if not exists hemisphere text;

alter table public.destinations drop constraint if exists destinations_department_check;
alter table public.destinations add constraint destinations_department_check
  check (department is null or department in ('Ille-et-Vilaine', 'Côtes-d’Armor', 'Finistère', 'Morbihan'));
alter table public.destinations drop constraint if exists destinations_hemisphere_check;
alter table public.destinations add constraint destinations_hemisphere_check
  check (hemisphere is null or hemisphere in ('nord', 'sud'));

-- « Département : Morbihan » → department
update public.destinations d
set department = v.dep
from (
  select id,
         case
           when notes ~* 'ille[- ]et[- ]vilaine' then 'Ille-et-Vilaine'
           when notes ~* 'c[ôo]tes[- ]d.?armor' then 'Côtes-d’Armor'
           when notes ~* 'finist[èe]re' then 'Finistère'
           when notes ~* 'morbihan' then 'Morbihan'
         end as dep
  from public.destinations
  where notes ~* 'd[ée]partement\s*:'
) v
where d.id = v.id and d.department is null and v.dep is not null;

-- « Dates du voyage : 2023-12-01 au 2023-12-05 » → start_date / end_date
update public.destinations
set start_date = (regexp_match(notes, '(\d{4}-\d{2}-\d{2})\s*au\s*(\d{4}-\d{2}-\d{2})'))[1]::date,
    end_date   = (regexp_match(notes, '(\d{4}-\d{2}-\d{2})\s*au\s*(\d{4}-\d{2}-\d{2})'))[2]::date
where start_date is null
  and notes ~ '\d{4}-\d{2}-\d{2}\s*au\s*\d{4}-\d{2}-\d{2}';
