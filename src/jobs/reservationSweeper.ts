import cron from "node-cron";
import { sql } from "drizzle-orm";
import { db } from "../db"; // your existing Drizzle db instance

export interface SweepResult {
  expiredCount: number;
  renewedSalesCount: number;
}

const DEFAULT_BATCH_SIZE = 200;
const MAX_BATCHES_PER_TICK = 1; // cap work per cron tick

export async function sweepExpiredReservationsOnce(
  batchSize = DEFAULT_BATCH_SIZE,
): Promise<SweepResult> {
  return db.transaction(async (tx) => {
    const result = await tx.execute<{
      expired_count: number;
      renewed_sales_count: number;
    }>(sql`
      WITH claimed AS (
        SELECT id, sale_id, quantity
        FROM reservations
        WHERE status = 'PENDING'
          AND expires_at <= NOW()
        ORDER BY expires_at ASC, id ASC
        FOR UPDATE SKIP LOCKED
        LIMIT ${batchSize}
      ),
      expired AS (
        UPDATE reservations r
        SET status = 'EXPIRED',
            updated_at = NOW()
        FROM claimed c
        WHERE r.id = c.id
          AND r.status = 'PENDING'
        RETURNING r.sale_id, r.quantity
      ),
      renewals AS (
        SELECT sale_id, SUM(quantity)::int AS total_qty
        FROM expired
        GROUP BY sale_id
      ),
      locked_sales AS (
        SELECT s.id
        FROM sales s
        WHERE s.id IN (SELECT sale_id FROM renewals)
        ORDER BY s.id ASC
        FOR UPDATE
      ),
      updated_sales AS (
        UPDATE sales s
        SET stock = LEAST(s.original_stock, s.stock + ren.total_qty),
            updated_at = NOW()
        FROM renewals ren
        WHERE s.id = ren.sale_id
          AND s.id IN (SELECT id FROM locked_sales)
        RETURNING s.id
      )
      SELECT
        (SELECT COUNT(*)::int FROM expired) AS expired_count,
        (SELECT COUNT(*)::int FROM updated_sales) AS renewed_sales_count
    `);

    const row = result.rows[0] ?? {
      expired_count: 0,
      renewed_sales_count: 0,
    };

    return {
      expiredCount: row.expired_count,
      renewedSalesCount: row.renewed_sales_count,
    };
  });
}

export function startReservationSweeperCron(
  schedule = "*/2 * * * *", // every 2mins; adjust to your TTL granularity
  batchSize = DEFAULT_BATCH_SIZE,
) {
  let isRunning = false;

  const task = cron.schedule(schedule, async () => {
    if (isRunning) {
      console.warn("[sweeper] previous tick still running, skipping");
      return;
    }

    isRunning = true;
    try {
      let totalExpired = 0;
      let batches = 0;

      while (batches < MAX_BATCHES_PER_TICK) {
        const res = await sweepExpiredReservationsOnce(batchSize);
        totalExpired += res.expiredCount;
        batches += 1;

        // Stop early if the queue is drained below batchSize
        if (res.expiredCount < batchSize) {
          break;
        }
      }

      if (totalExpired > 0) {
        console.log(
          `[sweeper] expired ${totalExpired} reservations across ${batches} batch(es)`,
        );
      }
    } catch (err) {
      console.error("[sweeper] failed:", err);
    } finally {
      isRunning = false;
    }
  });

  return task;
}
