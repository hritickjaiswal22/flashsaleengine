import { z } from "zod";

export const postHoldSchema = z.object({
  body: z.object({
    saleId: z.uuid("Sale ID required"),
    quantity: z.number().int().positive("Quantity must be positive number"),
    idempotencyId: z.uuid("Idempotency Key/Id is required"),
  }),
});

export const reservationConfirmSchema = z.object({
  body: z.object({
    saleId: z.uuid("Sale ID required"),
    idempotencyId: z.uuid("Idempotency Key/Id is required"),
  }),
});

export type PostHoldBody = z.infer<typeof postHoldSchema>["body"];
export type ReservationConfirmBody = z.infer<
  typeof reservationConfirmSchema
>["body"];
