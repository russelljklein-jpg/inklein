-- Inklein reads Google Docs, Sheets and Slides through their own read-only APIs instead of Drive's read-any-file
-- permission (a "restricted" scope that needs a paid yearly audit). Edits are noticed by revision, not by Drive's
-- modified time, and a PDF or Word file found in a class is marked for the student to upload.
alter table public.course_docs add column if not exists read_rev text check (length(read_rev) <= 200);
alter table public.course_docs add column if not exists seen_rev text check (length(seen_rev) <= 200);
alter table public.course_docs add column if not exists needs_upload boolean not null default false;

-- Google access granted for Drive doesn't cover the new APIs: ask those students to reconnect once.
update public.integrations i
  set status = 'disconnected', error_kind = 'permission',
      last_error = 'Inklein now opens Google Docs and Sheets directly. Reconnect Google to keep reading syllabi and gradebooks.',
      last_error_at = now(), updated_at = now()
  from public.google_tokens t
  where t.user_id = i.user_id and i.service = 'drive' and i.status = 'connected'
    and not ('https://www.googleapis.com/auth/documents.readonly' = any(t.scopes));
