# Settings and environment variables

## Web app (build time, public)

| Variable | Required | What |
|---|---|---|
| `VITE_SUPABASE_URL` | yes | `https://REF.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | yes | Supabase anon or publishable key. Public by design; RLS protects the data. |
| `VITE_GOOGLE_CLIENT_ID` | no | Shown in Settings so students can pass it to their school's IT. |
| `VITE_MOCK` | tests only | `1` builds the in-memory sample-data backend for UI tests. Never set for a deployed build. |

## Edge functions (Supabase secrets)

| Variable | Set by | What |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL` | Supabase, automatically | Project URL, keys and direct database URL. |
| `GOOGLE_CLIENT_ID` | deploy workflow | OAuth client ID. |
| `GOOGLE_CLIENT_SECRET` | deploy workflow | OAuth client secret. Private. |
| `APP_URL` | deploy workflow | Where the app lives, for redirects after connecting Google. |
| `TOKEN_ENCRYPTION_KEY` | optional | Key material for encrypting Google tokens. Defaults to a key derived from the service key. |
| `GEMINI_API_KEY` | optional | Free Gemini key for reading syllabi. Only the one course document the student picks is sent (contact details stripped from text). |
| `GEMINI_MODEL` | optional | Model to use. Defaults to `gemini-flash-latest`, falling back to `gemini-2.5-flash`. |

## App settings (database, `app_settings`)

| Key | Default | What |
|---|---|---|
| `sync` | `{"interval_minutes": 60, "paused": false}` | How stale an account must be before the scheduler syncs it; pause switch. |
| `features` | `{"syllabus_ai": false, "insights": true, "calendar_push": true}` | Feature flags. |
| `maintenance` | `{"on": false, "message": ""}` | Maintenance banner. |
