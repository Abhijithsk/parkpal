#!/usr/bin/env bash
# Runs once on first volume init (before 10-init.sql). Creates least-privilege roles whose passwords come
# from the container environment, which plain .sql init files cannot read.
#   debezium   : LOGIN + REPLICATION   -> CDC connector only
#   parkpal_ro : LOGIN, read-only      -> Grafana datasource
# Table-level GRANTs live in 10-init.sql, after the tables exist.
set -euo pipefail

: "${DEBEZIUM_PG_PASSWORD:?DEBEZIUM_PG_PASSWORD is required}"
: "${PARKPAL_RO_PASSWORD:?PARKPAL_RO_PASSWORD is required}"

psql -v ON_ERROR_STOP=1 \
     --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
     -v dbz_pw="$DEBEZIUM_PG_PASSWORD" -v ro_pw="$PARKPAL_RO_PASSWORD" <<'SQL'
CREATE ROLE debezium   WITH LOGIN REPLICATION PASSWORD :'dbz_pw';
CREATE ROLE parkpal_ro WITH LOGIN             PASSWORD :'ro_pw';
SQL
echo "00-roles.sh: created roles debezium, parkpal_ro"
