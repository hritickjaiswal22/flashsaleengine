import { Request, Response } from "express";
import { createSale } from "../services/sales";
import { asyncHandler } from "../utils/asyncHandler";
import { ApiResponse } from "../utils/ApiResponse";

export const postSaleController = asyncHandler(
  async (req: Request, res: Response) => {
    const newSale = await createSale(req.user?.userId || "", req.body);

    return ApiResponse.created(res, newSale, "Sale event created successfully");
  },
);
