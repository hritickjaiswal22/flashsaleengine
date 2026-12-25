import { Request, Response } from "express";
import { asyncHandler } from "../utils/asyncHandler";
import { ApiResponse } from "../utils/ApiResponse";
import { createProducts } from "../services/products";

export const createProductsController = asyncHandler(
  async (req: Request, res: Response) => {
    const newProduct = await createProducts(req.body);

    return ApiResponse.created(res, newProduct, "Product added successfully");
  },
);
