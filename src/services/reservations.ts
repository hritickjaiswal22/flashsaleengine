import { and, eq, gte, lte, sql } from "drizzle-orm";

import { PostHoldBody } from "../validators/reservations";
import { db } from "../db/index";
import { reservations, sales, type Reservation } from "../db/schema";
import {
  BadRequestError,
  ConditionalUpdateFailedError,
  ConflictError,
  NotFoundError,
  ApiError,
} from "../utils/ApiError";

export type ReservationFailureReason =
  | "INVALID_QUANTITY"
  | "SALE_NOT_FOUND"
  | "SALE_INACTIVE"
  | "OUT_OF_STOCK"
  | "ALREADY_RESERVED";

async function classifySaleFailure(
  saleId: string,
  quantity: number,
): Promise<ReservationFailureReason> {
  const [sale] = await db
    .select({
      stock: sales.stock,
      startTime: sales.startTime,
      endTime: sales.endTime,
    })
    .from(sales)
    .where(eq(sales.id, saleId))
    .limit(1);

  if (!sale) {
    return "SALE_NOT_FOUND";
  }

  const now = Date.now();
  const isActive =
    sale.startTime.getTime() <= now && sale.endTime.getTime() >= now;

  if (!isActive) {
    return "SALE_INACTIVE";
  }

  if (sale.stock < quantity) {
    return "OUT_OF_STOCK";
  }

  return "SALE_INACTIVE";
}

export async function postHold(userId: string, input: PostHoldBody) {
  const { saleId, idempotencyId, quantity } = input;

  // Fast-path idempotency check before touching stock
  const [existingByKey] = await db
    .select()
    .from(reservations)
    .where(eq(reservations.idempotencyKey, idempotencyId))
    .limit(1);

  if (existingByKey) {
    return {
      ok: true,
      reservationId: existingByKey.id,
      idempotentReplay: true,
      reservation: existingByKey,
    };
  }

  try {
    const created = await db.transaction(async (tx) => {
      const updatedSales = await tx
        .update(sales)
        .set({
          stock: sql`${sales.stock} - ${quantity}`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(sales.id, saleId),
            gte(sql`${sales.stock} - ${quantity}`, 0),
            lte(sales.startTime, sql`NOW()`),
            gte(sales.endTime, sql`NOW()`),
          ),
        )
        .returning({ id: sales.id });

      if (updatedSales.length !== 1) {
        throw new ConditionalUpdateFailedError("", "");
      }

      // 2. Insert PENDING reservation with 5-minute TTL
      const [reservation] = await tx
        .insert(reservations)
        .values({
          saleId,
          userId,
          quantity,
          status: "PENDING",
          idempotencyKey: idempotencyId,
          expiresAt: sql`NOW() + interval '5 minutes'`,
        })
        .returning();

      return reservation;
    });
  } catch (err: any) {
    if (err instanceof ApiError) {
      const reason = await classifySaleFailure(saleId, quantity);

      if (reason === "OUT_OF_STOCK")
        throw new ConflictError("Out of stock", reason);
      else if (reason === "SALE_INACTIVE")
        throw new ConflictError("Sale inactive", reason);
      else throw new NotFoundError("Sale not found", reason);
    }

    const code = err?.code ?? err?.cause?.code;

    if (code === "23505")
      throw new ConflictError(
        "Already a reservation is present",
        "ALREADY_RESERVED",
      );

    if (code === "23503")
      throw new BadRequestError("Invalid userId", "FOREIGN_KEY_CONFLICT");

    throw err;
  }
}
