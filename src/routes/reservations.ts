import { Router } from "express";

import { authMiddleware } from "../middlewares/auth";
import { validate } from "../middlewares/validate";
import { postHoldSchema } from "../validators/reservations";
import { postHoldController } from "../controllers/reservations";

const holdsRouter = Router(); // Initialize the router instance

holdsRouter.post(
  "/",
  authMiddleware,
  validate(postHoldSchema),
  postHoldController,
);

export { holdsRouter };
