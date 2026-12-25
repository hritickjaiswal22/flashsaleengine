import { Router } from "express";

import { authMiddleware } from "../middlewares/auth";
import { adminAuthMiddleware } from "../middlewares/adminAuth";
import { validate } from "../middlewares/validate";
import { createProductSchema } from "../validators/products";
import { createProductsController } from "../controllers/products";

const productsRouter = Router(); // Initialize the router instance

productsRouter.post(
  "/",
  authMiddleware,
  adminAuthMiddleware,
  validate(createProductSchema),
  createProductsController,
);

export { productsRouter };
