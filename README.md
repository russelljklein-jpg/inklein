# Inklein

**[inklein.app](https://inklein.app/)** · [About](https://inklein.app/about) · [Free GPA calculator](https://inklein.app/gpa-calculator)

Assignments, grades and your week in one place, for students. Inklein imports work and grades from Google Classroom, shows exactly how every grade is calculated, keeps official deadlines separate from your own plan, and helps you spread work across the week.

- **Dashboard**: today and this week at a glance.
- **Assignments**: a list by deadline and a Monday–Sunday week. Drag to plan; deadlines never move.
- **Calendar**: Google Calendar events, deadlines and study sessions together; suggested study times; Balance my week.
- **Grades**: weighted, points or manual grading per class, with the full calculation, every item's status, a change history and what-if tools.
- **Insights**: how grades moved and why, and where the workload bunches up.

Docs: [setup](docs/SETUP.md) · [architecture](docs/ARCHITECTURE.md) · [settings](docs/ENV.md) · [testing](docs/TESTING.md)

## Status

| Area | State |
|---|---|
| Student app, database, auth, Classroom and Calendar sync, grade engine | Built and tested. Live once the setup in docs/SETUP.md is done. |
| Syllabus reading (Drive → Gemini, reviewed before use) and teacher Google Sheet checks | Built and tested. Syllabus reading needs a free Gemini key and is off until an admin turns it on. |
| Admin dashboard | Built and tested. |
