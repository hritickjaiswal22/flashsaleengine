import { Router } from "express";

import { authMiddleware } from "../middlewares/auth";
import { validate } from "../middlewares/validate";
import {
  postHoldSchema,
  reservationConfirmSchema,
  reservationFailSchema,
} from "../validators/reservations";
import {
  postHoldController,
  reservationConfirmController,
  reservationFailController,
} from "../controllers/reservations";

const holdsRouter = Router(); // Initialize the router instance

holdsRouter.post(
  "/",
  authMiddleware,
  validate(postHoldSchema),
  postHoldController,
);

holdsRouter.post(
  "/:reservationId/confirm",
  authMiddleware,
  validate(reservationConfirmSchema),
  reservationConfirmController,
);

holdsRouter.post(
  "/:reservationId/fail",
  authMiddleware,
  validate(reservationFailSchema),
  reservationFailController,
);

export { holdsRouter };
