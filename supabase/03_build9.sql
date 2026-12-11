-- Deadwax · build 9: hoezen in eigen opslag + ping tegen pauzeren.
-- Veilig om opnieuw te draaien.

-- 1. Opslagmap 'covers'. Openbaar leesbaar (hoezen zijn geen geheim), alleen afbeeldingen tot 2 MB.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('covers', 'covers', true, 2097152, array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Alleen jij schrijft, wijzigt en verwijdert, en alleen in je eigen map covers/<jouw id>/
drop policy if exists "eigen hoezen lezen" on storage.objects;
drop policy if exists "eigen hoezen toevoegen" on storage.objects;
drop policy if exists "eigen hoezen wijzigen" on storage.objects;
drop policy if exists "eigen hoezen verwijderen" on storage.objects;
create policy "eigen hoezen lezen" on storage.objects for select to authenticated
  using (bucket_id = 'covers' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "eigen hoezen toevoegen" on storage.objects for insert to authenticated
  with check (bucket_id = 'covers' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "eigen hoezen wijzigen" on storage.objects for update to authenticated
  using (bucket_id = 'covers' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'covers' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "eigen hoezen verwijderen" on storage.objects for delete to authenticated
  using (bucket_id = 'covers' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- 2. Ping: houdt het gratis project actief (dagelijks aangeroepen door GitHub). Leest en wijzigt niets.
create or replace function public.ping() returns integer language sql immutable security invoker set search_path = '' as $$ select 1 $$;
revoke execute on function public.ping() from public;
grant execute on function public.ping() to anon, authenticated;
