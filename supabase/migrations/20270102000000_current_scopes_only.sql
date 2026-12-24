-- Access tokens are now asked for with only the scopes Inklein uses today (currentScopes in _shared/google.ts), so an
-- account that granted documents/spreadsheets/presentations.readonly before the move to drive.file no longer gets them.
-- Drop the cached access tokens so the next request refreshes a narrowed one instead of using one for up to an hour.
update public.google_tokens set access_token_enc = null, access_expires_at = null where access_token_enc is not null;
