-- Liaison avec le compte Instagram (jeton d'accès Meta).
-- Aucune règle d'accès pour l'appli : seul le serveur (fonction « instagram ») peut lire ou écrire le jeton.
create table if not exists public.instagram_link (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  token       text not null,
  ig_user_id  text,
  username    text,
  expires_at  timestamptz,
  refreshed_at timestamptz not null default now(),
  created_at  timestamptz not null default now()
);
alter table public.instagram_link enable row level security;
revoke all on public.instagram_link from anon, authenticated;
