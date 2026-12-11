-- Deadwax · update voor build 5
-- Plakken in Supabase: SQL Editor › New query › Run. Eén keer draaien, na 01_schema.sql.
-- Doet: Engelse hoofdgenres, één schrijfwijze voor subgenres, dubbele subgenres samenvoegen,
-- functies om in één keer op te slaan, te importeren en samen te voegen, en strengere beveiliging.

begin;

-- ───────────── 1. Hoofdgenres in het Engels (nummers blijven gelijk, koppelingen blijven staan)
update public.main_genres m set name = v.name
from (values (1,'Pop'),(2,'Rock'),(3,'Metal'),(4,'Punk'),(5,'Hip hop'),(6,'R&B'),(7,'Electronic'),(8,'Jazz'),
             (9,'Blues'),(10,'Country'),(11,'Folk'),(12,'Reggae'),(13,'World'),(14,'Classical'),(15,'Soundtrack')) as v(id, name)
where m.id = v.id;

-- ───────────── 2. Subgenres: één schrijfwijze (hoofdletter aan het begin, rest klein; afkortingen blijven)
create or replace function public.dw_genre_name(raw text) returns text
language plpgsql immutable set search_path = '' as $$
declare w text; out text := ''; first boolean := true;
begin
  raw := regexp_replace(btrim(coalesce(raw, '')), '\s+', ' ', 'g');
  -- Nederlandse namen van hoofdgenres naar het Engels
  raw := case lower(raw) when 'hiphop' then 'Hip hop' when 'hip-hop' then 'Hip hop' when 'elektronisch' then 'Electronic'
    when 'wereldmuziek' then 'World' when 'world music' then 'World' when 'klassiek' then 'Classical' when 'rnb' then 'R&B' else raw end;
  foreach w in array string_to_array(raw, ' ') loop
    if upper(w) in ('R&B','IDM','EBM','EDM','UK','US','DIY','AOR','NWOBHM','NWOAHM','DSBM','IDM','ASMR','OST') then out := out || upper(w); -- afkortingen
    else out := out || lower(w); end if;
    out := out || ' ';
  end loop;
  out := rtrim(out);
  return upper(left(out, 1)) || substr(out, 2);
end $$;

alter table public.subgenres drop constraint if exists subgenres_user_id_name_key;
update public.subgenres set name = public.dw_genre_name(name) where name <> public.dw_genre_name(name);

-- Vergelijkingssleutel: zonder hoofdletters, spaties, streepjes; afkortingen uitgeschreven ("prog metal" = "Progressive metal")
create or replace function public.dw_genre_key(raw text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(btrim(coalesce(raw, ''))),
      '^prog\M', 'progressive'), '^alt\M', 'alternative'), '^psych\M', 'psychedelic'), '^trad\M', 'traditional'),
    '[\s\-_]+', '', 'g')
$$;

-- Dubbele subgenres samenvoegen in de oudste
do $$
declare g record; keep bigint; dup bigint;
begin
  for g in
    select user_id, public.dw_genre_key(name) as k, array_agg(id order by id) as ids,
           (array_agg(name order by length(name) desc, (name like '%-%') desc, id))[1] as best
    from public.subgenres group by 1, 2 having count(*) > 1
  loop
    keep := g.ids[1];
    foreach dup in array g.ids[2:] loop
      insert into public.album_subgenres (album_id, subgenre_id)
        select album_id, keep from public.album_subgenres where subgenre_id = dup on conflict do nothing;
      insert into public.subgenre_main_genres (subgenre_id, main_genre_id)
        select keep, main_genre_id from public.subgenre_main_genres where subgenre_id = dup on conflict do nothing;
      delete from public.subgenres where id = dup;
    end loop;
    update public.subgenres set name = g.best where id = keep;  -- schrijfwijze met streepje wint (post-punk)
  end loop;
end $$;

-- De database weigert voortaan dezelfde naam twee keer (hoofdletters tellen niet mee)
create unique index if not exists subgenres_user_lower_name_idx on public.subgenres (user_id, lower(name));

-- Volgorde van subgenres per album: het eerste bepaalt onder welk hoofdgenre het album in Favorieten staat
alter table public.album_subgenres add column if not exists position smallint not null default 0;

-- ───────────── 3. Album in één keer opslaan (album + subgenres samen, of niets)
create or replace function public.save_album(p_album jsonb, p_subgenres bigint[])
returns public.albums language plpgsql security invoker set search_path = '' as $$
declare r public.albums; v_id uuid := nullif(p_album->>'id', '')::uuid;
begin
  if v_id is null then
    insert into public.albums (artist, title, year, label, country, is_compilation, status, is_favorite, cover_url,
      musicbrainz_id, spotify_url, qobuz_url, tidal_url, apple_music_url, added_at)
    values (p_album->>'artist', p_album->>'title', nullif(p_album->>'year','')::smallint, nullif(p_album->>'label',''),
      nullif(upper(p_album->>'country'),''), coalesce((p_album->>'is_compilation')::boolean, false),
      coalesce(nullif(p_album->>'status',''), 'nieuw'), coalesce((p_album->>'is_favorite')::boolean, false), nullif(p_album->>'cover_url',''),
      nullif(p_album->>'musicbrainz_id','')::uuid, nullif(p_album->>'spotify_url',''), nullif(p_album->>'qobuz_url',''),
      nullif(p_album->>'tidal_url',''), nullif(p_album->>'apple_music_url',''), coalesce(nullif(p_album->>'added_at','')::timestamptz, now()))
    returning * into r;
  else
    update public.albums set artist = p_album->>'artist', title = p_album->>'title', year = nullif(p_album->>'year','')::smallint,
      label = nullif(p_album->>'label',''), country = nullif(upper(p_album->>'country'),''),
      is_compilation = coalesce((p_album->>'is_compilation')::boolean, false), status = coalesce(nullif(p_album->>'status',''), 'nieuw'),
      is_favorite = coalesce((p_album->>'is_favorite')::boolean, false), cover_url = nullif(p_album->>'cover_url',''),
      musicbrainz_id = nullif(p_album->>'musicbrainz_id','')::uuid, spotify_url = nullif(p_album->>'spotify_url',''),
      qobuz_url = nullif(p_album->>'qobuz_url',''), tidal_url = nullif(p_album->>'tidal_url',''), apple_music_url = nullif(p_album->>'apple_music_url','')
    where id = v_id returning * into r;
    if r.id is null then raise exception 'Album niet gevonden'; end if;
    delete from public.album_subgenres where album_id = r.id;
  end if;
  insert into public.album_subgenres (album_id, subgenre_id, position)
    select r.id, t.s, t.o from unnest(coalesce(p_subgenres, '{}')) with ordinality as t(s, o) on conflict do nothing;
  return r;
