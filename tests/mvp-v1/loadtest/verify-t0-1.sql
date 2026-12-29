WITH order_stats AS (
  SELECT COUNT(*)::int AS order_count
  FROM orders
  WHERE sale_id = :'sale_id'
),
res_stats AS (
  SELECT
    COUNT(*) FILTER (WHERE status = 'SUCCESS')::int AS success_count,
    COALESCE(SUM(quantity) FILTER (WHERE status = 'SUCCESS'), 0)::int AS success_qty,
    COALESCE(SUM(quantity) FILTER (WHERE status = 'PENDING'), 0)::int AS pending_qty
  FROM reservations
  WHERE sale_id = :'sale_id'
),
sale_stats AS (
  SELECT stock, original_stock
  FROM sales
  WHERE id = :'sale_id'
),
orphan_orders AS (
  SELECT COUNT(*)::int AS cnt
  FROM orders o
  LEFT JOIN reservations r ON r.id = o.reservation_id
  WHERE o.sale_id = :'sale_id' AND r.id IS NULL
),
dup_pairs AS (
  SELECT COUNT(*)::int AS cnt
  FROM (
    SELECT sale_id, user_id
    FROM orders
    WHERE sale_id = :'sale_id'
    GROUP BY sale_id, user_id
    HAVING COUNT(*) > 1
  ) d
)
SELECT
  (o.order_count = :'expected_stock'::int) AS assert_orders_eq_m,
  (o.order_count = r.success_count) AS assert_orders_eq_success_res,
  (s.stock = 0) AS assert_stock_zero,
  (r.success_qty + r.pending_qty + s.stock = s.original_stock) AS assert_invariant,
  (orp.cnt = 0) AS assert_no_orphan_orders,
  (dup.cnt = 0) AS assert_no_dup_sale_user,
  o.order_count,
  r.success_count,
  s.stock,
  s.original_stock
FROM order_stats o
CROSS JOIN res_stats r
CROSS JOIN sale_stats s
CROSS JOIN orphan_orders orp
CROSS JOIN dup_pairs dup;