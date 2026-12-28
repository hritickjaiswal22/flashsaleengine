#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
set -a
source ../../../.env
set +a

SCALES=("100:10" "1000:100" "10000:500" "10000:10000")

for pair in "${SCALES[@]}"; do
  IFS=":" read -r N M <<< "$pair"
  echo "=== Running T0.1 N=${N} M=${M} ==="

  BUYERS="$N" STOCK="$M" npx tsx seed-t0-1.ts
  SALE_ID=$(node -e "console.log(require('./fixture.json').saleId)")

  k6 run --summary-export="summary-${N}-${M}.json" \
    -e BASE_URL="http://localhost:5000" \
    -e BUYERS="$N" \
    t0_1.js

  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
    -v sale_id="$SALE_ID" \
    -v expected_stock="$M" \
    -f verify-t0-1.sql
done