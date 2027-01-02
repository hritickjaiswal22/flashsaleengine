#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
cd "$SCRIPT_DIR"

set -a
source "$REPO_ROOT/.env"
set +a

DB_USER="${POSTGRES_USER:-app_user}"
DB_NAME="${POSTGRES_DB:-app_db}"
COMPOSE_FILE="$REPO_ROOT/compose.yaml"

SUMMARIES_ROOT="$SCRIPT_DIR/summaries"
mkdir -p "$SUMMARIES_ROOT"

# Allow overriding with RUN_NUM=5, otherwise pick max existing run<N> + 1
if [[ -n "${RUN_NUM:-}" ]]; then
  NEXT_RUN="$RUN_NUM"
else
  MAX_RUN=0
  shopt -s nullglob
  for dir in "$SUMMARIES_ROOT"/run*; do
    [[ -d "$dir" ]] || continue
    base="$(basename "$dir")"
    if [[ "$base" =~ ^run([0-9]+)$ ]]; then
      num="${BASH_REMATCH[1]}"
      if (( num > MAX_RUN )); then
        MAX_RUN="$num"
      fi
    fi
  done
  shopt -u nullglob
  NEXT_RUN=$((MAX_RUN + 1))
fi

RUN_DIR="$SUMMARIES_ROOT/run${NEXT_RUN}"
mkdir -p "$RUN_DIR"
echo "=== Saving results to ${RUN_DIR} ==="

SCALES=("100:10" "1000:100")

for pair in "${SCALES[@]}"; do
  IFS=":" read -r N M <<< "$pair"
  echo "=== Running T0.1 N=${N} M=${M} ==="

  BUYERS="$N" STOCK="$M" npx tsx seed-t0-1.ts
  SALE_ID=$(node -e "console.log(require('./fixture.json').saleId)")

  SUMMARY_FILE="${RUN_DIR}/summary-${N}-${M}.json"

  k6 run \
    -e BASE_URL="http://localhost:5000" \
    -e BUYERS="$N" \
    -e SUMMARY_FILE="$SUMMARY_FILE" \
    t0_1.js

  VERIFY_FILE="${RUN_DIR}/verify-${N}-${M}.json"

  VERIFY_JSON="$(
    docker compose -f "$COMPOSE_FILE" exec -T \
      postgres psql -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 -At \
      -v sale_id="$SALE_ID" \
      -v expected_stock="$M" <<'SQL'
WITH order_stats AS (
  SELECT COUNT(*)::int AS order_count
  FROM orders
  WHERE sale_id = :'sale_id'::uuid
),
res_stats AS (
  SELECT
    COUNT(*) FILTER (WHERE status = 'SUCCESS')::int AS success_count,
    COALESCE(SUM(quantity) FILTER (WHERE status = 'SUCCESS'), 0)::int AS success_qty,
    COALESCE(SUM(quantity) FILTER (WHERE status = 'PENDING'), 0)::int AS pending_qty
  FROM reservations
  WHERE sale_id = :'sale_id'::uuid
),
sale_stats AS (
  SELECT stock, original_stock
  FROM sales
  WHERE id = :'sale_id'::uuid
),
orphan_orders AS (
  SELECT COUNT(*)::int AS cnt
  FROM orders o
  LEFT JOIN reservations r ON r.id = o.reservation_id
  WHERE o.sale_id = :'sale_id'::uuid AND r.id IS NULL
),
dup_pairs AS (
  SELECT COUNT(*)::int AS cnt
  FROM (
    SELECT sale_id, user_id
    FROM orders
    WHERE sale_id = :'sale_id'::uuid
    GROUP BY sale_id, user_id
    HAVING COUNT(*) > 1
  ) d
),
checks AS (
  SELECT
    (o.order_count = :'expected_stock'::int) AS assert_orders_eq_m,
    (o.order_count = r.success_count) AS assert_orders_eq_success_res,
    (s.stock = 0) AS assert_stock_zero,
    (r.success_qty + r.pending_qty + s.stock = s.original_stock) AS assert_invariant,
    (orp.cnt = 0) AS assert_no_orphan_orders,
    (dup.cnt = 0) AS assert_no_dup_sale_user,
    o.order_count,
    r.success_count,
    r.success_qty,
    r.pending_qty,
    s.stock,
    s.original_stock,
    orp.cnt AS orphan_orders,
    dup.cnt AS duplicate_sale_user_pairs
  FROM order_stats o
  CROSS JOIN res_stats r
  CROSS JOIN sale_stats s
  CROSS JOIN orphan_orders orp
  CROSS JOIN dup_pairs dup
)
SELECT json_build_object(
  'saleId', :'sale_id',
  'buyers', :'expected_stock'::int,
  'passed', (
    assert_orders_eq_m
    AND assert_orders_eq_success_res
    AND assert_stock_zero
    AND assert_invariant
    AND assert_no_orphan_orders
    AND assert_no_dup_sale_user
  ),
  'assertions', json_build_object(
    'ordersEqM', assert_orders_eq_m,
    'ordersEqSuccessRes', assert_orders_eq_success_res,
    'stockZero', assert_stock_zero,
    'invariant', assert_invariant,
    'noOrphanOrders', assert_no_orphan_orders,
    'noDupSaleUser', assert_no_dup_sale_user
  ),
  'metrics', json_build_object(
    'orderCount', order_count,
    'successCount', success_count,
    'successQty', success_qty,
    'pendingQty', pending_qty,
    'stock', stock,
    'originalStock', original_stock,
    'orphanOrders', orphan_orders,
    'duplicateSaleUserPairs', duplicate_sale_user_pairs
  )
)
FROM checks;
SQL
  )"

  printf '%s\n' "$VERIFY_JSON" > "$VERIFY_FILE"
  echo "Wrote ${SUMMARY_FILE} and ${VERIFY_FILE}"
done