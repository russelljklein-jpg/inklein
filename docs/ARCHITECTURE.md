# Inklein architecture

Inklein is a multi-user web app for students: assignments, grades, calendar and planning, fed by Google Classroom and Google Calendar.

## Pieces

| Piece | Where it runs | What it does |
|---|---|---|
| Web app (`web/`) | GitHub Pages (static) | Preact + TypeScript UI. Reads and writes the student's own rows through Supabase with row-level security. Never sees Google tokens. |
| Database (`supabase/migrations/`) | Supabase Postgres | All data. RLS on every table; triggers protect official deadlines, ownership and grade history. |
| Edge functions (`supabase/functions/`) | Supabase (Deno) | Google OAuth, Classroom sync, Calendar read/write, account export/delete, scheduled sync. Hold the only copy of Google refresh tokens, encrypted. |
| Shared core (`supabase/functions/_shared/core/`) | Both | The grade engine, dates, estimates, scheduling and duplicate detection. The web app imports the same files (`@core/*`), so there is one implementation of every calculation. |
| Scheduler | Supabase `pg_cron` + `pg_net` | Calls `sync/tick` every 15 minutes; the tick syncs accounts whose last sync is older than the configured interval (60 minutes by default). |

Google Cloud is used for OAuth and the official Classroom, Calendar and Drive APIs. The Google project needs no billing.

## Auth and permissions

1. **Sign-in** uses Supabase Auth's Google provider with only `openid email profile`. That creates the account and session.
2. **Each Google service is connected separately** (`google/connect` → Google → `google/callback`) using the authorization-code flow with `access_type=offline` and `include_granted_scopes=true`:
   - Classroom: `classroom.courses.readonly`, `classroom.coursework.me.readonly` (Google reports it as `classroom.student-submissions.me.readonly`), `classroom.courseworkmaterials.readonly`, `classroom.announcements.readonly`
   - Calendar: `calendar.calendarlist.readonly` and `calendar.events.readonly` (list calendars, read chosen ones), `calendar.app.created` (write only to the calendar Inklein creates)
   - Course documents and teacher gradebooks: `documents.readonly`, `spreadsheets.readonly`, `presentations.readonly` (sensitive) for Google files attached in Classroom, found and re-read by background sync; `drive.file` (non-sensitive) for PDFs and Word files the student picks in Google's file picker (`web/src/lib/picker.ts`). Access tokens are always narrowed to today's scopes (`currentScopes` in `_shared/google.ts`).
3. The code is exchanged on the server. The refresh token is AES-256-GCM encrypted (key derived with HKDF from `TOKEN_ENCRYPTION_KEY`, or the project's service key) and stored in `google_tokens`, a table with RLS on and no policies: only the edge functions can read it.
4. OAuth `state` is a random one-time value stored server-side for 15 minutes. Return paths are restricted to in-app paths.
5. Unchecked permissions, school-admin blocks (`admin_policy_enforced`), expired tokens (`invalid_grant`) and rate limits are recorded on the `integrations` row as distinct statuses: `connected`, `awaiting`, `expired`, `restricted`, `failing`, `disconnected`.

## Data model (main tables)

- `profiles`: one per auth user. `role` (`student`/`admin`) and `status` can't be changed by the student (column grants).
- `feedback`: problems, ideas and questions sent from the app (Help menu, Settings → Help). Students insert and read their own; admins get a notification and read them under Admin → Reports.
- `courses`: `source` + `source_id` unique per user. Sync owns `name`; the student's `nickname` is never overwritten.
- `grading_policies` (one per course) and `grading_categories`: method (`unset`, `weighted`, `points`, `manual`), missing-work policy (`unknown`, `zero`, `exclude`), category averaging (`points`, `mean`), scale, rounding, drops, extra-credit categories.
- `assignments`: every task and every gradebook item. The **official deadline** (`due_at` for a moment, `due_date` for a whole day) is separate from the student's **plan** (`planned_on`, plus `study_sessions`). A trigger stops students from changing an imported deadline or title; only sync can.
- `grades`: one per gradebook item. `state` is `graded`, `missing`, `exempt` or `ungraded` — a zero is a `graded` 0. A student edit flips `source` to `student`, and sync then only updates `classroom_earned/possible` beside it.
- `grade_history`: every insert, update and delete of a grade, with who made it (`student` or `sync`).
- `changes`: deadline changes, renames, removals, new grades, turn-ins. Feeds notifications and the assignment history.
- `study_sessions`, `calendars`, `calendar_events`.
- `integrations`, `sync_runs` (status, stats, checkpoint), `notifications` (deduped per user), `push_devices` and `push_key` (Web Push; server only). The tick sends the weekly recap on Sunday from 5 PM local time and can email it on Monday at 7 AM, which is on hold (`_shared/weekly.ts`); `recap_mail` holds who unsubscribed.
- Operations: `app_events`, `error_logs`, `audit_logs`, `app_settings` (feature flags, maintenance, sync interval).

## Sync rules

- Lists are trusted only when every page arrived. A failed page fails that class with an error; nothing is marked removed.
- An empty class list never archives existing classes.
- Work missing from a complete list is flagged `source_removed`, never deleted.
- Upserts keyed by Classroom id make every run idempotent; a run that dies is marked interrupted after 10 minutes and the next run redoes the work. Two runs for one user never overlap.
- Retries with exponential backoff and `Retry-After` for 429/5xx.
- Past-due, not-turned-in work becomes a `missing` grade (as Classroom shows it). It is never counted as zero unless the class policy says so.
- Classroom's per-class calendars are excluded from the calendar view by default, so deadlines aren't shown twice.

## Grade engine

`core/grades.ts`. Weighted categories (with renormalization when a category is empty, stated in the explanation), points, per-assignment weights, extra credit items and categories, drop-lowest, exempt/missing/ungraded/zero, letter-only grades (midpoint, stated as an assumption), manual grades, grading periods, scales with optional rounding. Every result carries sentences explaining the math, assumptions and warnings. `simulate`, `scoreNeeded` and `range` power the what-if tools without touching real data; `timeline` rebuilds the grade after each recorded grade for Insights. Tests in `tests/core/grades.test.ts` check every case against hand-worked numbers.

## Testing

See `docs/TESTING.md`.
