#!/usr/bin/env bash
# Starts a throwaway Postgres 16, loads a Supabase-like stub plus every migration, and leaves it
# running on port 54329 for the DB tests (tests/db/*.test.ts). Usage: scripts/test-db.sh [stop]
set -euo pipefail
DIR=/tmp/inklein-pg; PORT=54329; BIN=/usr/lib/postgresql/16/bin
AS="su postgres -c"; [ "$(id -u)" = 0 ] || AS="sudo -u postgres sh -c"
if [ "${1:-}" = stop ]; then $AS "$BIN/pg_ctl -D $DIR stop -m fast" >/dev/null 2>&1 || true; exit 0; fi
$AS "$BIN/pg_ctl -D $DIR stop -m fast" >/dev/null 2>&1 || true
S=""; [ "$(id -u)" = 0 ] || S="sudo"
$S rm -rf $DIR && $S mkdir -p $DIR && $S chown postgres $DIR
$AS "$BIN/initdb -D $DIR -A trust -U postgres" >/dev/null
$AS "$BIN/pg_ctl -D $DIR -o '-p $PORT -k /tmp' -l $DIR/log start -w" >/dev/null
P="psql -h /tmp -p $PORT -U postgres -v ON_ERROR_STOP=1 -q"
$P -c "create database inklein"
$P -d inklein -f tests/db/supabase-stub.sql
for f in supabase/migrations/*.sql; do $P -d inklein -f "$f"; done
echo "db ready on port $PORT"
