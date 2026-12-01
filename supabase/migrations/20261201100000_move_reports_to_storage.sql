-- Reports are now stored in a private Supabase Storage bucket instead of base64 in the table.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'diary-reports',
  'diary-reports',
  false,
  8388608,
  array[
    'image/jpeg',
    'image/png',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

alter table public.app_diary_reports
  add column if not exists storage_path text;

-- Legacy rows keep their base64 in "data"; new rows only keep storage_path.
alter table public.app_diary_reports
  alter column data drop not null;

alter table public.app_diary_reports
  drop constraint if exists app_diary_reports_has_content;
alter table public.app_diary_reports
  add constraint app_diary_reports_has_content
  check (data is not null or storage_path is not null);
