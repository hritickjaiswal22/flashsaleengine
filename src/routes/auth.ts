import { Router } from "express";
import {
  signupController,
  signinController,
  refreshController,
} from "../controllers/auth";
import { validate } from "../middlewares/validate";
import { signupSchema, signinSchema, refreshSchema } from "../validators/auth";
import { authMiddleware } from "../middlewares/auth";

const authRouter = Router(); // Initialize the router instance

authRouter.post("/signup", validate(signupSchema), signupController);
authRouter.post("/signin", validate(signinSchema), signinController);
authRouter.post("/refresh", validate(refreshSchema), refreshController);
authRouter.get("/testAuth", authMiddleware, (req, res) => {
  console.log("authMiddleware test endpoint");

  return res.json({ status: "ok" });
});

export { authRouter };
