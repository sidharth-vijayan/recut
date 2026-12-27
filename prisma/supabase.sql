-- What `prisma db push` cannot set up in Supabase. Safe to run again.
--   npx prisma db execute --file prisma/supabase.sql

-- Uploaded resumes: private, 4 MB (MAX_UPLOAD_MB in src/lib/storage.ts), PDF or Word.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'resumes', 'resumes', false, 4194304,
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Everyone reaches only the folder named after their own user id.
drop policy if exists "own resume files" on storage.objects;
create policy "own resume files" on storage.objects for all to authenticated
  using (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- The app reaches its tables through Prisma, on the server. Supabase also opens
-- them to every signed-in browser, which would let someone edit their own rows,
-- AI credits included, behind the app's back. Tables made later stay shut too.
revoke all on all tables in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
