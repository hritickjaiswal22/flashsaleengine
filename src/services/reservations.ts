import { and, eq, gte, lte, sql } from "drizzle-orm";

import { PostHoldBody } from "../validators/reservations";
import { db } from "../db/index";
import { reservations, sales, orders } from "../db/schema";
import {
  BadRequestError,
  ConditionalUpdateFailedError,
  ConflictError,
  NotFoundError,
  ApiError,
  InternalServerError,
} from "../utils/ApiError";

export type ReservationFailureReason =
  | "INVALID_QUANTITY"
  | "SALE_NOT_FOUND"
  | "SALE_INACTIVE"
  | "OUT_OF_STOCK"
  | "ALREADY_RESERVED";

export type ConfirmReservationInput = {
  reservationId: string;
  idempotencyId: string;
  saleId: string;
  userId: string;
};

type CancelReservationInput = ConfirmReservationInput;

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

      if (!reservation) throw new Error("Reservation failed");

      return reservation;
    });

    return created;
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

export async function confirmReservationService(
  input: ConfirmReservationInput,
) {
  const { reservationId, idempotencyId, saleId, userId } = input;

  try {
    const created = await db.transaction(async (tx) => {
      const [confirmedReservation] = await tx
        .update(reservations)
        .set({
          status: "SUCCESS",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(reservations.id, reservationId),
            eq(reservations.status, "PENDING"),
            sql`now() < ${reservations.expiresAt}`,
            eq(reservations.idempotencyKey, idempotencyId),
            eq(reservations.saleId, saleId),
            eq(reservations.userId, userId),
          ),
        )
        .returning();

      if (!confirmedReservation) {
        throw new ConditionalUpdateFailedError(
          "Reservation could not be confirmed (invalid, expired, or already processed)",
          "RESERVATION_CONFIRM_FAILED",
        );
      }

      const [createdOrder] = await tx
        .insert(orders)
        .values({
          reservationId: confirmedReservation.id,
          userId: confirmedReservation.userId,
          saleId: confirmedReservation.saleId,
          quantity: confirmedReservation.quantity,
        })
        .returning();

      if (!createdOrder) {
        throw new InternalServerError(
          "Failed to create order",
          "ORDER_INSERT_FAILED",
        );
      }

      return createdOrder;
    });

    return created;
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    const pgCode =
      (error as { code?: string; cause?: { code?: string } })?.code ??
      (error as { cause?: { code?: string } })?.cause?.code;

    if (pgCode === "23505") {
      throw new ConflictError(
        "Order already exists for this reservation or sale",
        "ORDER_ALREADY_EXISTS",
      );
    }

    throw new InternalServerError(
      "Unexpected error confirming reservation",
      "RESERVATION_CONFIRM_ERROR",
      error,
    ); //[cite: 2]
  }
}

export async function cancelReservationService(input: CancelReservationInput) {
  const { reservationId, idempotencyId, saleId, userId } = input;

  try {
    return await db.transaction(async (tx) => {
      const [cancelledReservation] = await tx
        .update(reservations)
        .set({
          status: "FAILED",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(reservations.id, reservationId),
            eq(reservations.status, "PENDING"),
            eq(reservations.idempotencyKey, idempotencyId),
            eq(reservations.saleId, saleId),
            eq(reservations.userId, userId),
          ),
        )
        .returning();

      if (!cancelledReservation) {
        throw new ConditionalUpdateFailedError(
          "Reservation could not be cancelled (invalid, or already processed)",
          "RESERVATION_CANCEL_FAILED",
        );
      }

      const [updatedSale] = await tx
        .update(sales)
        .set({
          stock: sql`${sales.stock} + ${cancelledReservation.quantity}`,
          updatedAt: new Date(),
        })
        .where(eq(sales.id, saleId))
        .returning();

      if (!updatedSale) {
        throw new InternalServerError(
          "Failed to restore sale stock",
          "SALE_STOCK_RESTORE_FAILED",
        );
      }

      return cancelledReservation;
    });
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    throw new InternalServerError(
      "Unexpected error cancelling reservation",
      "RESERVATION_CANCEL_ERROR",
      error,
    );
  }
}
