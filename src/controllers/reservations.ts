import { Request, Response } from "express";

import { asyncHandler } from "../utils/asyncHandler";
import { ApiResponse } from "../utils/ApiResponse";
import { postHold } from "../services/reservations";

export const MAX_HOLD_INTERVAL_SECONDS = 300;

export const postHoldController = asyncHandler(
  async (req: Request, res: Response) => {
    const user = req.user;
    const body = req.body;

    const newOrder = await postHold(user?.userId as string, body);

    if (newOrder?.idempotentReplay)
      return ApiResponse.success(res, newOrder, `Idempotent request`);

    return ApiResponse.created(
      res,
      newOrder,
      `Hold created successfully - Make the payment within next ${MAX_HOLD_INTERVAL_SECONDS} seconds`,
    );
  },
);