end $$;

-- Veel albums tegelijk importeren: [{...album, "subgenre_ids": [1,2]}, ...]. Geeft het aantal toegevoegde albums terug.
create or replace function public.import_albums(p_items jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare it jsonb; n integer := 0;
begin
  for it in select * from jsonb_array_elements(p_items) loop
    begin  -- één fout album (bv. dubbel) slaat alleen dat album over, niet de hele portie
      perform public.save_album(it - 'id', array(select jsonb_array_elements_text(coalesce(it->'subgenre_ids','[]'))::bigint));
      n := n + 1;
    exception when unique_violation or check_violation then null;
    end;
  end loop;
  return n;
end $$;

-- Twee subgenres samenvoegen: alle albums gaan naar p_into, p_from verdwijnt
create or replace function public.merge_subgenres(p_from bigint, p_into bigint)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_from = p_into then return; end if;
  insert into public.album_subgenres (album_id, subgenre_id)
    select album_id, p_into from public.album_subgenres where subgenre_id = p_from on conflict do nothing;
  insert into public.subgenre_main_genres (subgenre_id, main_genre_id)
    select p_into, main_genre_id from public.subgenre_main_genres where subgenre_id = p_from on conflict do nothing;
  delete from public.subgenres where id = p_from;
end $$;

revoke execute on function public.save_album(jsonb, bigint[]), public.import_albums(jsonb), public.merge_subgenres(bigint, bigint) from public, anon;
grant execute on function public.save_album(jsonb, bigint[]), public.import_albums(jsonb), public.merge_subgenres(bigint, bigint) to authenticated;

-- ───────────── 4. Strengere beveiliging
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$ begin new.updated_at = now(); return new; end $$;

-- Een album mag alleen aan je eigen subgenres gekoppeld worden
drop policy if exists "eigen album-subgenres" on public.album_subgenres;
create policy "eigen album-subgenres" on public.album_subgenres
  for all to authenticated
  using (exists (select 1 from public.albums a where a.id = album_id and a.user_id = (select auth.uid())))
  with check (exists (select 1 from public.albums a where a.id = album_id and a.user_id = (select auth.uid()))
          and exists (select 1 from public.subgenres s where s.id = subgenre_id and s.user_id = (select auth.uid())));

-- Links moeten met https:// beginnen. Oude http-links worden eerst omgezet naar https, wat dan nog niet klopt wordt leeg.
update public.albums set
  spotify_url = case when spotify_url ~* '^http://' then regexp_replace(spotify_url, '^http://', 'https://', 'i') when spotify_url ~* '^https://' then spotify_url end,
  qobuz_url = case when qobuz_url ~* '^http://' then regexp_replace(qobuz_url, '^http://', 'https://', 'i') when qobuz_url ~* '^https://' then qobuz_url end,
  tidal_url = case when tidal_url ~* '^http://' then regexp_replace(tidal_url, '^http://', 'https://', 'i') when tidal_url ~* '^https://' then tidal_url end,
  apple_music_url = case when apple_music_url ~* '^http://' then regexp_replace(apple_music_url, '^http://', 'https://', 'i') when apple_music_url ~* '^https://' then apple_music_url end,
  cover_url = case when cover_url ~* '^http://' then regexp_replace(cover_url, '^http://', 'https://', 'i') when cover_url ~* '^https://' then cover_url end
where coalesce(spotify_url,'') || coalesce(qobuz_url,'') || coalesce(tidal_url,'') || coalesce(apple_music_url,'') || coalesce(cover_url,'') <> ''
  and not (coalesce(spotify_url,'https://') ~* '^https://' and coalesce(qobuz_url,'https://') ~* '^https://' and coalesce(tidal_url,'https://') ~* '^https://'
       and coalesce(apple_music_url,'https://') ~* '^https://' and coalesce(cover_url,'https://') ~* '^https://');
alter table public.albums drop constraint if exists albums_links_https;
alter table public.albums add constraint albums_links_https check (
  coalesce(spotify_url, 'https://') like 'https://%' and coalesce(qobuz_url, 'https://') like 'https://%' and
  coalesce(tidal_url, 'https://') like 'https://%' and coalesce(apple_music_url, 'https://') like 'https://%' and
  coalesce(cover_url, 'https://') like 'https://%');

commit;
