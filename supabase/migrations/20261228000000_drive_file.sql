-- Course documents move to drive.file (Google's narrowest Drive permission, at Google's request during app
-- verification): Inklein opens only the files a student picks in Google's file picker, which opens with the
-- class files Inklein found already selected. Docs, Sheets and Slides are still read through their own APIs;
-- PDFs and Word files are now downloaded through Drive instead of uploaded by hand.

-- Access granted under the old Docs/Sheets/Slides permissions doesn't include drive.file: ask once to reconnect.
update public.integrations i
  set status = 'disconnected', error_kind = 'permission',
      last_error = 'Inklein now opens only the class files you choose. Reconnect Google, then pick your class files.',
      last_error_at = now(), updated_at = now()
  from public.google_tokens t
  where t.user_id = i.user_id and i.service = 'drive' and i.status = 'connected'
    and not ('https://www.googleapis.com/auth/drive.file' = any(t.scopes));

-- PDFs and Word files that waited for an uploaded copy can be read from Drive once picked: try them again.
update public.class_docs set status = 'new', next_check_at = now()
  where status = 'needs_copy' and not ignored and not starts_with(file_id, 'upload:');
