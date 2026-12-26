# Setting up Inklein

Everything here is free and needs no credit card.

**Already done:** GitHub repo `russelljklein-jpg/inklein`, GitHub Pages (currently showing the sample-data demo at https://inklein.app/), Supabase account, organization `Russell` and project `inklein` (ref `ngntzhggijbnypraskis`).

**Left to do (about 15 minutes, the parts only the account owner can do):**

1. **Supabase → Project Settings → Integrations → GitHub → Connect GitHub.** Pick `russelljklein-jpg/inklein`, working directory `.`, branch `main`, turn on **Deploy to production**. From then on every push to `main` applies the database migrations and deploys the server functions. No tokens or database password needed.
2. **Google Cloud** with your personal Google account: step 2 below.
3. **Supabase → Authentication → Sign In / Providers → Google:** enable, paste the Client ID and Client secret. **Authentication → URL Configuration:** Site URL `https://inklein.app/`, add the same as a redirect URL.
4. **Supabase → Edge Functions → Secrets:** add `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `APP_URL` = `https://inklein.app/` (and later `GEMINI_API_KEY`, step 8).
5. The site's public settings (Supabase address, publishable key, Google client ID) are in `web/src/config.ts`. If you ever make a new Supabase project, change them there and push. No GitHub variables needed. The sample-data demo is always at https://inklein.app/demo/.
6. Sign in at the site, then make yourself admin (step 7).

The sections below are the full reference (they also cover the older GitHub Actions deploy, which needs `SUPABASE_ACCESS_TOKEN` and `SUPABASE_DB_PASSWORD`; skip those if you used the Supabase GitHub integration).

Throughout, replace:
- `REF` with `ngntzhggijbnypraskis`
- `APP_URL` with `https://inklein.app/`

## 1. Supabase project

1. Go to https://supabase.com and sign in with GitHub.
2. **New project** → name `inklein`, **Generate a password** and save it in your password manager (you'll need it in step 4), region Americas, Free plan. Leave **Enable Data API** on and turn on **Grant API access to new tables automatically** and **Enable RLS on new tables automatically** (every table already has row-level security; this just matches what the migrations expect).
3. When it's ready: **Project Settings → API** (or **Connect**). Note the **Project URL** and the **anon / publishable key**. Both are public values that ship in the web app.

## 2. Google Cloud project

Use your personal Google account at https://console.cloud.google.com (school accounts often can't create projects).

1. **Create a project** named `Inklein`. No billing account is needed.
2. **APIs & Services → Library**: enable **Google Classroom API**, **Google Calendar API** and **Google Drive API**.
3. **Google Auth Platform → Branding**: app name `Inklein`, your support email, home page `APP_URL`. Under authorized domains add `supabase.co`.
4. **Audience**: user type **External**. While you're the only user you can stay in **Testing** and add yourself (and your school address) as test users. Before anyone relies on background sync, click **Publish app** so it's **In production**: in Testing, Google expires sync access every 7 days. An unverified app in production shows a one-time "Google hasn't verified this app" screen and is capped at 100 users, which matches how this is meant to be used for now.
5. **Data access → Add or remove scopes**: add
   - `.../auth/classroom.courses.readonly`, `.../auth/classroom.coursework.me.readonly`, `.../auth/classroom.courseworkmaterials.readonly`, `.../auth/classroom.announcements.readonly`
   - `.../auth/calendar.calendarlist.readonly`, `.../auth/calendar.events.readonly`, `.../auth/calendar.app.created`
   - `.../auth/documents.readonly`, `.../auth/spreadsheets.readonly`, `.../auth/presentations.readonly` (sensitive) and `.../auth/drive.file` (non-sensitive, PDFs and Word files only). Also enable the **Google Picker API**, **Google Drive API**, **Google Docs API**, **Google Sheets API** and **Google Slides API**, and create an API key restricted to the Picker API and your site's address; save it as the GitHub Actions variable `GOOGLE_PICKER_API_KEY`
6. **Clients → Create client → Web application** named `Inklein web`.
   - Authorized JavaScript origins: `https://inklein.app`
   - Authorized redirect URIs:
     - `https://REF.supabase.co/auth/v1/callback` (sign-in)
     - `https://REF.supabase.co/functions/v1/google/callback` (connecting Classroom, Calendar, Drive)
7. Copy the **Client ID** and **Client secret**. The secret is private: it only goes into Supabase and GitHub secrets below.

## 3. Supabase auth settings

1. **Authentication → Sign In / Providers → Google**: enable, paste the Client ID and Client secret, save.
2. **Authentication → URL Configuration**: Site URL `APP_URL`. Redirect URLs: add `APP_URL` and `http://localhost:5173/inklein/`.
3. **Account (top right) → Access Tokens → Generate new token** named `github-deploy`. Copy it; it's shown once.

## 4. GitHub settings (repository `inklein`)

**Settings → Pages**: Source **GitHub Actions**.

**Settings → Secrets and variables → Actions**

Secrets (private):

| Name | Value |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | the token from 3.3 |
| `SUPABASE_DB_PASSWORD` | the database password from 1.2 |
| `GOOGLE_CLIENT_SECRET` | the client secret from 2.7 |
| `RESEND_API_KEY` | optional: a sending key from resend.com, with inklein.app verified there. For the weekly recap email, which is on hold: it also needs `RECAP_EMAIL` = `on` passed by the deploy |
| `TOKEN_ENCRYPTION_KEY` | optional: any long random string. If unset, a key is derived from the project's service key. Don't change it later or connected accounts must reconnect. |

Variables (public):

| Name | Value |
|---|---|
| `SUPABASE_PROJECT_REF` | `REF` |
| `VITE_SUPABASE_URL` | `https://REF.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | the anon / publishable key from 1.3 |
| `GOOGLE_CLIENT_ID` | the client ID from 2.7 |
| `APP_URL` | `APP_URL` |

## 5. Deploy

**Actions → Deploy → Run workflow**. It applies the database migrations, sets the function secrets, deploys the edge functions and publishes the site. Every push to `main` deploys again.

Background sync schedules itself the first time a function runs (every 15 minutes it syncs accounts not synced in the last hour).

## 6. Test the connection

1. Open `APP_URL`, **Continue with Google**, sign in.
2. Onboarding → **Connect Classroom**. Allow every box. You come back to a summary of the classes and assignments found.
3. **Settings → Connections** shows each service's status and last sync. **Sync history** shows each run.
4. If anything fails, Supabase **Edge Functions → Logs** and the `error_logs` table show why (never tokens or document contents).

## 7. Make yourself the admin

After you've signed in once, Supabase **SQL Editor**:

```sql
update profiles set role = 'admin' where email = 'you@gmail.com';
```

Then **You → Admin** in the app shows accounts, connection and sync health, open errors, feature switches and the maintenance banner. It never shows anyone's grades.

## 8. Syllabus reading (optional, free)

1. Go to https://aistudio.google.com/apikey with the same personal Google account → **Create API key** (in the `Inklein` project). No billing needed for the free tier.
2. GitHub **Settings → Secrets and variables → Actions → New repository secret**: `GEMINI_API_KEY` = the key. Run **Actions → Deploy** again.
3. In the app: **You → Admin → Settings → Syllabus reading** on.

What gets sent: only the one document the student picks (a syllabus or course-expectations file from the class), with email addresses and phone numbers removed from text. Never grades, names or other files. On Google's free tier, Google may use what's sent to improve its products. Each student can read up to 20 documents a day.

Students also need **Google Drive** connected (Settings → Connections) for syllabus reading and for checking a teacher's linked Google Sheet.

## School accounts (Packer)

Google Workspace for Education admins decide which apps students can use. Until Packer's admin allows this app, Packer accounts see "Access blocked". Send IT:

> Please allow the OAuth app "Inklein" for student accounts: Admin console → Security → Access and data control → API controls → App access control → Configure new app → search by OAuth client ID `GOOGLE_CLIENT_ID`. It reads a student's own Classroom courses, coursework, materials and grades (read-only), reads calendars they choose, and writes only to one calendar it creates. Access can be revoked at any time.

## Going public later (more than 100 users, no warning screen)

Google verification is required for Classroom and Calendar scopes (sensitive): a privacy policy and home page on a domain you own, a demo video, and review time. Course documents use the sensitive Docs, Sheets and Slides read-only scopes (reviewed with the same video), plus `drive.file` with Google's file picker for PDFs and Word files.
