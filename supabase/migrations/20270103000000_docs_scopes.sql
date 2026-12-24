-- Class Docs, Sheets and Slides are read automatically again, with documents/spreadsheets/presentations.readonly
-- (see SCOPES.drive in _shared/env.ts); PDF and Word files still go through Google's file picker (drive.file).

-- A connection made under drive.file alone lacks the three read-only scopes: ask once to reconnect.
update public.integrations i
  set status = 'disconnected', error_kind = 'permission',
      last_error = 'Reconnect Google so Inklein can read your class Docs, Sheets and Slides by itself.',
      last_error_at = now(), updated_at = now()
  from public.google_tokens t
  where t.user_id = i.user_id and i.service = 'drive' and i.status = 'connected'
    and not ('https://www.googleapis.com/auth/documents.readonly' = any(t.scopes));

-- Google files that waited for the student to pick them can be read now: try them again.
update public.class_docs set status = 'new', next_check_at = now(), attempts = 0
  where status = 'no_access' and not ignored and kind in ('doc', 'sheet', 'slides');
