import { Request, Response } from "express";
import { z } from "zod";

import { asyncHandler } from "../utils/asyncHandler";
import { ApiResponse } from "../utils/ApiResponse";
import {
  postHold,
  confirmReservationService,
  cancelReservationService,
} from "../services/reservations";
import { ReservationConfirmBody } from "../validators/reservations";
import { JWTPayloadType } from "../utils/Jwt";
import { BadRequestError } from "../utils/ApiError";

export const MAX_HOLD_INTERVAL_SECONDS = 300;

const reservationIdSchema = z.uuid("Valid reservation ID is required");

export const postHoldController = asyncHandler(
  async (req: Request, res: Response) => {
    const user = req.user;
    const body = req.body;

    const newOrder: any = await postHold(user?.userId as string, body);

    if (newOrder?.idempotentReplay)
      return ApiResponse.success(res, newOrder, `Idempotent request`);

    return ApiResponse.created(
      res,
      newOrder,
      `Hold created successfully - Make the payment within next ${MAX_HOLD_INTERVAL_SECONDS} seconds`,
    );
  },
);

export const reservationConfirmController = asyncHandler(
  async (req: Request, res: Response) => {
    const user = req.user as JWTPayloadType;
    const body = req.body as ReservationConfirmBody;
    const parsedId = reservationIdSchema.safeParse(req.params.reservationId);

    if (!parsedId.success)
      throw new BadRequestError("Invalid reservation ID", "INVALID_REQUEST");

    const reservationId = parsedId.data;

    const newOrder = await confirmReservationService({
      idempotencyId: body.idempotencyId,
      reservationId: reservationId,
      saleId: body.saleId,
      userId: user.userId,
    });

    return ApiResponse.created(res, newOrder, `Order successful`);
  },
);

export const reservationFailController = asyncHandler(
  async (req: Request, res: Response) => {
    const user = req.user as JWTPayloadType;
    const body = req.body as ReservationConfirmBody;
    const parsedId = reservationIdSchema.safeParse(req.params.reservationId);

    if (!parsedId.success)
      throw new BadRequestError("Invalid reservation ID", "INVALID_REQUEST");

    const reservationId = parsedId.data;

    const canceledReservation = await cancelReservationService({
      idempotencyId: body.idempotencyId,
      reservationId: reservationId,
      saleId: body.saleId,
      userId: user.userId,
    });

    return ApiResponse.success(res, canceledReservation, `Reservation cancled`);
  },
);
