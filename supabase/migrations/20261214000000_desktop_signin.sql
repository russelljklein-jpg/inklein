-- Signing in from the desktop app: Google sign-in runs in the student's real browser (Google doesn't allow it
-- inside an app's own window), which hands the result back to the app through an inklein:// link. That link
-- could be read by another app on the computer, so the sign-in is bound to a secret only the desktop app holds:
-- the server keeps its SHA-256 and gives the token only to whoever shows the secret itself.
alter table public.google_signins add column if not exists bind text check (bind ~ '^[0-9a-f]{64}$');
alter table public.google_signins add column if not exists desktop boolean not null default false;
