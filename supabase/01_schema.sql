-- Deadwax · databaseschema
-- Plakken in Supabase: SQL Editor › New query › Run.
-- Veilig om nogmaals te draaien: bestaande tabellen en rijen blijven staan.

-- ───────────────────────────── Hoofdgenres (vaste lijst van 15)
create table if not exists public.main_genres (
  id    smallint primary key,
  name  text not null unique,
  sort  smallint not null
);

insert into public.main_genres (id, name, sort) values
  (1,'Pop',1),(2,'Rock',2),(3,'Metal',3),(4,'Punk',4),(5,'Hip hop',5),
  (6,'R&B',6),(7,'Electronic',7),(8,'Jazz',8),(9,'Blues',9),(10,'Country',10),
  (11,'Folk',11),(12,'Reggae',12),(13,'World',13),(14,'Classical',14),(15,'Soundtrack',15)
on conflict (id) do update set name = excluded.name, sort = excluded.sort;

-- ───────────────────────────── Subgenres (vrije tags, gekoppeld aan hoofdgenres)
create table if not exists public.subgenres (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  name       text not null,
  created_at timestamptz not null default now(),
  unique (user_id, name)
);

create table if not exists public.subgenre_main_genres (
  subgenre_id   bigint   not null references public.subgenres on delete cascade,
  main_genre_id smallint not null references public.main_genres on delete cascade,
  primary key (subgenre_id, main_genre_id)
);

-- ───────────────────────────── Albums
create table if not exists public.albums (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users on delete cascade,
  artist           text not null,             -- 'Various Artists' bij verzamelalbums
  title            text not null,
  year             smallint,                  -- releasejaar, bepaalt de groepering in Collectie
  label            text,
  country          char(2),                   -- landcode, bv. 'NL', 'FR'
  is_compilation   boolean not null default false,
  status           text not null default 'nieuw' check (status in ('nieuw','collectie')),
  is_favorite      boolean not null default false,
  cover_url        text,
  musicbrainz_id   uuid,                      -- release group in MusicBrainz
  spotify_url      text,
  qobuz_url        text,
  tidal_url        text,
  apple_music_url  text,
  added_at         timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists albums_user_status_idx on public.albums (user_id, status);
create index if not exists albums_user_year_idx   on public.albums (user_id, year desc);
create index if not exists albums_user_artist_idx on public.albums (user_id, lower(artist));
create unique index if not exists albums_user_mbid_idx on public.albums (user_id, musicbrainz_id) where musicbrainz_id is not null;

create table if not exists public.album_subgenres (
  album_id    uuid   not null references public.albums on delete cascade,
  subgenre_id bigint not null references public.subgenres on delete cascade,
  primary key (album_id, subgenre_id)
);

-- updated_at automatisch bijwerken
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$ begin new.updated_at = now(); return new; end $$;

drop trigger if exists albums_touch on public.albums;
create trigger albums_touch before update on public.albums
for each row execute function public.touch_updated_at();

-- ───────────────────────────── Instellingen
create table if not exists public.settings (
  user_id           uuid primary key default auth.uid() references auth.users on delete cascade,
  preferred_service text not null default 'qobuz' check (preferred_service in ('qobuz','spotify','tidal','apple_music')),
  year_end_reminder boolean not null default true
);

-- ───────────────────────────── Beveiliging (RLS): alleen jij ziet je eigen gegevens
alter table public.main_genres          enable row level security;
alter table public.subgenres            enable row level security;
alter table public.subgenre_main_genres enable row level security;
alter table public.albums               enable row level security;
alter table public.album_subgenres      enable row level security;
alter table public.settings             enable row level security;

drop policy if exists "hoofdgenres lezen" on public.main_genres;
create policy "hoofdgenres lezen" on public.main_genres
  for select to authenticated using (true);

drop policy if exists "eigen subgenres" on public.subgenres;
create policy "eigen subgenres" on public.subgenres
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "eigen subgenre-koppelingen" on public.subgenre_main_genres;
create policy "eigen subgenre-koppelingen" on public.subgenre_main_genres
  for all to authenticated
  using (exists (select 1 from public.subgenres s where s.id = subgenre_id and s.user_id = auth.uid()))
  with check (exists (select 1 from public.subgenres s where s.id = subgenre_id and s.user_id = auth.uid()));

drop policy if exists "eigen albums" on public.albums;
create policy "eigen albums" on public.albums
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "eigen album-subgenres" on public.album_subgenres;
create policy "eigen album-subgenres" on public.album_subgenres
  for all to authenticated
  using (exists (select 1 from public.albums a where a.id = album_id and a.user_id = (select auth.uid())))
  with check (exists (select 1 from public.albums a where a.id = album_id and a.user_id = (select auth.uid()))
          and exists (select 1 from public.subgenres s where s.id = subgenre_id and s.user_id = (select auth.uid())));

drop policy if exists "eigen instellingen" on public.settings;
create policy "eigen instellingen" on public.settings
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select on public.main_genres to authenticated;
grant select, insert, update, delete on public.subgenres, public.subgenre_main_genres,
  public.albums, public.album_subgenres, public.settings to authenticated;
