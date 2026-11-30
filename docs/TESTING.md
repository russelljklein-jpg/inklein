# Testing

```bash
npm ci
npm run test:db          # starts a throwaway Postgres 16 with a Supabase-like stub and every migration
npx vitest run           # grade engine, planning, database rules (RLS), OAuth, Classroom and Calendar sync
npx tsc --noEmit -p .    # types: web app, shared core, tests
(cd supabase/functions && deno check --import-map=import_map.json */index.ts)   # edge functions as Deno runs them

# UI, against the in-memory sample data build
VITE_MOCK=1 npm run build && npx vite preview --config web/vite.config.ts --port 4173 &
python3 tests/ui/flows.py        # end-to-end flows, desktop and phone
python3 tests/ui/screens.py      # screenshots of every page into shots/
```

| Suite | What it proves |
|---|---|
| `tests/core/grades.test.ts` | Weighted, points, manual; empty-category renormalization; weights not adding to 100; mean vs points averaging; per-item weights; extra credit items and categories; drop-lowest (by percentage, never extra credit, never all); missing vs exempt vs ungraded vs zero; unknown missing policy shows the zero alternative; letter-only grades; scales and rounding; grading periods; what-if never mutates; score needed; remaining range; timeline with reasons. Every expected number is worked by hand in the test. |
| `tests/core/plan.test.ts` | Time zones and DST, week boundaries, kind/importance guesses, time estimates learning from history, duplicate detection, suggested sessions (before the deadline, around busy time, spread out, test prep the day before, reports what won't fit), Balance my week (moves only to lighter days before the deadline, student placements last, changes nothing until accepted). |
| `tests/db/rls.test.ts` | One student can't read or change another's data; server-only tables are closed; disabled accounts lose access; students can't make themselves admin; imported deadlines and titles can't be changed by students; students can't fake imported rows; grade states; grade history with actor; a student's grade edit keeps Classroom's value; account deletion removes everything. |
| `tests/server/oauth.test.ts` | Per-service scopes, offline access, encrypted refresh token, one-time state, unchecked permissions, school admin blocks, return paths stay in the app, revoke on last disconnect. |
| `tests/server/classroom.test.ts` | Pagination, exact deadlines (timed, date-only, midnight UTC), estimates labeled, graded/missing/ungraded, auto-done on turn-in, quiet first import, change tracking and notifications on later syncs, removals flagged not deleted, student plans and ratings preserved, idempotent re-runs, student grade overrides, rate-limit retries, partial failures, empty class lists, expired access, admin blocks, no concurrent runs, recovery from a dead run. |
| `tests/server/calendar.test.ts` | Calendar list and events cached, Classroom class calendars off by default, student choices kept, study sessions created/updated/deleted in Kestrel's own calendar only, no duplicates. |
| `tests/ui/flows.py` | Mark done and undo; plan from the context menu with the deadline unchanged; drag in week view; locked imported deadline; entering a grade recalculates the class; editing weights and missing policy; what-if leaves the actual grade alone; suggested times; Balance my week; adding work; dark mode; onboarding; the phone action sheet. |
