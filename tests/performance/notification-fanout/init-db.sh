#!/bin/sh
set -eu
for migration in /migrations/*/migration.sql; do
  psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -v ON_ERROR_STOP=1 -q -f "$migration"
done
